/* OPERATOR_RESOLUTION stage — group storefronts that belong to the same
   operator. Fixes the spec's Rule 6 violation the old page had:

     "3 stores" doesn't equal "3 independent sellers" when all three share
     the same Meta Pixel, support email, or legal name.

   Algorithm:
     1. Load every distinct landing_domain observed in this run.
     2. Fetch each domain's landing page (cached, bounded concurrency).
     3. Extract operator signals (pixel/GA/email/phone/legal name/shopify shop).
     4. Union-find: any pair of domains sharing a signal above the merge
        threshold gets unioned. High-confidence signals (pixel, GA)
        immediately union; low-confidence signals need to compound.
     5. Materialize each union group into `operators` +
        `operator_storefront_links`. Backfill `normalized_ads.operator_id`.

   Edge cases:
     • A domain we couldn't fetch stays in its own operator group. Correct
       — we lack the evidence to merge it and false merges are worse than
       under-merges (spec Part 11).
     • Two domains sharing a Shopify tenant (both …/cdn.shopify.com) is
       NOT a merge signal — Shopify hosts everyone. shopify_shop
       (e.g. acme-store.myshopify.com) IS, because that IS the tenant id.

   Cost: free apart from HTTP. Wall-clock bounded — self-defers if the
   55s cap looms; the router calls back and the union-find resumes from
   `operators` already in the DB.
*/

import { execute, executeBatch } from '@/lib/db';
import {
  ensureResearchSchema, getRun, type RunState,
} from '@/lib/research-runs-store';
import { record } from '@/lib/budget-manager';
import { fetchLandingPagesBulk } from '@/lib/landing-page-fetch';
import { extractOperatorSignals, type OperatorSignal } from '@/lib/research/operator-signals';
import type { StageOutcome } from './dispatcher';

const STAGE: RunState = 'OPERATOR_RESOLUTION';
const STAGE_DEADLINE_MS = 44_000;

/* Per-tick cap on distinct domains resolved. Landing-fetch + signal
   extraction + O(n²) union-find don't scale to 500+ domains inside a
   55s route. Ordered by "how many ads point at this domain" — the top
   ones matter most for downstream operator counts. Rest processed on
   future ticks. */
const MAX_DOMAINS_PER_TICK = 60;

/* Minimum single-signal confidence to trigger an immediate union.
   Below this, the signal is *evidence* but not enough on its own — two
   pieces of low-conf evidence for the same pair also union. */
const MERGE_THRESHOLD = 0.65;

/* Signal weight cap when combining. Prevents "three shared shopify tenants"
   from over-scoring against real identity signals. */
function combinedConfidence(signals: OperatorSignal[]): number {
  /* Cheap OR-of-independent-signals model:
       1 - Π(1 - conf_i)  clamped to <= 0.99. */
  let miss = 1;
  for (const s of signals) miss *= (1 - Math.min(0.9, s.confidence));
  return Math.min(0.99, 1 - miss);
}

export async function runOperatorResolution(runId: number): Promise<StageOutcome> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);

  /* Distinct landing domains for this run, ordered by how many ads
     reference them. Skip domains already linked to an operator (from a
     prior tick). Capped so a wide scrape doesn't stall the pipeline. */
  const domainsRes = await execute(
    `SELECT na.landing_domain AS domain, COUNT(*) AS ad_count
       FROM normalized_ads na
      WHERE na.run_id = ?
        AND na.landing_domain IS NOT NULL
        AND na.landing_domain != ''
        AND na.operator_id IS NULL
      GROUP BY na.landing_domain
   ORDER BY ad_count DESC
      LIMIT ?`,
    [runId, MAX_DOMAINS_PER_TICK],
  );
  const domains = domainsRes.rows
    .map(r => String(r['domain']))
    .filter(Boolean);

  if (domains.length === 0) {
    return { done: true, progress: { domains: 0, operators: 0, merges: 0 }, costUsd: 0, note: 'no domains' };
  }

  /* 1) Fetch every domain's landing page (bounded concurrency, cached). */
  const startMs = Date.now();
  const pages = await fetchLandingPagesBulk(
    domains.map(d => `https://${d}`),
    4,
    Math.max(1000, STAGE_DEADLINE_MS - (Date.now() - startMs) - 8000),
  );
  const reachable = domains.filter(d => pages.get(`https://${d}`.replace(/\/$/, ''))
                                     || pages.get(`https://${d}`));

  /* 2) Extract signals per domain. Domains we couldn't fetch keep an
        empty signal list — they'll each become their own operator. */
  const domainSignals = new Map<string, OperatorSignal[]>();
  for (const d of domains) {
    const page = pages.get(`https://${d}`) ?? null;
    if (!page) { domainSignals.set(d, []); continue; }
    domainSignals.set(d, extractOperatorSignals(page.html));
  }

  if (Date.now() - startMs > STAGE_DEADLINE_MS - 4000) {
    return {
      done: false,
      progress: { domains: domains.length, reachable: reachable.length, phase: 'fetch' },
      costUsd: 0, note: 'deferred: wall-clock during fetch',
    };
  }

  /* 3) Union-find over the domain set. Two-pass:
        (a) any single signal >= MERGE_THRESHOLD → immediate union
        (b) any pair of domains that COMPOUND to >= MERGE_THRESHOLD across
            multiple weaker signals → union.
     The pair index lets us find candidates without an O(n²) scan of the
     signal cross-product. */

  const parent = new Map<string, string>();
  domains.forEach(d => parent.set(d, d));
  const find = (x: string): string => {
    let p = parent.get(x) ?? x;
    while (p !== parent.get(p)) p = parent.get(p) ?? p;
    /* Path compression. */
    let cur = x;
    while (parent.get(cur) !== p) {
      const next = parent.get(cur) ?? p;
      parent.set(cur, p);
      cur = next;
    }
    return p;
  };
  const union = (a: string, b: string) => {
    const ra = find(a), rb = find(b);
    if (ra !== rb) parent.set(ra, rb);
  };

  /* Signal-value → domains that expose it. If a pixel id maps to 3
     domains, all 3 union. */
  const bySignal = new Map<string, Set<string>>();
  for (const [d, sigs] of domainSignals) {
    for (const s of sigs) {
      const key = `${s.kind}:${s.value}`;
      let set = bySignal.get(key);
      if (!set) { set = new Set(); bySignal.set(key, set); }
      set.add(d);
    }
  }

  let merges = 0;
  const mergeEvidence: Array<{ a: string; b: string; signals: OperatorSignal[] }> = [];

  /* Pass (a) — high-confidence single-signal unions. */
  for (const [key, ds] of bySignal) {
    if (ds.size < 2) continue;
    const kind = key.split(':', 1)[0] as OperatorSignal['kind'];
    const conf = domainSignals.get([...ds][0])?.find(s => s.kind === kind)?.confidence ?? 0;
    if (conf < MERGE_THRESHOLD) continue;
    const arr = [...ds];
    for (let i = 1; i < arr.length; i++) {
      union(arr[0], arr[i]);
      merges++;
      mergeEvidence.push({
        a: arr[0], b: arr[i],
        signals: [{ kind, value: key.slice(kind.length + 1), confidence: conf, evidence: 'high-conf shared' }],
      });
    }
  }

  /* Pass (b) — compound low-confidence signals. For every unordered pair
     that shares AT LEAST TWO signals of any strength, combine and merge
     if the combined confidence clears the threshold. Bounded O(n²) but
     domains here rarely exceed ~40 per run. */
  for (let i = 0; i < domains.length; i++) {
    for (let j = i + 1; j < domains.length; j++) {
      const a = domains[i], b = domains[j];
      if (find(a) === find(b)) continue;
      const shared = sharedSignals(domainSignals.get(a) ?? [], domainSignals.get(b) ?? []);
      if (shared.length < 2) continue;
      if (combinedConfidence(shared) >= MERGE_THRESHOLD) {
        union(a, b);
        merges++;
        mergeEvidence.push({ a, b, signals: shared });
      }
    }
  }

  if (Date.now() - startMs > STAGE_DEADLINE_MS - 2000) {
    return {
      done: false,
      progress: { domains: domains.length, reachable: reachable.length, merges, phase: 'union' },
      costUsd: 0, note: 'deferred: wall-clock during union',
    };
  }

  /* 4) Materialize operators + links. Root domain gets to be the
        "canonical" storefront in the operators row; every domain in the
        group gets an operator_storefront_links entry with its
        top-strength signal. */

  const groups = new Map<string, string[]>();
  for (const d of domains) {
    const root = find(d);
    const arr = groups.get(root) ?? [];
    arr.push(d);
    groups.set(root, arr);
  }

  let operatorsCreated = 0;
  const domainToOperatorId = new Map<string, number>();

  for (const [root, members] of groups) {
    const rootSignals = domainSignals.get(root) ?? [];
    const email = rootSignals.find(s => s.kind === 'email')?.value ?? null;
    const legalName = rootSignals.find(s => s.kind === 'legal_name')?.value ?? null;
    const phone = rootSignals.find(s => s.kind === 'phone')?.value ?? null;
    const evidenceJson = JSON.stringify({
      root,
      members,
      signals: rootSignals,
      mergedBy: mergeEvidence
        .filter(m => members.includes(m.a) || members.includes(m.b))
        .map(m => ({ a: m.a, b: m.b, signals: m.signals })),
    });

    const ins = await execute(
      `INSERT INTO operators (canonical_email, legal_name, phone, evidence_json)
       VALUES (?, ?, ?, ?)`,
      [email, legalName, phone, evidenceJson],
    );
    const opId = Number(ins.lastInsertRowid);
    operatorsCreated++;

    for (const domain of members) {
      const sig = pickPrimarySignal(domainSignals.get(domain) ?? []);
      /* No signals → the domain is genuinely alone; still recorded as
         its own operator so downstream counts work. */
      try {
        await execute(
          `INSERT INTO operator_storefront_links (operator_id, domain, signal, confidence)
           VALUES (?, ?, ?, ?)
           ON CONFLICT(operator_id, domain, signal) DO UPDATE SET
             confidence = MAX(confidence, excluded.confidence)`,
          [opId, domain, sig?.kind ?? 'none', sig?.confidence ?? 0],
        );
      } catch { /* PK conflict on retry — safe to ignore */ }
      domainToOperatorId.set(domain, opId);
    }
  }

  /* 5) Backfill normalized_ads.operator_id. Batched for network round-trips. */
  const backfill: Array<{ sql: string; args: (string | number | null)[] }> = [];
  for (const [domain, opId] of domainToOperatorId) {
    backfill.push({
      sql: `UPDATE normalized_ads SET operator_id = ? WHERE run_id = ? AND landing_domain = ?`,
      args: [opId, runId, domain],
    });
  }
  if (backfill.length > 0) {
    /* Turso batches are cheap but capped in payload — chunk if huge. */
    const CHUNK = 40;
    for (let i = 0; i < backfill.length; i += CHUNK) {
      await executeBatch(backfill.slice(i, i + CHUNK));
    }
  }

  await record({
    runId, stage: STAGE, provider: 'other',
    action: 'operator-resolution', units: domains.length, unitCost: 0,
  });

  /* Check if any domains remain unresolved — if so, defer the stage so
     the router re-invokes it on the next tick. */
  const remainingRes = await execute(
    `SELECT COUNT(DISTINCT landing_domain) AS ct
       FROM normalized_ads
      WHERE run_id = ? AND landing_domain IS NOT NULL
        AND landing_domain != '' AND operator_id IS NULL`,
    [runId],
  );
  const remaining = Number(remainingRes.rows[0]?.['ct'] ?? 0);
  const done = remaining === 0;

  return {
    done,
    progress: {
      domains: domains.length,
      reachable: reachable.length,
      operators: operatorsCreated,
      merges,
      remaining,
      cap: MAX_DOMAINS_PER_TICK,
      collapsedRatio: domains.length > 0
        ? Math.round((1 - operatorsCreated / domains.length) * 100) / 100
        : 0,
    },
    costUsd: 0,
    note: done ? undefined : `deferred: ${remaining} domains remaining`,
  };
}

/* ─── Helpers ────────────────────────────────────────────── */

function sharedSignals(a: OperatorSignal[], b: OperatorSignal[]): OperatorSignal[] {
  const bKeys = new Set(b.map(s => `${s.kind}:${s.value}`));
  return a.filter(s => bKeys.has(`${s.kind}:${s.value}`));
}

function pickPrimarySignal(signals: OperatorSignal[]): OperatorSignal | null {
  if (signals.length === 0) return null;
  return [...signals].sort((x, y) => y.confidence - x.confidence)[0];
}
