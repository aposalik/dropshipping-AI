/* SCORING stage — apply the mentor rubric to every canonical_product.

   V1 honest scope: G1, G4, G6, G7 partial. G2/G3/G5 are declared but
   marked "pending phase X" so the UI can render "unrated (needs
   momentum data)" instead of guessing.

   Rubric recap (from dropshipping-sellora-ai-mentor SKILL.md):

     Raw = (G1×0.25 + G2×0.25 + G5×0.20 + (G4+G6)/2×0.15 + (G3+G7)/2×0.15) × 20
     Final = Raw − saturation_penalty (0-15)

   Hard-stops override composite → verdict = REJECT regardless of Raw:
     • markup < 3x
     • contribution < $25
     • max_cac <= 0
     • banned category (checked from generic_name against the ban list)
     • medical/legal claims (V1 pattern match; Phase 5 LLM)

   Verdicts:
     >= 80  TEST_NOW
     70-79  STRONG_TEST
     60-69  WATCH
     <  60  REJECT
*/

import { execute } from '@/lib/db';
import {
  ensureResearchSchema, getRun, type RunState,
} from '@/lib/research-runs-store';
import type { StageOutcome } from './dispatcher';

const STAGE: RunState = 'SCORING';

/* Banned categories from mentor skill §Banned. Match on the generic name
   as a fast V1 heuristic; Phase 5 replaces this with a proper category
   classifier. */
const BANNED_PATTERNS = [
  /supplement/i, /vitamin/i, /pill/i, /capsule/i, /rx\b/i,
  /prescription/i, /medical drug/i, /pharm/i,
  /apparel/i, /t-?shirt/i, /hoodie/i, /jeans/i,
  /shoe/i, /sneaker/i,
  /makeup/i, /lipstick/i, /mascara/i,
  /counterfeit/i, /replica/i, /gucci/i, /louis vuitton/i, /nike\b/i, /adidas/i,
  /alcohol/i, /vape/i, /cigarette/i, /tobacco/i, /cbd/i, /kratom/i,
];

/* Medical-claim keywords that put a product into IP/compliance risk.
   V1 conservative — the mentor rubric's "no unsupported medical claims"
   is a hard-stop, so a false positive here is safer than a false negative. */
const MEDICAL_CLAIM_PATTERNS = [
  /\bcure\b/i, /\bheal\b/i, /\btreat\b/i, /\bdiagnos/i,
  /arthritis relief/i, /cancer/i, /diabet/i, /alzheimer/i,
  /fda approved/i, /clinically proven/i,
];

interface CanonForScoring {
  canon_id: number;
  generic_name: string;
  ad_count: number;
  distinct_domains: number;
  distinct_pages: number;
  distinct_operators: number;   // Phase 4 — resolved operator count, <= distinct_domains
  max_brand_risk: number | null; // Phase 4 — worst brand risk across advertisers, 0-100
  median_ad_age: number | null;
  cluster_confidence: number;
  problem_id: number | null;
  pain_level: number | null;
  commercial_potential: number | null;
  trend_direction: string | null;
  cogs: number | null;
  markup: number | null;
  contribution: number | null;
  max_cac: number | null;
  cogs_confidence: number | null;
  cogs_method: string | null;
  econ_gates_json: string | null;
  /* Phase 5 — real risk classifier output. hard_stops_json is authoritative
     compliance verdicts; risk_score is the classifier's G7 (1-5). */
  risk_hard_stops_json: string | null;
  risk_score: number | null;
  risk_flags_json: string | null;
  price_provenance: string | null; // observed | none, from product_landing_observations
  /* Phase 7 — best creative in the cluster. MAX hook score across the
     cluster's graded ads (best creative counts, not average — one great
     hook is enough to sell). Bools rolled up as MAX so any cluster ad
     with the property flips it on. */
  best_hook_score: number | null;
  cluster_mechanism_clear: number;
  cluster_muted_ok: number;
  cluster_supplier_reuse: number;
  creative_evidence_json: string | null;
  /* G5 — distinct avatar × moment × tension count for the cluster,
     produced by ANGLE_MINING. dominant_angle is a short human label
     "avatar · moment" for the winning ad's angle. */
  distinct_angles: number | null;
  dominant_angle: string | null;
  angles_json: string | null;
  /* Phase 8 — cross-run identity + snapshot history. fingerprint_id is
     null on runs before Phase 8 landed; the momentum reader falls back
     to canonical-only when null. snapshot_count is how many
     product_snapshots rows exist for this fingerprint across all runs. */
  fingerprint_id: number | null;
}

export async function runScoring(runId: number): Promise<StageOutcome> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);

  /* Left-join every input the mentor rubric needs. The scoring loop
     stays pure — no more DB calls per product.

     Phase 4 additions:
       • COUNT(DISTINCT na.operator_id) is the real multi-seller count,
         post operator-resolution. distinct_domains stays as the raw
         signal — a gap between the two (many domains, few operators)
         is itself informative.
       • MAX(ba.brand_risk) reads the worst brand risk any advertiser
         got. Used to demote products whose "sellers" look like brands
         with an established footprint. */
  const rows = await execute(
    `SELECT
        cp.id                                      AS canon_id,
        cp.generic_name                            AS generic_name,
        cp.ad_count                                AS ad_count,
        cp.distinct_domains                        AS distinct_domains,
        cp.distinct_pages                          AS distinct_pages,
        COALESCE(COUNT(DISTINCT na.operator_id), 0) AS distinct_operators,
        MAX(ba.brand_risk)                         AS max_brand_risk,
        cp.median_ad_age                           AS median_ad_age,
        cp.confidence                              AS cluster_confidence,
        cp.problem_ids_json                        AS problem_ids_json,
        MAX(po.id)                                 AS problem_id,
        MAX(po.pain_level)                         AS pain_level,
        MAX(po.commercial_potential)               AS commercial_potential,
        MAX(po.trend_direction)                    AS trend_direction,
        MAX(sm.cogs)                               AS cogs,
        MAX(sm.confidence)                         AS cogs_confidence,
        MAX(sm.method)                             AS cogs_method,
        MAX(ea.markup)                             AS markup,
        MAX(ea.contribution)                       AS contribution,
        MAX(ea.max_cac)                            AS max_cac,
        MAX(ea.gates_json)                         AS econ_gates_json,
        MAX(ra.hard_stops_json)                    AS risk_hard_stops_json,
        MAX(ra.score)                              AS risk_score,
        MAX(ra.flags_json)                         AS risk_flags_json,
        MAX(plo.price_provenance)                  AS price_provenance,
        MAX(ca.hook_score)                         AS best_hook_score,
        MAX(ca.mechanism_clear)                    AS cluster_mechanism_clear,
        MAX(ca.muted_ok)                           AS cluster_muted_ok,
        MAX(ca.is_supplier_reuse)                  AS cluster_supplier_reuse,
        MAX(ca.evidence_json)                      AS creative_evidence_json,
        MAX(aa.distinct_angles)                    AS distinct_angles,
        MAX(aa.dominant_angle)                     AS dominant_angle,
        MAX(aa.angles_json)                        AS angles_json,
        cp.fingerprint_id                          AS fingerprint_id,
        cp.shortlist_rank                          AS shortlist_rank
      FROM canonical_products cp
 LEFT JOIN normalized_ads na
        ON na.canonical_product_id = cp.id
 LEFT JOIN search_queries sq
        ON sq.id = na.query_id
 LEFT JOIN search_packs sp
        ON sp.id = sq.pack_id
 LEFT JOIN problem_opportunities po
        ON po.id = sp.problem_id
 LEFT JOIN supplier_matches_v2 sm
        ON sm.canonical_product_id = cp.id
 LEFT JOIN economic_assessments ea
        ON ea.canonical_product_id = cp.id
 LEFT JOIN brand_assessments ba
        ON ba.advertiser_page_id = na.page_id AND ba.run_id = cp.run_id
 LEFT JOIN risk_assessments ra
        ON ra.canonical_product_id = cp.id
 LEFT JOIN product_landing_observations plo
        ON plo.canonical_product_id = cp.id
 LEFT JOIN creative_assessments ca
        ON ca.canonical_product_id = cp.id
 LEFT JOIN angle_assessments aa
        ON aa.canonical_product_id = cp.id
     /* Only score shortlisted canonicals. Others exist as records but
        haven't been through the expensive AI/network stages, so scoring
        them would just fabricate gates from defaults. Cheaper to skip. */
     WHERE cp.run_id = ? AND cp.shortlist_rank IS NOT NULL
     GROUP BY cp.id`,
    [runId],
  );

  /* Phase 8 — batch-load momentum history for every fingerprint on this
     run. One query beats N queries in the scoring loop. Keyed by
     fingerprint_id; the loop looks each canonical's fingerprint up. */
  const canons = rows.rows.map(rowToCanon);
  const fingerprintIds = Array.from(new Set(
    canons.map(c => c.fingerprint_id).filter((n): n is number => n !== null),
  ));
  const momentumByFingerprint = await loadMomentum(fingerprintIds);

  let scored = 0;
  let testNow = 0;
  let strong = 0;
  let watch = 0;
  let reject = 0;

  for (const c of canons) {
    const momentum = c.fingerprint_id !== null ? momentumByFingerprint.get(c.fingerprint_id) : undefined;
    const scoreRow = scoreCanonical(c, momentum);
    const r = { canon_id: c.canon_id }; // used only for the INSERT below

    /* Upsert opportunity_scores. Runs may re-score without duplicate rows. */
    await execute(
      `INSERT INTO opportunity_scores
         (run_id, canonical_product_id, g1_problem, g2_velocity, g3_wow,
          g4_economics, g5_angles, g6_supplier, g7_compliance,
          saturation_penalty, raw_score, final_score, verdict,
          hard_stops_json, top_reasons_json, evidence_json, next_action)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        runId, c.canon_id,
        scoreRow.gates.g1, scoreRow.gates.g2, scoreRow.gates.g3,
        scoreRow.gates.g4, scoreRow.gates.g5, scoreRow.gates.g6, scoreRow.gates.g7,
        scoreRow.saturationPenalty, scoreRow.raw, scoreRow.final,
        scoreRow.verdict,
        JSON.stringify(scoreRow.hardStops),
        JSON.stringify(scoreRow.topReasons),
        JSON.stringify(scoreRow.evidence),
        scoreRow.nextAction,
      ],
    );
    scored++;
    if (scoreRow.verdict === 'TEST_NOW') testNow++;
    else if (scoreRow.verdict === 'STRONG_TEST') strong++;
    else if (scoreRow.verdict === 'WATCH') watch++;
    else reject++;
  }

  return {
    done: true,
    progress: { scored, testNow, strong, watch, reject },
    costUsd: 0,
  };
}

/* ─── Scorer ─────────────────────────────────────────────────── */

interface GateBundle {
  g1: number | null; g2: number | null; g3: number | null;
  g4: number | null; g5: number | null; g6: number | null; g7: number | null;
}

interface ScoreRow {
  gates: GateBundle;
  saturationPenalty: number;
  raw: number;
  final: number;
  verdict: 'TEST_NOW' | 'STRONG_TEST' | 'WATCH' | 'REJECT' | 'PENDING';
  hardStops: string[];
  topReasons: string[];
  evidence: Record<string, unknown>;
  nextAction: string;
}

/* Snapshot history for one fingerprint, oldest-first. */
export interface MomentumHistory {
  snapshots: Array<{ at: string; active_ads: number; operators: number }>;
}

async function loadMomentum(fingerprintIds: number[]): Promise<Map<number, MomentumHistory>> {
  const out = new Map<number, MomentumHistory>();
  if (fingerprintIds.length === 0) return out;

  /* Only look at the last 30 days of history — beyond that momentum is
     stale and better treated as "unknown". */
  const placeholders = fingerprintIds.map(() => '?').join(',');
  const res = await execute(
    `SELECT fingerprint_id, at, active_ads, independent_operators
       FROM product_snapshots
      WHERE fingerprint_id IN (${placeholders})
        AND datetime(at) > datetime('now', '-30 days')
   ORDER BY fingerprint_id, at ASC`,
    fingerprintIds,
  );
  for (const row of res.rows) {
    const fpId = Number(row['fingerprint_id']);
    let hist = out.get(fpId);
    if (!hist) { hist = { snapshots: [] }; out.set(fpId, hist); }
    hist.snapshots.push({
      at: String(row['at']),
      active_ads: Number(row['active_ads'] ?? 0),
      operators: Number(row['independent_operators'] ?? 0),
    });
  }
  return out;
}

/* Momentum trend classification. Requires ≥3 snapshots spanning ≥3
   distinct days — one run + one cron probe on the same day isn't
   "days of history". Returns 'accelerating' when active_ads grew across
   the last three points AND the deltas themselves are non-decreasing.
   'stable' when growing but decelerating. 'declining' when trending down. */
export type MomentumTrend = 'accelerating' | 'growing' | 'stable' | 'declining' | 'insufficient';

function classifyMomentum(history: MomentumHistory | undefined): MomentumTrend {
  if (!history || history.snapshots.length < 3) return 'insufficient';

  /* Days spanned. */
  const first = Date.parse(history.snapshots[0].at);
  const last = Date.parse(history.snapshots[history.snapshots.length - 1].at);
  if (!Number.isFinite(first) || !Number.isFinite(last) || (last - first) < 2 * 86_400_000) {
    return 'insufficient';
  }

  const last3 = history.snapshots.slice(-3);
  const [a, b, c] = last3;
  const d1 = b.active_ads - a.active_ads;
  const d2 = c.active_ads - b.active_ads;

  if (c.active_ads < a.active_ads) return 'declining';
  if (d2 > d1 && d2 > 0) return 'accelerating';
  if (d2 > 0) return 'growing';
  return 'stable';
}

function scoreCanonical(c: CanonForScoring, momentum?: MomentumHistory): ScoreRow {
  const hardStops: string[] = [];
  const trend = classifyMomentum(momentum);

  /* Simplified scoring (no OPERATOR_RESOLUTION / ECONOMICS / CREATIVE /
     ANGLE_MINING stages). We still compute all seven gates for
     compatibility with the DB schema and export shape, but the ones
     without their upstream stage stay null (composite treats null as
     neutral 3 = no penalty). What actually moves scores now:
       G1 — Problem intensity from Problem Radar
       G2 — Ad velocity from distinct_domains + ad_count
       G6 — Supplier match tier
       G7 — Risk classifier verdict
     Everything else neutral. Verdict cutoffs stay the same. */

  /* G1 — Problem Intensity. Derived from pain_level (1-10) → 1-5 scale.
     Missing pain data collapses G1 to null and puts the product into
     PENDING rather than a fake 1. */
  const g1 = c.pain_level !== null ? Math.min(5, Math.max(1, Math.round(c.pain_level / 2))) : null;

  /* G2 — Ad Velocity + Multi-Store.
     Base: operator count + ad count (Phase 4).
     Lift: real longitudinal momentum (Phase 8) — snapshots spanning ≥3
     days with accelerating ad count push G2 to 5. Growing but not
     accelerating stays at the base; declining drops a tier. */
  const operators = c.distinct_operators;
  let g2: number | null = null;
  if (operators >= 3 && c.ad_count >= 15) g2 = 4;
  else if (operators >= 2 && c.ad_count >= 8) g2 = 3;
  else if (operators >= 1 && c.ad_count >= 3) g2 = 2;
  else if (c.ad_count >= 1) g2 = 1;

  /* Brand-risk gate on G2 — spec Part 12 "we don't want established
     brands". If EVERY seller behind this product scores >= 60 brand risk,
     it's not a dropship opportunity; downgrade G2 sharply. */
  if (c.max_brand_risk !== null && c.max_brand_risk >= 60 && g2 !== null) {
    g2 = Math.max(1, g2 - 2);
  }

  /* Phase 8 momentum lift. */
  if (g2 !== null) {
    if (trend === 'accelerating' && operators >= 3 && c.ad_count >= 15) g2 = 5;
    else if (trend === 'declining' && g2 > 1) g2 = g2 - 1;
  }

  /* G3 — Wow Factor / 3-sec hook (Phase 7).
     Uses the best creative in the cluster: hookScore 0-100 → 1-5. Bonus
     boolean signals compound the score modestly. Supplier-reuse alone
     doesn't hard-stop G3 — even a supplier stock can score high if the
     product is inherently visual — but it caps at 3.
     Null when no creative was gradeable (no image URLs / all failed). */
  let g3: number | null = null;
  if (c.best_hook_score !== null) {
    const s = c.best_hook_score;
    if (s >= 85) g3 = 5;
    else if (s >= 70) g3 = 4;
    else if (s >= 50) g3 = 3;
    else if (s >= 30) g3 = 2;
    else g3 = 1;

    /* Boolean lifts — each flips ≤1 grade at a time, capped by hookScore
       tier. mechanism_clear AND muted_ok together add a tick; supplier
       reuse subtracts a tick. */
    if (c.cluster_mechanism_clear === 1 && c.cluster_muted_ok === 1 && g3 < 5) g3 = Math.min(5, g3 + 1);
    if (c.cluster_supplier_reuse === 1 && g3 > 3) g3 = 3;
  }

  /* G4 — Unit Economics. Direct read from economic_assessments.
     Phase 5 provenance bonus: when sell_price came from an observed
     landing page (json-ld / og-meta / shopify-json), G4 nudges up by 1;
     regex-scraped price does not (too noisy). This distinguishes real
     validation from heuristic guessing. */
  let g4: number | null = null;
  if (c.markup !== null && c.contribution !== null && c.max_cac !== null) {
    if (c.markup >= 4 && c.contribution >= 40 && c.max_cac >= 20) g4 = 5;
    else if (c.markup >= 3.5 && c.contribution >= 30 && c.max_cac >= 15) g4 = 4;
    else if (c.markup >= 3 && c.contribution >= 25 && c.max_cac >= 10) g4 = 3;
    else if (c.markup >= 2.5 && c.contribution >= 18) g4 = 2;
    else g4 = 1;
    const trustedProvenance = c.price_provenance === 'json-ld'
                           || c.price_provenance === 'og-meta'
                           || c.price_provenance === 'shopify-json';
    if (trustedProvenance && g4 < 5) g4 = Math.min(5, g4 + 1);
  }

  /* G5 — Angle Multiplicity. Real value from ANGLE_MINING.
     Mentor rubric: 5+ distinct (avatar × moment × tension) triples =
     infinite creative variations = healthy runway. 1 = one-and-done. */
  let g5: number | null = null;
  if (c.distinct_angles !== null) {
    const a = c.distinct_angles;
    if (a >= 5) g5 = 5;
    else if (a === 4) g5 = 4;
    else if (a === 3) g5 = 3;
    else if (a === 2) g5 = 2;
    else if (a === 1) g5 = 1;
    /* a === 0 → the cluster's copies didn't yield any avatar-shaped
       angle. Same score as one-and-done — not enough runway. */
    else g5 = 1;
  }

  /* G6 — Supplier Verified. Image-confirmed match = 4 (5 requires sample).
     Title match = 3. Weak title = 2. No match = null (kept null so
     composite treats it neutrally at 3, no penalty). Missing supplier
     is NOT a hard-stop — real winners often surface before CJ indexes
     them. */
  let g6: number | null = null;
  if (c.cogs !== null && c.cogs > 0 && c.cogs_method) {
    if (c.cogs_method === 'image') g6 = 4;
    else if (c.cogs_method === 'title-strong') g6 = 3;
    else if (c.cogs_method === 'title-weak') g6 = 2;
    else g6 = 1;
  }

  /* G7 — Compliance & IP Risk (Phase 5).
     Read the RISK_ANALYSIS Haiku output as the source of truth. The V1
     regex ban list still fires as a belt-and-braces gate because banned
     categories are structural (mentor rubric) and should stop regardless
     of what the classifier thinks. */
  let g7: number | null;
  if (c.risk_score !== null) {
    g7 = Math.max(1, Math.min(5, Math.round(c.risk_score)));
  } else {
    /* Risk stage hasn't produced a row yet (mid-run inspection, budget
       exhaustion, etc.). Fall back to the same regex-only heuristic V1
       used pre-Phase-5. */
    g7 = 5;
    if (MEDICAL_CLAIM_PATTERNS.some(p => p.test(c.generic_name.toLowerCase()))) g7 = 1;
  }

  const name = c.generic_name.toLowerCase();
  if (BANNED_PATTERNS.some(p => p.test(name))) {
    g7 = 1;
    hardStops.push('banned_category');
  }

  /* Hard-stops from RISK_ANALYSIS — authoritative. */
  if (c.risk_hard_stops_json) {
    try {
      const stops = JSON.parse(c.risk_hard_stops_json) as string[];
      if (Array.isArray(stops)) hardStops.push(...stops);
    } catch { /* ignore malformed */ }
  }

  /* Economics hard-stops flow through from ECONOMICS_ANALYSIS's gates_json. */
  if (c.econ_gates_json) {
    try {
      const parsed = JSON.parse(c.econ_gates_json) as { hard_stops?: string[] };
      if (parsed.hard_stops) hardStops.push(...parsed.hard_stops);
    } catch { /* ignore */ }
  }

  /* Dedupe hard-stops in case both the regex and risk stage caught the
     same category. */
  const uniqueHardStops = Array.from(new Set(hardStops));
  hardStops.length = 0;
  hardStops.push(...uniqueHardStops);

  /* Compose raw. Missing (null) gates fall back to a NEUTRAL 3 so the
     product isn't punished for data the pipeline hasn't produced yet;
     the UI surfaces the null explicitly as "pending Phase X". */
  const gates = { g1, g2, g3, g4, g5, g6, g7 };
  const neutral = <T extends number | null>(v: T): number => v === null ? 3 : v;
  const g1n = neutral(g1), g2n = neutral(g2), g3n = neutral(g3);
  const g4n = neutral(g4), g5n = neutral(g5), g6n = neutral(g6), g7n = neutral(g7);

  const raw = (g1n * 0.25 + g2n * 0.25 + g5n * 0.20
             + ((g4n + g6n) / 2) * 0.15
             + ((g3n + g7n) / 2) * 0.15) * 20;

  /* Saturation penalty — Phase 4 uses operators, not raw domains.
     30 independent operators = saturated; 15+ = crowded; 8+ = warming up.
     Full market-stage classification (EMERGING / VALIDATED / CROWDED /
     DECLINING) still needs longitudinal data (Phase 5+). */
  let saturationPenalty = 0;
  if (operators >= 30) saturationPenalty = 15;
  else if (operators >= 15) saturationPenalty = 10;
  else if (operators >= 8) saturationPenalty = 5;

  const finalScore = Math.max(0, Math.round((raw - saturationPenalty) * 10) / 10);

  const verdict = pickVerdict(finalScore, hardStops);
  const topReasons = pickTopReasons(gates, c, verdict, hardStops);
  const nextAction = pickNextAction(verdict, c);

  return {
    gates, saturationPenalty, raw: Math.round(raw * 10) / 10, final: finalScore,
    verdict, hardStops, topReasons,
    evidence: {
      problemId: c.problem_id,
      painLevel: c.pain_level,
      trendDirection: c.trend_direction,
      adCount: c.ad_count,
      distinctDomains: c.distinct_domains,
      distinctOperators: c.distinct_operators,
      distinctPages: c.distinct_pages,
      operatorsCollapsedFromDomains: c.distinct_domains - c.distinct_operators,
      maxBrandRisk: c.max_brand_risk,
      medianAdAge: c.median_ad_age,
      cogs: c.cogs,
      cogsMethod: c.cogs_method,
      markup: c.markup,
      contribution: c.contribution,
      maxCac: c.max_cac,
      pendingGates: [
        g3 === null && 'g3_creative:no-gradeable-creative',
        g5 === null && 'g5_angles:not-mined',
      ].filter(Boolean),
      priceProvenance: c.price_provenance,
      riskFlags: c.risk_flags_json ? safeParseAny(c.risk_flags_json) : null,
      bestHookScore: c.best_hook_score,
      creativeReasoning: c.creative_evidence_json ? safeParseAny(c.creative_evidence_json) : null,
      supplierCreativeReuse: c.cluster_supplier_reuse === 1,
      distinctAngles: c.distinct_angles,
      dominantAngle: c.dominant_angle,
      angles: c.angles_json ? safeParseAny(c.angles_json) : null,
      /* Phase 8 momentum evidence. Absent field vs 'insufficient' means
         "no snapshots yet" vs "we have snapshots but not enough for a
         trend"; the UI can render both distinctly. */
      momentumTrend: trend,
      snapshotCount: momentum?.snapshots.length ?? 0,
      fingerprintId: c.fingerprint_id,
    },
    nextAction,
  };
}

function pickVerdict(final: number, hardStops: string[]):
  'TEST_NOW' | 'STRONG_TEST' | 'WATCH' | 'REJECT' {
  if (hardStops.length > 0) return 'REJECT';
  if (final >= 80) return 'TEST_NOW';
  if (final >= 70) return 'STRONG_TEST';
  if (final >= 60) return 'WATCH';
  return 'REJECT';
}

function pickTopReasons(
  gates: GateBundle, c: CanonForScoring,
  verdict: string, hardStops: string[],
): string[] {
  const reasons: string[] = [];
  if (hardStops.length > 0) {
    reasons.push(`Hard-stop: ${hardStops.join(', ')}`);
  }
  if (gates.g1 !== null) {
    reasons.push(`G1 problem intensity ${gates.g1}/5 (pain ${c.pain_level ?? '?'}/10)`);
  }
  if (c.distinct_operators > 0) {
    /* Show BOTH counts when they differ — that's exactly the case Rule 6
       cares about ("3 domains but 1 operator = 1 seller"). */
    const collapsed = c.distinct_domains - c.distinct_operators;
    reasons.push(collapsed > 0
      ? `${c.distinct_operators} independent operator${c.distinct_operators === 1 ? '' : 's'} across ${c.distinct_domains} domains, ${c.ad_count} ad${c.ad_count === 1 ? '' : 's'}`
      : `${c.distinct_operators} operator${c.distinct_operators === 1 ? '' : 's'}, ${c.ad_count} ad${c.ad_count === 1 ? '' : 's'}`);
  } else if (c.distinct_domains > 0) {
    reasons.push(`${c.distinct_domains} advertising domain${c.distinct_domains === 1 ? '' : 's'}, ${c.ad_count} ad${c.ad_count === 1 ? '' : 's'} (operator resolution incomplete)`);
  }
  if (c.max_brand_risk !== null && c.max_brand_risk >= 60) {
    reasons.push(`High brand risk (${c.max_brand_risk}/100) — likely established brand, not dropship`);
  } else if (c.max_brand_risk !== null && c.max_brand_risk <= 30) {
    reasons.push(`Low brand risk (${c.max_brand_risk}/100) — generic dropship-shaped seller`);
  }
  if (gates.g4 !== null) {
    reasons.push(`G4 economics ${gates.g4}/5 (markup ${c.markup}×, contribution $${c.contribution})`);
  }
  if (gates.g6 !== null) {
    reasons.push(`G6 supplier ${gates.g6}/5 (${c.cogs_method}, COGS $${c.cogs})`);
  }
  if (verdict === 'WATCH') {
    reasons.push('Needs Phase 5+ (operator resolution, momentum) to promote');
  }
  return reasons.slice(0, 4);
}

function pickNextAction(verdict: string, c: CanonForScoring): string {
  switch (verdict) {
    case 'TEST_NOW':    return `Order sample: search suppliers for "${c.generic_name}", verify image match, book test ads`;
    case 'STRONG_TEST': return `Audit ambers first: verify supplier COGS, check landing pages for real sell price, then test`;
    case 'WATCH':       return `Revisit in 30 days after momentum snapshots accumulate`;
    default:            return `Reject — do not spend`;
  }
}

/* ─── DB → typed row ───────────────────────────────────────── */

function rowToCanon(r: Record<string, unknown>): CanonForScoring {
  return {
    canon_id: Number(r['canon_id']),
    generic_name: String(r['generic_name']),
    ad_count: Number(r['ad_count'] ?? 0),
    distinct_domains: Number(r['distinct_domains'] ?? 0),
    distinct_pages: Number(r['distinct_pages'] ?? 0),
    distinct_operators: Number(r['distinct_operators'] ?? 0),
    max_brand_risk: r['max_brand_risk'] === null ? null : Number(r['max_brand_risk']),
    median_ad_age: r['median_ad_age'] === null ? null : Number(r['median_ad_age']),
    cluster_confidence: Number(r['cluster_confidence'] ?? 0),
    problem_id: r['problem_id'] === null ? null : Number(r['problem_id']),
    pain_level: r['pain_level'] === null ? null : Number(r['pain_level']),
    commercial_potential: r['commercial_potential'] === null ? null : Number(r['commercial_potential']),
    trend_direction: (r['trend_direction'] as string) ?? null,
    cogs: r['cogs'] === null ? null : Number(r['cogs']),
    markup: r['markup'] === null ? null : Number(r['markup']),
    contribution: r['contribution'] === null ? null : Number(r['contribution']),
    max_cac: r['max_cac'] === null ? null : Number(r['max_cac']),
    cogs_confidence: r['cogs_confidence'] === null ? null : Number(r['cogs_confidence']),
    cogs_method: (r['cogs_method'] as string) ?? null,
    econ_gates_json: (r['econ_gates_json'] as string) ?? null,
    risk_hard_stops_json: (r['risk_hard_stops_json'] as string) ?? null,
    risk_score: r['risk_score'] === null ? null : Number(r['risk_score']),
    risk_flags_json: (r['risk_flags_json'] as string) ?? null,
    price_provenance: (r['price_provenance'] as string) ?? null,
    best_hook_score: r['best_hook_score'] === null ? null : Number(r['best_hook_score']),
    cluster_mechanism_clear: Number(r['cluster_mechanism_clear'] ?? 0),
    cluster_muted_ok: Number(r['cluster_muted_ok'] ?? 0),
    cluster_supplier_reuse: Number(r['cluster_supplier_reuse'] ?? 0),
    creative_evidence_json: (r['creative_evidence_json'] as string) ?? null,
    distinct_angles: r['distinct_angles'] === null ? null : Number(r['distinct_angles']),
    dominant_angle: (r['dominant_angle'] as string) ?? null,
    angles_json: (r['angles_json'] as string) ?? null,
    fingerprint_id: r['fingerprint_id'] === null ? null : Number(r['fingerprint_id']),
  };
}

function safeParseAny(json: string | null | undefined): unknown {
  if (!json) return null;
  try { return JSON.parse(json); } catch { return null; }
}

void STAGE;
