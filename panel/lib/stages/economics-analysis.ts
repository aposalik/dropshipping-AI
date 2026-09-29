/* ECONOMICS_ANALYSIS stage — compute markup, contribution, and Max CAC
   per canonical_product. Feeds G4 (economics) and the mentor-rubric
   hard-stops (markup < 3x, contribution < $25).

   V1 sourcing: sell_price from the highest-domain landing page in the
   cluster is a good future target, but scraping landing pages is out of
   scope for V1. Instead we take the sell_price as an ESTIMATE from
   heuristics unless overridden per-run:

     • US baseline retail multiple ≈ 4.5× landed cost
     • DE/FR baseline retail multiple ≈ 4.0× landed cost
     • Other baseline: 4.0× landed cost

   landed_cost = CJ cogs + estimated shipping (default $3.50 US, $4.50 EU).
   payment_fee = 3% of sell_price
   returns_reserve = 8% of sell_price
   platform_fee = 1% of sell_price (Shopify Standard baseline)

   All values are stamped with provenance ASSUMED in gates_json; the UI
   surfaces them as "assumed, adjust me" rather than presenting them as
   observed. Real observed sell_price arrives in Phase 5 (landing-page
   fetch). */

import { execute } from '@/lib/db';
import {
  ensureResearchSchema, getRun, type RunState,
} from '@/lib/research-runs-store';
import type { StageOutcome } from './dispatcher';

const STAGE: RunState = 'ECONOMICS_ANALYSIS';

const RETAIL_MULTIPLE_BY_COUNTRY: Record<string, number> = {
  US: 4.5, CA: 4.3, GB: 4.2, AU: 4.3,
  DE: 4.0, FR: 4.0, IT: 4.0, ES: 4.0,
  TR: 3.8,
};

const SHIPPING_USD_BY_COUNTRY: Record<string, number> = {
  US: 3.5, CA: 4.0, GB: 4.5, AU: 5.0,
  DE: 4.5, FR: 4.5, IT: 4.5, ES: 4.5,
  TR: 5.0,
};

const PAYMENT_FEE_PCT = 0.03;
const RETURNS_RESERVE_PCT = 0.08;
const PLATFORM_FEE_PCT = 0.01;
const TARGET_NET_PROFIT_USD = 25;   // Mentor rubric baseline

/* Bundle multiplier for cheap products (reviewer's note).
   Real dropshippers upsell 2-packs / bundles on sub-$30 items, so a
   $16 lint roller lands at an effective AOV of $16 × 1.8 = $28.80.
   Applied ONLY when observed sell_price < BUNDLE_TRIGGER — a $89 item
   already clears the target profit alone. */
const BUNDLE_TRIGGER_USD = 30;
const BUNDLE_MULTIPLIER = 1.8;

export async function runEconomicsAnalysis(runId: number): Promise<StageOutcome> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);

  const country = run.country;
  const retailMultiple = RETAIL_MULTIPLE_BY_COUNTRY[country] ?? 4.0;
  const shipping = SHIPPING_USD_BY_COUNTRY[country] ?? 4.5;

  /* Shortlisted-only. Non-shortlisted canonicals get null economics rows
     via scoring's default handling. */
  const rows = await execute(
    `SELECT cp.id                            AS canon_id,
            sm.cogs                          AS cogs,
            sm.confidence                    AS cogs_conf,
            sm.method                        AS cogs_method,
            plo.observed_sell_price          AS observed_price,
            plo.price_provenance             AS price_provenance,
            plo.price_currency               AS price_currency,
            plo.weight_grams                 AS weight_grams
       FROM canonical_products cp
  LEFT JOIN supplier_matches_v2 sm
         ON sm.canonical_product_id = cp.id
  LEFT JOIN economic_assessments ea
         ON ea.canonical_product_id = cp.id
  LEFT JOIN product_landing_observations plo
         ON plo.canonical_product_id = cp.id
      WHERE cp.run_id = ?
        AND cp.shortlist_rank IS NOT NULL
        AND ea.canonical_product_id IS NULL`,
    [runId],
  );

  let assessed = 0;
  let unsourced = 0;
  let passing = 0;
  let hardStopped = 0;

  for (const r of rows.rows) {
    const canonId = Number(r['canon_id']);
    const cogs = r['cogs'] === null ? null : Number(r['cogs']);
    const cogsMethod = (r['cogs_method'] as string) ?? null;

    if (cogs === null || cogs <= 0) {
      /* No supplier match → we can't compute Max CAC. Write a row with
         provenance ASSUMED but NO hard_stops — missing supplier is a
         soft signal that lowers G6, not a REJECT trigger. Real winners
         often surface before their CJ listing catches up; killing them
         at this gate loses too many candidates. */
      await execute(
        `INSERT INTO economic_assessments
           (canonical_product_id, sell_price, landed_cost, markup,
            contribution, max_cac, gates_json)
         VALUES (?, NULL, NULL, NULL, NULL, NULL, ?)`,
        [canonId, JSON.stringify({
          provenance: 'ASSUMED',
          hard_stops: [],
          notes: 'No supplier match; unit economics unknown (soft-flagged, not a hard-stop)',
          unsourced: true,
        })],
      );
      unsourced++;
      continue;
    }

    const landedCost = cogs + shipping;
    const observedPrice = r['observed_price'] === null ? null : Number(r['observed_price']);
    const priceProvenance = (r['price_provenance'] as string) ?? 'none';
    const listedPrice = observedPrice && observedPrice > 0
      ? round2(observedPrice)
      : round2(cogs * retailMultiple);
    /* Bundle AOV — cheap products get evaluated at effective AOV, not
       list price. Otherwise every $16 lint roller rejects on principle. */
    const bundled = listedPrice < BUNDLE_TRIGGER_USD;
    const sellPrice = bundled ? round2(listedPrice * BUNDLE_MULTIPLIER) : listedPrice;
    const sellPriceSource = observedPrice && observedPrice > 0
      ? bundled ? `observed:${priceProvenance}·bundle${BUNDLE_MULTIPLIER}x`
                : `observed:${priceProvenance}`
      : `heuristic:${retailMultiple}x`;
    const paymentFee = round2(sellPrice * PAYMENT_FEE_PCT);
    const returnsReserve = round2(sellPrice * RETURNS_RESERVE_PCT);
    const platformFee = round2(sellPrice * PLATFORM_FEE_PCT);
    const contribution = round2(sellPrice - landedCost - paymentFee - returnsReserve - platformFee);
    const maxCac = round2(contribution - TARGET_NET_PROFIT_USD);
    const markup = round2(sellPrice / Math.max(landedCost, 0.01));

    /* Hard-stops per mentor rubric. Applied at score time; recorded here
       so the UI can show WHY the score dropped. */
    const hardStops: string[] = [];
    if (markup < 3) hardStops.push('markup_below_3x');
    if (contribution < TARGET_NET_PROFIT_USD) hardStops.push('contribution_below_25');
    if (maxCac <= 0) hardStops.push('max_cac_non_positive');

    /* Stress test: cost +15%, ship +20%, refund reserve ×2. If it fails
       under stress, log a WARNING but don't hard-stop unless it also
       fails the base case. */
    const stressLandedCost = cogs * 1.15 + shipping * 1.20;
    const stressReturns = returnsReserve * 2;
    const stressContribution = sellPrice - stressLandedCost - paymentFee - stressReturns - platformFee;
    const stressPass = stressContribution >= TARGET_NET_PROFIT_USD * 0.6;

    if (hardStops.length === 0) passing++;
    else hardStopped++;

    await execute(
      `INSERT INTO economic_assessments
         (canonical_product_id, sell_price, landed_cost, markup,
          contribution, max_cac, gates_json)
       VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        canonId, sellPrice, round2(landedCost), markup, contribution, maxCac,
        JSON.stringify({
          provenance: observedPrice ? 'OBSERVED' : 'ASSUMED',
          sell_price_source: sellPriceSource,
          shipping_source: `heuristic:${country}`,
          payment_fee_pct: PAYMENT_FEE_PCT,
          returns_reserve_pct: RETURNS_RESERVE_PCT,
          platform_fee_pct: PLATFORM_FEE_PCT,
          target_net_profit_usd: TARGET_NET_PROFIT_USD,
          cogs_method: cogsMethod,
          stress_test_pass: stressPass,
          hard_stops: hardStops,
        }),
      ],
    );
    assessed++;
  }

  return {
    done: true,
    progress: { assessed, unsourced, passing, hardStopped, canons: rows.rows.length },
    costUsd: 0,
  };
}

function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

void STAGE;
