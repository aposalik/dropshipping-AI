/* Budget manager for research runs.

   Design principles (spec Part 37 + Part 16):

   - reserve() → run → record() → releaseReserve()
     Every paid action is charged twice: once tentatively (so a parallel action
     can't overcommit the same dollar) and once for real. The tentative reserve
     is released when the actual cost is known.

   - The budget is a HARD CEILING at the run level. Once spent+reserved >= budget,
     canSpend() returns false and stages downgrade gracefully — they do NOT throw.
     A run that ran out of money at the supplier stage should still return
     whatever ranking it had built with G6 (supplier) marked "unfunded" instead
     of a 500.

   - Every reservation must be released. Stages call releaseReserve() with the
     reservation id even on failure — otherwise a partial stage leaks reserved
     dollars that never come back into the budget.

   - Provider is any of: apify | anthropic | openai | reddit | trends | cj |
     tiktok. Extended as new stages land.
*/

import { execute, executeBatch } from '@/lib/db';
import { ensureResearchSchema, getRun } from '@/lib/research-runs-store';

export type Provider = 'apify' | 'anthropic' | 'openai' | 'reddit' | 'trends' | 'cj' | 'tiktok' | 'other';

/* Budget slicing per stage category. The pipeline used to let Problem
   Research + Search Pack drain 100% of a $1 budget with GPT-4o calls,
   leaving $0 for Apify probes (the whole point of the pipeline). Category
   caps guarantee each half of the pipeline has room.

   Fractions must sum to <= 1.0. The 5% buffer catches surprise costs
   (retries, oversized responses) without hard-erroring the run. */
export const BUDGET_ALLOCATION = {
  llm: 0.40,      // problem-radar, search-pack, risk-analysis, angle-mining, creative
  scrape: 0.55,   // meta-probes (apify)
  buffer: 0.05,   // slack
} as const;

export type BudgetCategory = keyof typeof BUDGET_ALLOCATION;

/* Which providers count against each category. Everything not listed is
   treated as "other" and charged against the global budget only. */
const PROVIDERS_BY_CATEGORY: Record<BudgetCategory, Provider[]> = {
  llm:    ['openai', 'anthropic'],
  scrape: ['apify', 'tiktok'],
  buffer: [],   // no direct spend routes to buffer; it's just leftover
};

export interface CostRecord {
  runId: number;
  stage: string;
  provider: Provider;
  action: string;
  units: number;
  unitCost: number;
}

/* Per-provider unit costs. Sourced from the actual code (apify.ts USD_PER_AD)
   or the vendor's published price. Kept centralised so a price change lands in
   one place instead of drifting across estimate() calls. */
export const UNIT_COSTS = {
  apify: {
    /* $0.00075 per scraped ad — matches lib/ad-sources/apify.ts */
    ad: 0.00075,
  },
  anthropic: {
    /* Kept for the momentum-cron path in case Anthropic gets re-enabled;
       the V2 pipeline stages no longer use these — see openai below. */
    sonnet5InputPerToken: 3.0 / 1_000_000,
    sonnet5OutputPerToken: 15.0 / 1_000_000,
    haiku45InputPerToken: 0.80 / 1_000_000,
    haiku45OutputPerToken: 4.0 / 1_000_000,
  },
  openai: {
    /* GPT-4o replaces Sonnet 5 across the pipeline (text stages + vision). */
    gpt4oInputPerToken: 2.50 / 1_000_000,
    gpt4oOutputPerToken: 10.0 / 1_000_000,
    /* GPT-4o-mini replaces Haiku 4.5 for classification loops. */
    gpt4oMiniInputPerToken: 0.15 / 1_000_000,
    gpt4oMiniOutputPerToken: 0.60 / 1_000_000,
  },
  reddit: {
    /* Reddit's JSON endpoints are free — logged as 0 for accounting parity. */
    call: 0,
  },
  trends: {
    /* Google Trends via lib/trends.ts — also free / rate-limited. */
    call: 0,
  },
  cj: {
    /* CJdropshipping API is free at the volumes Sellora uses. */
    call: 0,
  },
} as const;

/* ─── Reservation ledger (in-memory) ─────────────────────────────
   Reservations are transient — they exist only for the seconds between
   an estimate and the actual scrape. Persisting them would be overkill
   (a crashed process's reservations are worthless anyway) but they need
   a stable id so releaseReserve() finds the right one. */

interface Reservation {
  id: string;
  runId: number;
  amount: number;
  createdAt: number;
}

const _reservations = new Map<string, Reservation>();
let _resSeq = 0;

function newReservationId(): string {
  return `res_${Date.now()}_${++_resSeq}`;
}

/* ─── Public API ───────────────────────────────────────────────── */

export async function getBudgetState(runId: number): Promise<{
  budget: number; spent: number; reserved: number; remaining: number;
}> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);
  const reserved = Array.from(_reservations.values())
    .filter(r => r.runId === runId)
    .reduce((a, r) => a + r.amount, 0);
  return {
    budget: run.budget_usd,
    spent: run.spent_usd,
    reserved,
    remaining: Math.max(0, run.budget_usd - run.spent_usd - reserved),
  };
}

/* Cheap synchronous predicate — call before deciding whether to expand a
   query, kick off a supplier lookup, etc. Returns true if the estimated
   cost fits in what's left. Never throws. */
export async function canSpend(runId: number, estimateUsd: number): Promise<boolean> {
  if (estimateUsd <= 0) return true;
  const state = await getBudgetState(runId);
  return state.remaining >= estimateUsd;
}

/* Category-aware spend check. Prefer this over canSpend from any stage
   that reads from a provider inside PROVIDERS_BY_CATEGORY. Prevents one
   category (LLM) from consuming budget earmarked for another (Apify). */
export async function canSpendInCategory(
  runId: number, category: BudgetCategory, estimateUsd: number,
): Promise<boolean> {
  if (estimateUsd <= 0) return true;
  const state = await getCategoryBudgetState(runId, category);
  return state.remaining >= estimateUsd;
}

/* Reserve within a category slice AND against the global budget.
   Returns a reservation id or null. The reservation registers against
   the global budget too — that's what prevents summed-across-categories
   overspend, e.g. if LLM has $0.30 free but the global budget only has
   $0.10 left, we still refuse. */
export async function reserveInCategory(
  runId: number, category: BudgetCategory, estimateUsd: number,
): Promise<string | null> {
  const [globalOk, categoryOk] = await Promise.all([
    canSpend(runId, estimateUsd),
    canSpendInCategory(runId, category, estimateUsd),
  ]);
  if (!globalOk || !categoryOk) return null;
  return reserve(runId, estimateUsd);
}

/* Per-category budget state — cap, spent so far in this category, and
   remaining within the slice. Global reservations DON'T count toward the
   category "spent" because reservations are transient and category
   budgets track actual (recorded) spend to keep the ledger stable across
   parallel calls. */
export async function getCategoryBudgetState(
  runId: number, category: BudgetCategory,
): Promise<{ cap: number; spent: number; remaining: number }> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);
  const cap = run.budget_usd * BUDGET_ALLOCATION[category];

  const providers = PROVIDERS_BY_CATEGORY[category];
  if (providers.length === 0) {
    return { cap, spent: 0, remaining: cap };
  }
  const placeholders = providers.map(() => '?').join(',');
  const res = await execute(
    `SELECT COALESCE(SUM(cost_usd), 0) AS spent
       FROM research_costs
      WHERE run_id = ? AND provider IN (${placeholders})`,
    [runId, ...providers],
  );
  const spent = Number(res.rows[0]?.['spent'] ?? 0);
  return { cap, spent, remaining: Math.max(0, cap - spent) };
}

/* Attempt to reserve estimateUsd. Returns a reservation id on success,
   null when the budget can't cover it. Never throws — the caller MUST
   handle the null and skip / downgrade. */
export async function reserve(runId: number, estimateUsd: number): Promise<string | null> {
  if (estimateUsd <= 0) return newReservationId(); // trivial reservation, still returns an id
  const ok = await canSpend(runId, estimateUsd);
  if (!ok) return null;
  const res: Reservation = {
    id: newReservationId(),
    runId,
    amount: estimateUsd,
    createdAt: Date.now(),
  };
  _reservations.set(res.id, res);
  return res.id;
}

/* Release a reservation without spending. Idempotent — safe to call in a
   `finally` after the actual cost has already been recorded. */
export function releaseReserve(reservationId: string | null): void {
  if (!reservationId) return;
  _reservations.delete(reservationId);
}

/* Record an actual cost. Persists to research_costs and increments
   research_runs.spent_usd atomically. Releases the reservation if one
   was passed. Returns the new spent total. */
export async function record(
  cost: CostRecord, reservationId?: string | null,
): Promise<number> {
  await ensureResearchSchema();
  const totalCost = Math.max(0, cost.units * cost.unitCost);

  await executeBatch([
    {
      sql: `INSERT INTO research_costs (run_id, stage, provider, action, units, unit_cost, cost_usd)
            VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [cost.runId, cost.stage, cost.provider, cost.action, cost.units, cost.unitCost, totalCost],
    },
    {
      sql: `UPDATE research_runs
               SET spent_usd = spent_usd + ?,
                   updated_at = datetime('now')
             WHERE id = ?`,
      args: [totalCost, cost.runId],
    },
    {
      sql: `UPDATE research_run_stages
               SET cost_usd = cost_usd + ?
             WHERE run_id = ? AND stage = ?`,
      args: [totalCost, cost.runId, cost.stage],
    },
  ]);

  releaseReserve(reservationId ?? null);

  const state = await getBudgetState(cost.runId);
  return state.spent;
}

/* ─── Estimation helpers ─────────────────────────────────────────
   Called by stages BEFORE the paid action so the manager knows what to
   reserve. Deliberately loose estimates — the actual record() writes the
   truth. */

export function estimateApifyAds(adCount: number): number {
  return adCount * UNIT_COSTS.apify.ad;
}

export function estimateAnthropicSonnet(inputTokens: number, outputTokens: number): number {
  return inputTokens * UNIT_COSTS.anthropic.sonnet5InputPerToken
       + outputTokens * UNIT_COSTS.anthropic.sonnet5OutputPerToken;
}

export function estimateAnthropicHaiku(inputTokens: number, outputTokens: number): number {
  return inputTokens * UNIT_COSTS.anthropic.haiku45InputPerToken
       + outputTokens * UNIT_COSTS.anthropic.haiku45OutputPerToken;
}

export function estimateOpenAiGpt4o(inputTokens: number, outputTokens: number): number {
  return inputTokens * UNIT_COSTS.openai.gpt4oInputPerToken
       + outputTokens * UNIT_COSTS.openai.gpt4oOutputPerToken;
}

export function estimateOpenAiGpt4oMini(inputTokens: number, outputTokens: number): number {
  return inputTokens * UNIT_COSTS.openai.gpt4oMiniInputPerToken
       + outputTokens * UNIT_COSTS.openai.gpt4oMiniOutputPerToken;
}

/* Reserve-and-run helper — the recommended shape for every paid stage.
   Guarantees the reservation is released and never leaks even if fn throws.
   Returns null if the budget won't cover the estimate. Caller decides how to
   degrade. */
export async function withBudget<T>(
  runId: number, estimateUsd: number,
  fn: (reservationId: string) => Promise<{ result: T; actualCost: CostRecord }>,
): Promise<T | null> {
  const resId = await reserve(runId, estimateUsd);
  if (!resId) return null;
  try {
    const { result, actualCost } = await fn(resId);
    await record(actualCost, resId);
    return result;
  } catch (e) {
    releaseReserve(resId);
    throw e;
  }
}

/* Sum of all research_costs rows for a run, broken down by provider.
   The frontend's live budget widget reads this. */
export async function costsByProvider(runId: number): Promise<Record<Provider, number>> {
  await ensureResearchSchema();
  const res = await execute(
    `SELECT provider, COALESCE(SUM(cost_usd), 0) AS total
       FROM research_costs
      WHERE run_id = ?
      GROUP BY provider`,
    [runId],
  );
  const out: Record<Provider, number> = {
    apify: 0, anthropic: 0, openai: 0, reddit: 0, trends: 0, cj: 0, tiktok: 0, other: 0,
  };
  for (const row of res.rows) {
    const p = row['provider'] as Provider;
    if (p in out) out[p] = Number(row['total'] ?? 0);
  }
  return out;
}
