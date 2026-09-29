/* META_PROBE stage — spend Apify credits, but cheaply.

   The old pipeline scraped 1000 ads per pass regardless of query yield.
   V2 replaces that with the spec's adaptive probe (Part 7):

     For each query, sorted by (priority desc, type-weight desc):
       1. reserve budget for a small probe (default 15 ads)
       2. run the probe
       3. evaluate yield: ads returned, relevance ratio, brand dominance,
          advertiser diversity, cluster candidates
       4. decision:
            EXPAND   → the query is productive; queue it for a bigger fetch
                       (deferred to a later phase; V1 just marks it)
            KEEP     → useful but marginal, keep the probe results
            KILL     → below threshold; skip further spend on this query
       5. persist search_query_runs with decision + metrics

   V1 focuses on the KILL/KEEP decision — it stops us paying for junk.
   EXPAND is queued (decision='expand') but the actual expansion probe
   is a Phase 3 follow-up that reads the queue.

   The 55s cap is enforced by walking queries in priority order and
   returning `done: false` (self-defer) as soon as we cross a wall-clock
   budget. Subsequent /v2/run?action=next calls pick up the remaining
   queries.
*/

import { execute } from '@/lib/db';
import {
  ensureResearchSchema, getRun, type RunState,
} from '@/lib/research-runs-store';
import { reserve, releaseReserve, record, estimateApifyAds, canSpend } from '@/lib/budget-manager';
import { metaProvider } from '@/lib/ad-providers/meta-provider';
import type { CountryCode } from '@/lib/ad-sources/types';
import type { StageOutcome } from './dispatcher';

const STAGE: RunState = 'META_PROBE';

/* Probe knobs — configurable defaults per spec Part 41. */
const PROBE_SIZE_BY_DEPTH: Record<1 | 2 | 3, number> = { 1: 10, 2: 15, 3: 20 };
const MIN_RELEVANCE_RATIO = 0.15;    // >= 15% relevant → keep exploring
const MAX_BRAND_DOMINANCE = 0.70;    // < 70% one brand → not dominated
const MIN_INDEPENDENT_PAGES = 2;     // >= 2 pages → real market

/* Hard cap on total probes fired for one run. Raised (12→20 / 20→40 /
   30→60) after operator feedback that a $1 budget was only spending
   $0.22 — the AI stages downstream got cheaper (dropped 4 heavy stages),
   so put the freed budget back into WIDER discovery. Sorted globally by
   priority × type-weight, so the top slots go to solution-type queries
   across ALL problems (not per-problem). At $0.011/probe, Normal=40
   spends ~$0.45 on Apify. */
const MAX_PROBES_PER_RUN_BY_DEPTH: Record<1 | 2 | 3, number> = { 1: 20, 2: 40, 3: 60 };

/* How many probes fire concurrently in one stage tick. Apify happily
   accepts 5-10 parallel job starts; 6 keeps us clear of any per-account
   rate ceiling while cutting wall-clock 5-6× compared to serial. Each
   probe still takes ~30-40s at Apify's end, but they overlap. */
const PROBE_CONCURRENCY = 6;

/* Wall-clock deadline for the whole stage in one dispatch. Leaves ~10s
   of the 55s route cap for DB writes and the router's JSON round-trip. */
const STAGE_DEADLINE_MS = 44_000;

/* Per-query probe deadline. If a single Apify run takes longer than this
   we abandon it and mark the query pending — the next tick will retry. */
const PER_QUERY_DEADLINE_MS = 32_000;

/* Priority weight per query type. Solution first — it's the seller-side
   noun that most reliably surfaces the product. */
const TYPE_WEIGHT: Record<string, number> = {
  solution: 4, problem: 3, benefit: 2, symptom: 2, emotion: 1,
};

interface QueryToProbe {
  queryRunId: number | null;   // null if never probed
  queryId: number;
  query: string;
  type: string;
  priority: number;
  language: string;
  apifyJobId: string | null;   // set once startProbe returned; used for resume
  apifyDatasetId: string | null;
}

export async function runMetaProbes(runId: number): Promise<StageOutcome> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);

  const country = run.country as CountryCode;
  const probeSize = PROBE_SIZE_BY_DEPTH[run.depth];
  const stageStart = Date.now();

  /* Apply the per-run probe cap. Count PROBES ALREADY DONE across ticks
     (any decision other than pending/probing/failed) — that lets a
     deferred stage resume cleanly without re-counting. */
  const doneRes = await execute(
    `SELECT COUNT(*) AS ct
       FROM search_query_runs
      WHERE run_id = ?
        AND decision NOT IN ('probing', 'pending', 'failed')`,
    [runId],
  );
  const alreadyDone = Number(doneRes.rows[0]?.['ct'] ?? 0);
  const maxProbes = MAX_PROBES_PER_RUN_BY_DEPTH[run.depth];
  const remainingCap = Math.max(0, maxProbes - alreadyDone);

  if (remainingCap === 0) {
    return {
      done: true,
      progress: { probes: alreadyDone, cap: maxProbes, note: 'run probe cap reached' },
      costUsd: 0,
    };
  }

  const fullQueue = await loadQueue(runId);
  const queue = fullQueue.slice(0, remainingCap);
  if (queue.length === 0) {
    return { done: true, progress: { probes: alreadyDone, killed: 0, kept: 0 }, costUsd: 0, note: 'no queries to probe' };
  }

  let probes = 0;
  let killed = 0;
  let kept = 0;
  let expanded = 0;
  let failed = 0;
  let totalCost = 0;
  let queueIdx = 0;

  /* Batch loop: keep firing PROBE_CONCURRENCY probes in parallel while
     the queue has work AND the stage-level wall-clock deadline hasn't
     lapsed. Each batch takes ~35s (Apify's polling time); we usually
     fit exactly one batch per 44s stage tick. */
  while (queueIdx < queue.length && Date.now() - stageStart < STAGE_DEADLINE_MS - 5000) {
    /* Reserve budget for the batch UP FRONT, one at a time, so the
       in-memory reservation ledger stays consistent. If budget runs out
       mid-batch, we shrink the batch. */
    const batch: Array<{ query: typeof queue[0]; reservationId: string; queryRunId: number }> = [];
    const estCost = estimateApifyAds(probeSize);

    while (batch.length < PROBE_CONCURRENCY && queueIdx < queue.length) {
      const q = queue[queueIdx++];
      if (!(await canSpend(runId, estCost))) {
        return {
          done: true,
          progress: { probes: alreadyDone + probes, killed, kept, expanded, failed, cap: maxProbes, budgetExhausted: true },
          costUsd: totalCost,
          note: 'budget exhausted mid-batch',
        };
      }
      const resId = await reserve(runId, estCost);
      if (!resId) {
        return {
          done: true,
          progress: { probes: alreadyDone + probes, killed, kept, expanded, failed, cap: maxProbes, budgetExhausted: true },
          costUsd: totalCost,
          note: 'reservation failed — budget exhausted',
        };
      }

      /* Ensure a search_query_runs row exists for this query. Serial
         inserts, not parallel — libsql handles concurrent writes fine
         but doing them in order keeps the ids monotonic. */
      let qrId = q.queryRunId;
      if (!qrId) {
        const ins = await execute(
          `INSERT INTO search_query_runs
             (run_id, query_id, stage, decision, started_at)
           VALUES (?, ?, 'probe', 'probing', datetime('now'))`,
          [runId, q.queryId],
        );
        qrId = Number(ins.lastInsertRowid);
      }

      batch.push({ query: q, reservationId: resId, queryRunId: qrId });
    }

    if (batch.length === 0) break;

    /* Fire the batch's probes in parallel. Each promise handles its own
       resume-or-start, dataset read, DB writes, and cost record. Failures
       return null; we count them but they never reject the batch. */
    const outcomes = await Promise.all(
      batch.map(b => probeOneQuery(runId, b.query, b.queryRunId, b.reservationId, country, probeSize)),
    );

    for (const o of outcomes) {
      probes++;
      totalCost += o.costUsd;
      if (o.decision === 'kill') killed++;
      else if (o.decision === 'expand') expanded++;
      else if (o.decision === 'keep') kept++;
      else failed++;
    }
  }

  /* Anything left in the queue after the batch loop is a deferred
     probe. Signal done=false so the router re-fires the stage on the
     next tick, and we resume with the same cap logic. */
  const deferred = queueIdx < queue.length;
  return {
    done: !deferred,
    progress: {
      probes: alreadyDone + probes,
      batchesThisTick: Math.ceil(probes / PROBE_CONCURRENCY),
      killed, kept, expanded, failed,
      cap: maxProbes,
      queueRemaining: queue.length - queueIdx,
    },
    costUsd: totalCost,
    note: deferred ? 'deferred: more probes queued' : undefined,
  };
}

/* One probe end-to-end: reserve/reservation is passed in already.
   Returns the outcome for the batch aggregator. Never throws. */
async function probeOneQuery(
  runId: number,
  q: QueryToProbe,
  qrId: number,
  reservationId: string,
  country: CountryCode,
  probeSize: number,
): Promise<{ decision: 'kill' | 'keep' | 'expand' | 'failed'; costUsd: number }> {
  try {
    let result: Awaited<ReturnType<typeof metaProvider.runProbeSync>> = null;

    if (q.apifyJobId && q.apifyDatasetId) {
      /* Resume path — a prior tick started this run but timed out before
         reading. Poll the SAME Apify job so we don't double-bill. */
      result = await metaProvider.resumeProbe(
        q.apifyJobId, q.apifyDatasetId, probeSize, PER_QUERY_DEADLINE_MS,
        { query: q.query, country, maxAds: probeSize },
      );
    } else {
      /* Fresh start — persist job_id/dataset_id IMMEDIATELY so a mid-poll
         timeout can resume, not restart. */
      const job = await metaProvider.startProbe({ query: q.query, country, maxAds: probeSize });
      await execute(
        `UPDATE search_query_runs
            SET apify_job_id = ?, apify_dataset_id = ?
          WHERE id = ?`,
        [job.jobId, job.datasetId, qrId],
      );
      result = await metaProvider.resumeProbe(
        job.jobId, job.datasetId, probeSize, PER_QUERY_DEADLINE_MS,
        { query: q.query, country, maxAds: probeSize },
      );
    }

    if (!result) {
      /* Timed out; leave decision='probing' so the next tick's cap
         logic considers this row NOT done and either resumes or ages out. */
      releaseReserve(reservationId);
      return { decision: 'failed', costUsd: 0 };
    }

    /* Persist raw ads. Bounded — probeSize keeps this small (10-20 rows). */
    for (const ad of result.ads) {
      const externalId = extractExternalAdId(ad);
      const pageId = extractPageId(ad);
      await execute(
        `INSERT INTO raw_ads (external_ad_id, page_id, run_id, query_id, payload_json)
         VALUES (?, ?, ?, ?, ?)`,
        [externalId, pageId, runId, q.queryId, JSON.stringify(ad)],
      );
    }

    const yieldStats = evaluateYield(result.ads);
    const decision = decide(yieldStats);

    await execute(
      `UPDATE search_query_runs
          SET ads_returned      = ?,
              relevant          = ?,
              unique_advertisers = ?,
              unique_domains    = ?,
              clusters          = ?,
              brand_dominance   = ?,
              relevance_ratio   = ?,
              cost_usd          = ?,
              decision          = ?,
              apify_dataset_id  = ?,
              completed_at      = datetime('now')
        WHERE id = ?`,
      [
        yieldStats.adsReturned,
        yieldStats.relevant,
        yieldStats.uniqueAdvertisers,
        yieldStats.uniqueDomains,
        yieldStats.candidateClusters,
        yieldStats.brandDominance,
        yieldStats.relevanceRatio,
        result.costUsd,
        decision,
        result.datasetId,
        qrId,
      ],
    );

    await record({
      runId, stage: STAGE, provider: 'apify',
      action: `probe:query-${q.queryId}`,
      units: result.ads.length, unitCost: metaProvider.unitCostUsd,
    }, reservationId);

    return { decision, costUsd: result.costUsd };
  } catch (e) {
    releaseReserve(reservationId);
    console.warn(`[meta-probes] query ${q.queryId} failed:`, (e as Error).message);
    await execute(
      `UPDATE search_query_runs
          SET decision = 'failed', completed_at = datetime('now')
        WHERE id = ?`,
      [qrId],
    );
    return { decision: 'failed', costUsd: 0 };
  }
}

/* ─── Queue loader ────────────────────────────────────────────
   Returns queries in probing order:
     1. never-probed queries first, sorted by (priority × type-weight) desc
     2. queries that were marked pending/probing but never completed
        (crash recovery) — bumped to the front so a resumed run doesn't
        starve them.
   Queries already killed / kept / expanded / failed on this run are
   filtered out; that's the idempotency guarantee. */

async function loadQueue(runId: number): Promise<QueryToProbe[]> {
  const res = await execute(
    `SELECT sq.id AS query_id, sq.query, sq.type, sq.priority, sq.language,
            sqr.id AS query_run_id, sqr.decision AS decision,
            sqr.apify_job_id AS apify_job_id,
            sqr.apify_dataset_id AS apify_dataset_id
       FROM search_queries sq
       JOIN search_packs sp ON sp.id = sq.pack_id
       JOIN problem_opportunities po ON po.id = sp.problem_id
  LEFT JOIN search_query_runs sqr
         ON sqr.query_id = sq.id AND sqr.run_id = ?
      WHERE po.run_id = ? AND po.accepted = 1
        AND (sqr.decision IS NULL OR sqr.decision IN ('probing','pending'))
   ORDER BY sq.priority DESC, sq.id ASC`,
    [runId, runId],
  );

  return res.rows.map(r => ({
    queryRunId: r['query_run_id'] === null ? null : Number(r['query_run_id']),
    queryId: Number(r['query_id']),
    query: String(r['query']),
    type: String(r['type']),
    priority: Number(r['priority']),
    language: String(r['language']),
    apifyJobId: (r['apify_job_id'] as string) ?? null,
    apifyDatasetId: (r['apify_dataset_id'] as string) ?? null,
  })).sort((a, b) => {
    const aw = a.priority * (TYPE_WEIGHT[a.type] ?? 1);
    const bw = b.priority * (TYPE_WEIGHT[b.type] ?? 1);
    return bw - aw;
  });
}

/* ─── Yield evaluator ─────────────────────────────────────────
   Fast heuristics — no AI, no landing-page fetch. The point is to make
   a KILL/KEEP call in milliseconds, not to score the product itself.

   `relevant` for now = ads with non-empty ad text + a landing URL.
   Anything without those two isn't scoreable downstream, so it can't
   count toward the query's yield. */

interface YieldStats {
  adsReturned: number;
  relevant: number;
  relevanceRatio: number;
  uniqueAdvertisers: number;
  uniqueDomains: number;
  candidateClusters: number;
  brandDominance: number;    // 0-1, largest advertiser share
}

function evaluateYield(ads: Array<Record<string, unknown>>): YieldStats {
  const advertisers = new Map<string, number>();
  const domains = new Set<string>();
  let relevant = 0;

  for (const ad of ads) {
    const pageId = extractPageId(ad);
    const url = extractLandingUrl(ad);
    const text = extractAdText(ad);
    if (pageId) advertisers.set(pageId, (advertisers.get(pageId) ?? 0) + 1);
    if (url) domains.add(extractDomain(url));
    if (text && url) relevant++;
  }

  const brandDominance = advertisers.size === 0
    ? 0
    : Math.max(...advertisers.values()) / ads.length;

  /* Cluster candidate = a distinct landing DOMAIN with at least one relevant
     ad. Real fingerprinting happens in CLUSTERING; this is a "there might be
     something here" proxy. */
  const candidateClusters = domains.size;

  return {
    adsReturned: ads.length,
    relevant,
    relevanceRatio: ads.length === 0 ? 0 : relevant / ads.length,
    uniqueAdvertisers: advertisers.size,
    uniqueDomains: domains.size,
    candidateClusters,
    brandDominance,
  };
}

function decide(y: YieldStats): 'kill' | 'keep' | 'expand' {
  /* Spec's KILL rules (Part 7): >=70% irrelevant, >=70% brand-dominated,
     single advertiser dominates, or no usable product in the probe. */
  if (y.adsReturned === 0) return 'kill';
  if (y.relevanceRatio < (1 - 0.70)) return 'kill';             // <30% relevant
  if (y.brandDominance >= MAX_BRAND_DOMINANCE) return 'kill';
  if (y.uniqueAdvertisers < MIN_INDEPENDENT_PAGES) return 'kill';
  if (y.candidateClusters === 0) return 'kill';

  /* Spec's EXPAND rules (Part 7): >=15% relevance AND >=2 independent
     advertisers AND >=1 candidate cluster. */
  if (y.relevanceRatio >= MIN_RELEVANCE_RATIO
      && y.uniqueAdvertisers >= MIN_INDEPENDENT_PAGES
      && y.candidateClusters >= 1) {
    return 'expand';
  }

  return 'keep';
}

/* ─── Field extractors (mirror lib/niche-analyze.ts) ─────────────
   Apify's shape is nested: snapshot.link_url, page_id at the root, etc.
   Kept resilient — any missing field returns null/empty. */

function extractExternalAdId(ad: Record<string, unknown>): string | null {
  return String(ad['ad_archive_id'] ?? ad['id'] ?? '') || null;
}
function extractPageId(ad: Record<string, unknown>): string | null {
  return String(ad['page_id'] ?? '') || null;
}
function extractLandingUrl(ad: Record<string, unknown>): string | null {
  const snap = (ad['snapshot'] ?? {}) as Record<string, unknown>;
  return String(snap['link_url'] ?? '') || null;
}
function extractAdText(ad: Record<string, unknown>): string {
  const snap = (ad['snapshot'] ?? {}) as Record<string, unknown>;
  const body = (snap['body'] ?? {}) as Record<string, unknown>;
  return String(body['text'] ?? snap['title'] ?? '');
}
function extractDomain(url: string): string {
  try {
    const u = new URL(url);
    return u.hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
