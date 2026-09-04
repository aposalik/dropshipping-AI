import { NextRequest, NextResponse } from 'next/server';
import { after } from 'next/server';
import { execute, getSetting } from '@/lib/db';
import { startRun, checkRun, readDataset } from '@/lib/ad-sources/apify';
import { buildAdLibraryUrl, type CountryCode } from '@/lib/ad-sources/types';
import {
  analyzeAds, MAX_ADS_PASS1, DATASET_READ_LIMIT,
  META_AD_SEARCH_TERMS, type MetaProduct,
} from '@/lib/niche-analyze';
import { localizeQueries, type LocalizedTerms } from '@/lib/localize';
import {
  scanCountry, buildScan, TARGET_COUNTRIES,
  type CountryVerdict,
} from '@/lib/market-gap';
import {
  claimNextJob, advance, failJob, filterSeen, markSeen,
  isEnabled, isDryRun, budgetUsd, spentUsd, projectedJobCost, killSwitch,
  acquireLease, releaseLease, PRODUCTS_PER_JOB,
  type AutoJob, type Step,
} from '@/lib/auto-pilot';

export const maxDuration = 55;

/* ═══════════════════════════════════════════════════════════════
   NIGHTLY TICK — one bounded step per invocation

   Vercel Hobby kills a function at 60s. A full night is one Apify
   discovery run plus 10 products × 5 countries = 50 more Apify runs
   and 50 Trends lookups: comfortably an hour of wall time. It cannot
   be a loop inside one request, so it is a state machine in the
   database, and the request does exactly one step.

   The chain is self-driving: each tick returns 202 immediately, does
   its step in `after()`, and then pings itself. The response is sent
   before the work starts, so the caller never waits and the chain
   never nests. If a link breaks — a cold start times out, a deploy
   lands mid-night — the external watchdog re-enters the chain and
   nothing is lost, because all progress is committed to the row
   before the next step begins.
   ═══════════════════════════════════════════════════════════════ */

/* A discovery run that has not finished by now is not going to.
   Apify runs of this size settle in 2-6 minutes. */
const DISCOVER_TIMEOUT_MS = 12 * 60 * 1000;

/* Leaves headroom inside the 55s cap: one scanCountry is an Apify run
   polled up to ~40s plus a Trends call. Past this we stop and let the
   next tick take the following pair rather than risk a kill that
   discards a country we already paid for. */
const STEP_BUDGET_MS = 42_000;

interface JobPayload {
  /* Trimmed products. The full MetaProduct is persisted so the morning
     review and the pool handoff have every field the manual flow has. */
  products?: MetaProduct[];
  terms?: LocalizedTerms;
  /* Verdicts accumulate here, keyed by product index. */
  verdicts?: Record<string, CountryVerdict[]>;
  /* Ads Apify actually returned, i.e. what we were billed for. */
  apifyAds?: number;
  targets?: CountryCode[];
  startedAt?: number;
  skippedSeen?: number;
  note?: string;
}

function readPayload(job: AutoJob): JobPayload {
  try { return JSON.parse(job.payload_json || '{}') as JobPayload; }
  catch { return {}; }
}

async function savePayload(id: number, p: JobPayload, patch: Partial<AutoJob> = {}) {
  await advance(id, { payload_json: JSON.stringify(p), ...patch });
}

/* ═══ Steps ═══════════════════════════════════════════════════════ */

async function stepDiscoverStart(job: AutoJob, p: JobPayload) {
  const nicheKey = job.niche.toLowerCase();
  const terms = (META_AD_SEARCH_TERMS[nicheKey] ?? META_AD_SEARCH_TERMS.all).slice(0, 6);
  const urls = terms.map(t => buildAdLibraryUrl(t, job.source_country));

  /* MAX_ADS_PASS1 is the brief's "max 1000 ads". It is passed through
     the adapter, which sets count/limitPerSource/maxItems together —
     the actor has no max_ads field and an unfenced run bills until the
     account balance is gone. */
  const run = await startRun(urls, MAX_ADS_PASS1);

  p.startedAt = Date.now();
  await savePayload(job.id, p, {
    step: 'discover_wait', status: 'running',
    apify_run_id: run.jobId, dataset_id: run.datasetId,
    attempts: 0, error: null,
  });
}

async function stepDiscoverWait(job: AutoJob, p: JobPayload) {
  if (!job.apify_run_id) throw new Error('discover_wait without a run id');

  const status = await checkRun(job.apify_run_id);

  /* Fail fast rather than waiting out the 12-minute timeout on a run
     Apify has already given up on. */
  if (status.failed) {
    throw new Error(`Apify discovery run ${job.apify_run_id} ended as ${status.raw}`);
  }

  if (status.done) {
    /* Apify can reassign the dataset between start and finish, so the
       status value wins over the one recorded at start. */
    await savePayload(job.id, p, {
      step: 'discover_analyze', status: 'running',
      dataset_id: status.datasetId || job.dataset_id,
      attempts: 0,
    });
    return;
  }

  if (p.startedAt && Date.now() - p.startedAt > DISCOVER_TIMEOUT_MS) {
    throw new Error(`Apify discovery run ${job.apify_run_id} still not finished after 12 minutes`);
  }

  /* Not an error and not progress. Touch updated_at so the watchdog can
     tell a slow run apart from a dead chain. */
  await advance(job.id, { status: 'running' });
}

async function stepDiscoverAnalyze(job: AutoJob, p: JobPayload) {
  if (!job.dataset_id) throw new Error('discover_analyze without a dataset id');

  const ads = await readDataset(job.dataset_id, DATASET_READ_LIMIT);
  p.apifyAds = (p.apifyAds ?? 0) + ads.length;

  /* prevDomainsByKey is a manual-flow refinement (it compares against
     the previous session for the same niche/market). The nightly run
     has no prior session of its own, so it is omitted — analyzeAds
     treats it as optional and the collationDelta simply reads null. */
  const { products } = await analyzeAds(ads, job.source_country);

  /* Rank by the scraper's own score, then drop anything already
     reviewed. Dedup runs AFTER ranking so a night that finds ten
     repeats still surfaces the eleventh-best fresh product rather than
     returning an empty page. */
  const ranked = [...products].sort((a, b) => b.score - a.score);
  const { fresh, skipped } = await filterSeen(ranked);
  const picked = fresh.slice(0, PRODUCTS_PER_JOB);

  p.products = picked;
  p.skippedSeen = skipped;
  p.verdicts = {};
  p.targets = TARGET_COUNTRIES.filter(c => c !== job.source_country);

  if (!picked.length) {
    p.note = skipped
      ? `All ${skipped} candidates were already reviewed`
      : 'Discovery returned no qualifying products';
    await savePayload(job.id, p, { step: 'finalize', status: 'running', attempts: 0 });
    return;
  }

  /* Budget gate, before any per-country spend. Checked here rather than
     at enqueue because only now is the real product count known. */
  const [spent, cap] = await Promise.all([spentUsd(job.run_date), budgetUsd()]);
  const projected = projectedJobCost(picked.length);
  if (spent + projected > cap) {
    await killSwitch(
      `Nightly budget would be exceeded: $${spent.toFixed(2)} spent + $${projected.toFixed(2)} projected > $${cap.toFixed(2)} cap. Automation disabled.`,
    );
    p.note = 'Stopped before scanning: nightly budget cap reached';
    await savePayload(job.id, p, { step: 'finalize', status: 'running', attempts: 0 });
    return;
  }

  await savePayload(job.id, p, { step: 'localize', status: 'running', attempts: 0 });
}

async function stepLocalize(job: AutoJob, p: JobPayload) {
  const products = p.products ?? [];
  const targets = p.targets ?? [];

  /* One batched translation call for the whole night, not one per
     product-country pair. Cached in the DB by lib/localize, so a
     retried night costs nothing. */
  try {
    p.terms = await localizeQueries(
      products.map(x => x.productQuery || x.name).filter(Boolean),
      targets,
    );
  } catch {
    /* Falls back to the English query everywhere. scanCountry marks the
       resulting verdicts medium-confidence on its own, so a translation
       outage degrades the report rather than stopping the night. */
    p.terms = {};
  }

  await savePayload(job.id, p, { step: 'scan', status: 'running', cursor: 0, attempts: 0 });
}

async function stepScan(job: AutoJob, p: JobPayload, deadline: number) {
  const products = p.products ?? [];
  const targets = p.targets ?? [];
  const total = products.length * targets.length;

  let cursor = job.cursor;
  p.verdicts = p.verdicts ?? {};

  /* More than one pair per tick when time allows — the deadline, not a
     fixed count, decides. A slow Apify night does one; a fast one does
     three or four and the night finishes hours earlier. */
  while (cursor < total && Date.now() < deadline) {
    const pi = Math.floor(cursor / targets.length);
    const ci = cursor % targets.length;
    const product = products[pi];
    const country = targets[ci];

    const target = {
      query: product.productQuery || product.name,
      name: product.name,
      imageHash: product.imageHash,
    };
    const localized = p.terms?.[target.query.toLowerCase().trim()]?.[country];

    try {
      const { verdict, apifyAds } = await scanCountry(
        target, country, localized?.length ? localized : [target.query],
      );
      (p.verdicts[String(pi)] ??= []).push(verdict);
      p.apifyAds = (p.apifyAds ?? 0) + apifyAds;
    } catch (e) {
      /* One country failing must not drop it from the report — an
         absent row reads as "no ads there", which is the exact wrong
         conclusion. Record it as an explicit unknown. */
      (p.verdicts[String(pi)] ??= []).push({
        country, adCount: null, distinctAdvertisers: null, imageMatches: 0,
        trendIndex: null, trendDirection: null,
        feasibility: 1, score: null, verdict: 'unknown', confidence: 'low',
        reasons: [`Lookup failed: ${(e as Error).message}`],
        gpsr: false, adLibraryUrl: buildAdLibraryUrl(target.query, country),
        queriesUsed: localized ?? [target.query],
      });
    }

    cursor++;
    /* Committed after every pair. A kill between pairs loses at most
       the one in flight, never the ones already paid for. */
    await savePayload(job.id, p, { cursor, status: 'running', attempts: 0 });
  }

  if (cursor >= total) {
    await savePayload(job.id, p, { step: 'finalize', status: 'running', attempts: 0 });
  }
}

async function stepFinalize(job: AutoJob, p: JobPayload) {
  const products = p.products ?? [];
  const verdicts = p.verdicts ?? {};
  const totalAds = p.apifyAds ?? 0;

  /* Discovery ads are a per-job cost, not a per-product one; attributing
     the whole bill to each row would report 10× the real spend. */
  const perProduct = products.length ? Math.round(totalAds / products.length) : 0;

  for (let i = 0; i < products.length; i++) {
    const product = products[i];
    const scan = buildScan(
      { name: product.name },
      job.source_country as CountryCode,
      verdicts[String(i)] ?? [],
      perProduct,
    );

    await execute(
      `INSERT INTO niche_auto_results
         (run_date, niche, product_json, market_scan, best_market)
       VALUES (?, ?, ?, ?, ?)`,
      [job.run_date, job.niche, JSON.stringify(product), JSON.stringify(scan), scan.best],
    );

    /* Marked seen on publication, not on approval: the point of dedup
       is not showing Salik the same row twice, and it has now been
       shown. The pool handoff re-marks it as 'pooled' (never expires)
       when he accepts it. */
    await markSeen(product.name, product.imageHash, 'shown');
  }

  await advance(job.id, {
    step: 'finalize', status: 'done', attempts: 0,
    payload_json: JSON.stringify({
      apifyAds: totalAds, skippedSeen: p.skippedSeen ?? 0,
      products: products.length, note: p.note,
    }),
  });
}

/* ═══ Dispatcher ══════════════════════════════════════════════════ */

const STEPS: Record<Step, (j: AutoJob, p: JobPayload, deadline: number) => Promise<void>> = {
  discover_start:   (j, p) => stepDiscoverStart(j, p),
  discover_wait:    (j, p) => stepDiscoverWait(j, p),
  discover_analyze: (j, p) => stepDiscoverAnalyze(j, p),
  localize:         (j, p) => stepLocalize(j, p),
  scan:             stepScan,
  finalize:         (j, p) => stepFinalize(j, p),
};

/** Runs one step. Returns whether the chain should keep going. */
async function runOneStep(deadline: number): Promise<{ more: boolean; detail: string }> {
  if (!(await isEnabled())) return { more: false, detail: 'automation disabled' };

  const job = await claimNextJob();
  if (!job) return { more: false, detail: 'no pending jobs' };

  if (await isDryRun()) {
    /* Dry run proves the plumbing — rotation, claiming, chaining — with
       zero Apify spend, so the first night can be watched safely. */
    await advance(job.id, {
      status: 'done', step: 'finalize',
      payload_json: JSON.stringify({ dryRun: true, niche: job.niche, source: job.source_country }),
    });
    return { more: true, detail: `dry run: ${job.niche}/${job.source_country}` };
  }

  const payload = readPayload(job);
  const step = job.step;

  try {
    await STEPS[step](job, payload, deadline);
  } catch (e) {
    await failJob(job, `${step}: ${(e as Error).message}`);
  }

  return { more: true, detail: `${job.niche}/${job.source_country} @ ${step}` };
}

async function chain(req: NextRequest) {
  const base = process.env.APP_URL || `https://${req.headers.get('host')}`;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) return;
  try {
    /* Fire and forget. The child answers in milliseconds because it
       does its own work in after() too, so this never nests. */
    await fetch(`${base}/api/niche-scraper/cron/tick`, {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}` },
    });
  } catch { /* the watchdog re-enters the chain */ }
}

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = req.headers.get('authorization');
  /* Vercel Cron sends the same bearer when CRON_SECRET is set, so this
     covers the scheduled trigger, the watchdog and the manual button. */
  return header === `Bearer ${secret}`;
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!(await acquireLease())) {
    return NextResponse.json({ skipped: 'another tick holds the lease' }, { status: 200 });
  }

  /* Respond first, work after. Keeps the caller — Vercel Cron, the
     watchdog, or the previous link — from waiting on a 45-second step. */
  after(async () => {
    const deadline = Date.now() + STEP_BUDGET_MS;
    let more = false;
    try {
      ({ more } = await runOneStep(deadline));
    } catch { /* never let the chain die on an unexpected throw */ }
    finally {
      await releaseLease();
    }
    if (more) await chain(req);
  });

  return NextResponse.json({ accepted: true }, { status: 202 });
}

/** Read-only status, for the UI panel. */
export async function GET(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const jobs = await execute(
    `SELECT id, run_date, niche, source_country, step, status, cursor, error, attempts, updated_at
     FROM niche_auto_jobs ORDER BY id DESC LIMIT 20`,
  );
  return NextResponse.json({
    enabled: (await getSetting('niche_auto_enabled')) === '1',
    jobs: jobs.rows,
  });
}
