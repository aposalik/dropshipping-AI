/* SUPPLIER_ANALYSIS stage — match each canonical_product against CJ /
   AliExpress / Zendrop via the existing supplier waterfall.

   Reuses lib/supplier-match matchProducts() — no need to reinvent the
   deadline logic, adapter selection, or per-target scoring. Results go
   into supplier_matches_v2 (new V2 table; the old supplier_matches lives
   inside SupplierMatch as an in-memory shape only).

   Budget policy: this stage is FREE (CJ has no per-call charge at the
   volumes Sellora uses) but rate-limited to ~1 req/sec. The 55s cap is
   the constraint. Self-defers with `done: false` when the wall-clock
   runs low — resumable on the next tick. */

import { execute } from '@/lib/db';
import {
  ensureResearchSchema, getRun, type RunState,
} from '@/lib/research-runs-store';
import { record } from '@/lib/budget-manager';
import { matchProducts, buildSupplierQuery, type MatchTarget } from '@/lib/supplier-match';
import type { StageOutcome } from './dispatcher';

const STAGE: RunState = 'SUPPLIER_ANALYSIS';
const STAGE_DEADLINE_MS = 45_000;

/* COGS-to-sell-price sanity band per the code review. Real dropship
   COGS lands 20-40% of retail (2.5-5× markup). A $34 CJ SKU on a $299
   mattress is 11% — outside our sane band, drop the match. On the
   upside, COGS > 50% means the operator is barely making margin;
   probably a mis-match too. */
const COGS_MIN_PCT_OF_SELL = 0.15;
const COGS_MAX_PCT_OF_SELL = 0.50;

interface CanonRow {
  id: number;
  generic_name: string;
  image_hash_centroid: string | null;
  ad_count: number;
  distinct_domains: number;
}

/* Best CJ query: prefer the LLM-generated search noun (2-5 words already,
   no brand cruft) verbatim. Only rebuild when we have to fall back to
   the ad headline (long, contains brand codes). */
function pickCjQuery(bestQuery: string | null, genericName: string): string {
  if (bestQuery) {
    const wc = bestQuery.trim().split(/\s+/).length;
    /* 1-5 words is already a good CJ query — use as-is. Longer strings
       need the brand/modifier stripping pass. */
    if (wc >= 1 && wc <= 5) return bestQuery.trim();
    return buildSupplierQuery(bestQuery, genericName);
  }
  return buildSupplierQuery(genericName, genericName);
}

export async function runSupplierAnalysis(runId: number): Promise<StageOutcome> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);

  /* Match shortlisted products only. Also pull the OBSERVED SELL PRICE
     if landing observation ran — used for the price-sanity check on the
     supplier match. */
  const rows = await execute(
    `SELECT cp.id, cp.generic_name, cp.image_hash_centroid, cp.ad_count, cp.distinct_domains,
            plo.observed_sell_price AS observed_sell_price,
            (SELECT sq.query
               FROM normalized_ads na
               JOIN search_queries sq ON sq.id = na.query_id
              WHERE na.canonical_product_id = cp.id AND na.query_id IS NOT NULL
           ORDER BY (sq.type = 'solution') DESC, sq.priority DESC
              LIMIT 1) AS best_query
       FROM canonical_products cp
  LEFT JOIN supplier_matches_v2 sm  ON sm.canonical_product_id = cp.id
  LEFT JOIN product_landing_observations plo ON plo.canonical_product_id = cp.id
      WHERE cp.run_id = ?
        AND cp.ad_count > 0
        AND cp.shortlist_rank IS NOT NULL
        AND sm.id IS NULL
   ORDER BY cp.shortlist_rank ASC`,
    [runId],
  );

  const canons: (CanonRow & { best_query: string | null; observed_sell_price: number | null })[] = rows.rows.map(r => ({
    id: Number(r['id']),
    generic_name: String(r['generic_name']),
    image_hash_centroid: (r['image_hash_centroid'] as string) ?? null,
    ad_count: Number(r['ad_count']),
    distinct_domains: Number(r['distinct_domains']),
    best_query: (r['best_query'] as string) ?? null,
    observed_sell_price: r['observed_sell_price'] === null ? null : Number(r['observed_sell_price']),
  }));

  if (canons.length === 0) {
    return { done: true, progress: { matched: 0, none: 0, canons: 0 }, costUsd: 0, note: 'nothing to match' };
  }

  const targets: MatchTarget[] = canons.map(c => ({
    id: String(c.id),
    /* Prefer the seller-side search noun (from the ad-library query that
       surfaced this cluster) VERBATIM if it's already a short product
       phrase. Only run buildSupplierQuery when the source is a long ad
       headline that needs brand-token stripping. Reviewer's specific
       "HYDRA-X1 Emergency Water Filter Straw" case: the search query
       was probably "water filter straw" — send that direct to CJ. */
    query: pickCjQuery(c.best_query, c.generic_name),
    imageHash: c.image_hash_centroid,
  }));

  const deadline = Date.now() + STAGE_DEADLINE_MS;
  const batch = await matchProducts(targets, deadline);

  let matched = 0;
  let none = 0;
  let rejectedForPrice = 0;
  for (const c of canons) {
    const m = batch.matches.get(String(c.id));
    if (!m) continue;

    /* Price sanity — if we have an observed sell price AND CJ returned
       a COGS, the ratio must be plausible for a real dropship. Ratios
       outside 10-50% mean the matcher latched onto an unrelated SKU
       (the classic "supplement matched to mattress" case from the
       code review). Drop the match rather than store a wrong one. */
    let cleaned = m;
    if (m.matched && m.cogs !== null && m.cogs > 0
        && c.observed_sell_price !== null && c.observed_sell_price > 0) {
      const ratio = m.cogs / c.observed_sell_price;
      if (ratio < COGS_MIN_PCT_OF_SELL || ratio > COGS_MAX_PCT_OF_SELL) {
        cleaned = {
          ...m,
          matched: false,
          method: 'none',
          pid: null,
          cogs: null,
          reason: `price sanity failed: COGS $${m.cogs.toFixed(2)} vs sell $${c.observed_sell_price.toFixed(2)} (ratio ${(ratio * 100).toFixed(0)}%)`,
        };
        rejectedForPrice++;
      }
    }

    if (cleaned.matched) matched++; else none++;
    await execute(
      `INSERT INTO supplier_matches_v2
         (canonical_product_id, supplier, pid, cogs, method, confidence, url, image)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [c.id, cleaned.supplier, cleaned.pid, cleaned.cogs, cleaned.method, cleaned.confidence, cleaned.url, cleaned.image],
    );
  }

  /* Log $0 cost with unit count = number of lookups. Useful for
     "why did the supplier stage take 40s" post-mortems. */
  if (batch.enriched > 0) {
    await record({
      runId, stage: STAGE, provider: 'cj',
      action: 'supplier-match',
      units: batch.enriched, unitCost: 0,
    });
  }

  /* If the deadline chopped us short, self-defer so the router marks the
     stage `running` and picks it up again next tick. */
  const done = batch.skippedForTime === 0;
  return {
    done,
    progress: {
      matched, none, rejectedForPrice, canons: canons.length,
      skippedForTime: batch.skippedForTime,
      supplierError: batch.error ?? null,
    },
    costUsd: 0,
    note: done ? undefined : `deferred: ${batch.skippedForTime} skipped for time`,
  };
}
