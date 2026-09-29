/* RISK_ANALYSIS stage — every canonical product gets a compliance /
   shippability / IP risk assessment.

   Two-step per product:

     1. LANDING OBSERVATION (delegated to observeLandings) — extracts
        title/description/price/signals from the representative landing
        page. Costs $0 (cache-served) most of the time.

     2. HAIKU CLASSIFIER — Claude Haiku 4.5 reads title + description +
        regex-detected signals and returns a structured risk report:
        which mentor-rubric hard-stops fire (medical claims / oversize /
        battery restriction / liquid / edible / counterfeit / electrical
        compliance), plus a G7 score 1-5.

   Cost is deliberately Haiku, not Sonnet — this is classification, not
   synthesis. Haiku is $0.80 / $4 per 1M vs Sonnet's $3 / $15. A run with
   20 products at ~800 in / 250 out tokens each is ~$0.017 total.

   Hard-stops here are AUTHORITATIVE. scoring.ts reads risk_assessments
   directly and folds them into the top-level hardStops array. */

import { execute } from '@/lib/db';
import {
  ensureResearchSchema, getRun, type RunState,
} from '@/lib/research-runs-store';
import {
  reserve, releaseReserve, record, estimateOpenAiGpt4oMini,
} from '@/lib/budget-manager';
import { chatJson, OPENAI_MODELS } from '@/lib/ai/openai-provider';
import { observeLandings } from './landing-observe';
import type { StageOutcome } from './dispatcher';

const STAGE: RunState = 'RISK_ANALYSIS';

/* Every hard-stop the classifier is allowed to raise. Keep in sync with
   scoring.ts hard-stop consumers. */
const KNOWN_HARD_STOPS = new Set([
  'medical_claim',
  'legal_regulated',
  'oversize_over_shoebox',
  'heavy_over_2kg',
  'battery_shipping_restricted',
  'liquid_shipping_restricted',
  'edible_consumable',
  'counterfeit_ip',
  'electrical_compliance',
  'age_restricted',
]);

interface ClassifierOut {
  category: string;
  g7Score: 1 | 2 | 3 | 4 | 5;
  hardStops: string[];
  flags: string[];
  reasoning: string;
}

export async function runRiskAnalysis(runId: number): Promise<StageOutcome> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);

  /* Step 1 — observe. Its progress rolls into ours. */
  const observation = await observeLandings(runId);
  /* If observation self-deferred (deadline), stop here and let the router
     re-invoke us. Classifier runs next tick. */
  if (!observation.done) {
    return {
      done: false,
      progress: { phase: 'observe', ...observation.progress },
      costUsd: observation.costUsd,
      note: observation.note,
    };
  }

  /* Step 2 — classify only shortlisted canonicals (matches observe pass). */
  const rows = await execute(
    `SELECT
        cp.id                          AS canon_id,
        cp.generic_name                AS generic_name,
        plo.title                      AS title,
        plo.description                AS description,
        plo.signals_json               AS signals_json,
        plo.weight_grams               AS weight_grams
      FROM canonical_products cp
 LEFT JOIN product_landing_observations plo
        ON plo.canonical_product_id = cp.id
 LEFT JOIN risk_assessments ra
        ON ra.canonical_product_id = cp.id
     WHERE cp.run_id = ?
       AND cp.shortlist_rank IS NOT NULL
       AND ra.canonical_product_id IS NULL
  ORDER BY cp.shortlist_rank ASC`,
    [runId],
  );

  if (rows.rows.length === 0) {
    return { done: true, progress: { phase: 'classify', assessed: 0 }, costUsd: 0, note: 'nothing new to classify' };
  }

  let assessed = 0;
  let hardStopped = 0;
  let totalCost = 0;

  for (const r of rows.rows) {
    const canonId = Number(r['canon_id']);
    const title = (r['title'] as string) ?? String(r['generic_name']);
    const description = (r['description'] as string) ?? '';
    const signals = safeParse<Record<string, boolean>>(r['signals_json'] as string, {});
    const weightGrams = r['weight_grams'] === null ? null : Number(r['weight_grams']);

    const estCost = estimateOpenAiGpt4oMini(700, 350);
    const resId = await reserve(runId, estCost);
    if (!resId) {
      /* Budget exhausted — write regex fallback so downstream still runs. */
      const fallback = fallbackFromSignals(r);
      await writeRisk(runId, canonId, fallback);
      assessed++;
      continue;
    }

    try {
      const { result, costUsd } = await classify({
        title, description, signals, weightGrams,
      });
      /* Guard against LLM inventing hard-stop names outside the allowed set. */
      const cleanHardStops = result.hardStops.filter(s => KNOWN_HARD_STOPS.has(s));
      const risk = { ...result, hardStops: cleanHardStops };
      await writeRisk(runId, canonId, risk);
      if (cleanHardStops.length > 0) hardStopped++;
      assessed++;
      totalCost += costUsd;

      await record({
        runId, stage: STAGE, provider: 'openai',
        action: `risk-classify:canon-${canonId}`,
        units: 1, unitCost: costUsd,
      }, resId);
    } catch (e) {
      releaseReserve(resId);
      console.warn(`[risk-analysis] classify failed for canon ${canonId}:`, (e as Error).message);
      /* Fallback rather than dropping the product from scoring. */
      const fallback = fallbackFromSignals(r);
      await writeRisk(runId, canonId, fallback);
      assessed++;
    }
  }

  return {
    done: true,
    progress: { phase: 'classify', assessed, hardStopped, observation: observation.progress },
    costUsd: totalCost + observation.costUsd,
  };
}

/* ─── GPT-4o-mini classifier ─────────────────────────────────── */

async function classify(
  args: {
    title: string; description: string;
    signals: Record<string, boolean>;
    weightGrams: number | null;
  },
): Promise<{ result: ClassifierOut; costUsd: number }> {
  const signalHints = Object.entries(args.signals)
    .filter(([, v]) => v === true)
    .map(([k]) => k).join(', ') || 'none detected';

  const weightLine = args.weightGrams
    ? `Observed weight: ${args.weightGrams.toFixed(0)}g`
    : 'Weight: unknown';

  const prompt = `Classify the compliance / shippability / IP risk of this dropshipping product.

Product title: ${args.title}
Landing description: ${(args.description ?? '').slice(0, 800)}
${weightLine}
Regex signals: ${signalHints}

Return JSON:
{
  "category": "short category (e.g. pet-harness, kitchen-gadget, skincare-tool, back-brace)",
  "g7Score": 1-5,
  "hardStops": [ ...only from allowed list... ],
  "flags": [ "brief risk flag" ],
  "reasoning": "1-2 sentence justification"
}

Allowed hardStops (use ONLY these strings):
  medical_claim              → the PRODUCT ITSELF is a drug, supplement, pill, or FDA-regulated device (NOT just an ad that mentions pain/relief)
  legal_regulated            → firearms / weapons / gambling / adult / age-restricted
  oversize_over_shoebox      → product cannot ship in a small parcel (~30×20×10cm)
  heavy_over_2kg             → weight > ~2kg
  battery_shipping_restricted → contains a Li-ion / Li-Po battery
  liquid_shipping_restricted  → liquids > 100ml (customs friction, hazmat)
  edible_consumable          → product IS food / drink / supplement / vitamin / gummy / powder / chew
  counterfeit_ip             → replica / dupe / trademarked brand copy
  electrical_compliance      → needs country-specific plug or CE/FCC/UL certification
  age_restricted             → 18+ / 21+ only

CRITICAL RULES (previous version was too aggressive):
- DO NOT fire medical_claim just because the ad copy mentions "pain relief", "arthritis", "recovery", "healing", or similar words. Those describe the PROBLEM, not the product.
- ONLY fire medical_claim if the PRODUCT TYPE is a pill / supplement / topical drug / FDA medical device / prescription-required item.
- A back brace, posture corrector, foot insole, wrist splint, knee wrap, TENS unit, massage gun, ice pack, or heating pad is NOT medical_claim — those are consumer wellness devices, legal to dropship.
- A capsule / gummy / tincture / tablet / drops / powder IS edible_consumable AND (if health-marketed) medical_claim.
- If uncertain between "wellness device" and "medical device", CHOOSE WELLNESS (no hard-stop) and put your uncertainty in "flags".
- G7 = 5 unless a hard-stop truly fires. G7 = 3 for uncertain-but-not-blocking. G7 = 1 only when a hard-stop is definitive.
- Do NOT invent hard-stop names outside the allowed list.`;

  const { data, usage } = await chatJson<ClassifierOut>({
    model: OPENAI_MODELS.HAIKU_EQUIV,
    system: 'You are a dropshipping compliance classifier. Output valid JSON with fields: category, g7Score, hardStops, flags, reasoning.',
    user: prompt,
    maxTokens: 500,
  });

  const result: ClassifierOut = {
    category: String(data.category ?? 'unknown').slice(0, 60),
    g7Score: clampG7(data.g7Score),
    hardStops: Array.isArray(data.hardStops) ? data.hardStops.filter(x => typeof x === 'string') : [],
    flags: Array.isArray(data.flags) ? data.flags.filter(x => typeof x === 'string').slice(0, 6) : [],
    reasoning: String(data.reasoning ?? '').slice(0, 400),
  };

  return { result, costUsd: usage.cost_usd };
}

/* ─── Fallback ──────────────────────────────────────────
   No-LLM path — regex-derived hard-stops only. Kept conservative:
   present-signal → hard-stop; absent-signal → clean. */

function fallbackFromSignals(row: Record<string, unknown>): ClassifierOut {
  const signals = safeParse<Record<string, boolean>>(row['signals_json'] as string, {});
  const weight = row['weight_grams'] === null ? null : Number(row['weight_grams']);
  const hardStops: string[] = [];
  if (signals.mentionsMedical)               hardStops.push('medical_claim');
  if (signals.mentionsBattery)               hardStops.push('battery_shipping_restricted');
  if (signals.mentionsLiquid)                hardStops.push('liquid_shipping_restricted');
  if (signals.mentionsEdibleConsumable)      hardStops.push('edible_consumable');
  if (signals.mentionsCounterfeitTrademark)  hardStops.push('counterfeit_ip');
  if (weight !== null && weight > 2000)      hardStops.push('heavy_over_2kg');

  return {
    category: 'unknown',
    g7Score: hardStops.length > 0 ? 1 : 3,
    hardStops,
    flags: hardStops.length > 0 ? ['fallback:regex'] : [],
    reasoning: 'Regex-only fallback (Claude Haiku unavailable)',
  };
}

/* ─── DB writer ──────────────────────────────────────── */

async function writeRisk(runId: number, canonId: number, r: ClassifierOut): Promise<void> {
  const flagsJson = JSON.stringify({
    category: r.category,
    g7Score: r.g7Score,
    flags: r.flags,
    reasoning: r.reasoning,
    runId,
  });
  await execute(
    `INSERT INTO risk_assessments
       (canonical_product_id, flags_json, hard_stops_json, score)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(canonical_product_id) DO UPDATE SET
       flags_json      = excluded.flags_json,
       hard_stops_json = excluded.hard_stops_json,
       score           = excluded.score,
       assessed_at     = datetime('now')`,
    [canonId, flagsJson, JSON.stringify(r.hardStops), r.g7Score],
  );
}

/* ─── Utils ─────────────────────────────────────────── */

function clampG7(v: unknown): 1 | 2 | 3 | 4 | 5 {
  const n = Number(v);
  if (!Number.isFinite(n)) return 3;
  const rounded = Math.round(n);
  if (rounded <= 1) return 1;
  if (rounded >= 5) return 5;
  return rounded as 1 | 2 | 3 | 4 | 5;
}

function safeParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try { return JSON.parse(json) as T; } catch { return fallback; }
}
