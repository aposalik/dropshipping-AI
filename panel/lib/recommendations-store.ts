import type { InArgs, ResultSet } from '@libsql/client';
import { execute } from './db.ts';
import type { DatePreset } from './meta-ads.ts';
import type {
  CampaignRecommendation, PriorCampaignEvidence, RecommendationEvaluation,
} from './recommendations.ts';

type ExecuteFn = (sql: string, args?: InArgs) => Promise<ResultSet>;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta_recommendation_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL,
    scope_level TEXT NOT NULL,
    scope_id TEXT NOT NULL,
    scope_name TEXT NOT NULL,
    date_preset TEXT NOT NULL,
    snapshot_date TEXT NOT NULL,
    state TEXT NOT NULL,
    priority TEXT NOT NULL,
    contribution_profit REAL,
    purchases INTEGER NOT NULL DEFAULT 0,
    snapshot_json TEXT NOT NULL,
    evaluated_at TEXT NOT NULL,
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    UNIQUE(account_id, scope_level, scope_id, date_preset, snapshot_date)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_recommendations_current
    ON meta_recommendation_snapshots(account_id, date_preset, scope_level, evaluated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_recommendations_history
    ON meta_recommendation_snapshots(account_id, scope_level, scope_id, date_preset, snapshot_date DESC)`,
] as const;

let schemaPromise: Promise<void> | null = null;
export async function bootstrapRecommendationSchema(run: ExecuteFn = execute): Promise<void> {
  for (const sql of SCHEMA) await run(sql);
}
async function ready(run: ExecuteFn): Promise<void> {
  if (run !== execute) return bootstrapRecommendationSchema(run);
  if (!schemaPromise) schemaPromise = bootstrapRecommendationSchema().catch(error => { schemaPromise = null; throw error; });
  await schemaPromise;
}
function parse<T>(value: unknown): T | null {
  try { return JSON.parse(String(value)) as T; } catch { return null; }
}

export async function saveRecommendationEvaluation(
  evaluation: RecommendationEvaluation,
  contributionProfitByCampaign: Record<string, number | null> = {},
  run: ExecuteFn = execute,
): Promise<void> {
  await ready(run);
  const rows = [
    {
      level: 'account', id: evaluation.accountId, name: 'Meta ad account', state: evaluation.account.state,
      priority: evaluation.dailyActions[0]?.priority ?? 'LOW', purchases: 0, contributionProfit: null,
      json: evaluation,
    },
    ...evaluation.campaigns.map(campaign => ({
      level: 'campaign', id: campaign.campaignId, name: campaign.campaignName, state: campaign.state,
      priority: campaign.priority, purchases: campaign.sampleSufficiency.purchases,
      contributionProfit: contributionProfitByCampaign[campaign.campaignId] ?? null, json: campaign,
    })),
  ];
  for (const row of rows) {
    await run(
      `INSERT INTO meta_recommendation_snapshots (
        account_id, scope_level, scope_id, scope_name, date_preset, snapshot_date, state,
        priority, contribution_profit, purchases, snapshot_json, evaluated_at, period_start, period_end
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, scope_level, scope_id, date_preset, snapshot_date) DO UPDATE SET
        scope_name=excluded.scope_name, state=excluded.state, priority=excluded.priority,
        contribution_profit=excluded.contribution_profit, purchases=excluded.purchases,
        snapshot_json=excluded.snapshot_json, evaluated_at=excluded.evaluated_at,
        period_start=excluded.period_start, period_end=excluded.period_end`,
      [evaluation.accountId, row.level, row.id, row.name, evaluation.datePreset, evaluation.evaluatedAt.slice(0, 10),
        row.state, row.priority, row.contributionProfit, row.purchases, JSON.stringify(row.json), evaluation.evaluatedAt,
        evaluation.account.period.start, evaluation.account.period.end],
    );
  }
}

export async function loadCurrentRecommendations(
  accountId: string, datePreset: DatePreset, run: ExecuteFn = execute,
): Promise<{ account: RecommendationEvaluation | null; campaigns: CampaignRecommendation[] }> {
  await ready(run);
  const result = await run(
    `SELECT scope_level, scope_id, snapshot_json FROM meta_recommendation_snapshots
      WHERE account_id = ? AND date_preset = ? ORDER BY evaluated_at DESC`,
    [accountId, datePreset],
  );
  const seen = new Set<string>();
  let account: RecommendationEvaluation | null = null;
  const campaigns: CampaignRecommendation[] = [];
  for (const raw of result.rows) {
    const row = raw as Record<string, unknown>;
    const key = `${row.scope_level}:${row.scope_id}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (row.scope_level === 'account') account = parse<RecommendationEvaluation>(row.snapshot_json);
    else {
      const item = parse<CampaignRecommendation>(row.snapshot_json);
      if (item) campaigns.push(item);
    }
  }
  return { account, campaigns };
}

export async function loadRecommendationHistory(
  accountId: string,
  datePreset: DatePreset,
  options: { campaignId?: string; limit?: number } = {},
  run: ExecuteFn = execute,
): Promise<Array<RecommendationEvaluation | CampaignRecommendation>> {
  await ready(run);
  const level = options.campaignId ? 'campaign' : 'account';
  const clauses = ['account_id = ?', 'date_preset = ?', 'scope_level = ?'];
  const args: Array<string | number> = [accountId, datePreset, level];
  if (options.campaignId) { clauses.push('scope_id = ?'); args.push(options.campaignId); }
  args.push(Math.min(180, Math.max(1, options.limit ?? 30)));
  const result = await run(`SELECT snapshot_json FROM meta_recommendation_snapshots WHERE ${clauses.join(' AND ')} ORDER BY evaluated_at DESC LIMIT ?`, args);
  return result.rows.flatMap(row => {
    const value = parse<RecommendationEvaluation | CampaignRecommendation>((row as Record<string, unknown>).snapshot_json);
    return value ? [value] : [];
  });
}

export async function loadPriorCampaignEvidence(
  accountId: string, datePreset: DatePreset, campaignIds: string[], beforeDate: string, run: ExecuteFn = execute,
): Promise<Record<string, PriorCampaignEvidence[]>> {
  await ready(run);
  if (campaignIds.length === 0) return {};
  const placeholders = campaignIds.map(() => '?').join(',');
  const result = await run(
    `SELECT scope_id, snapshot_date, state, contribution_profit, purchases
       FROM meta_recommendation_snapshots
      WHERE account_id = ? AND date_preset = ? AND scope_level = 'campaign'
        AND snapshot_date < ? AND scope_id IN (${placeholders})
      ORDER BY snapshot_date DESC`,
    [accountId, datePreset, beforeDate, ...campaignIds],
  );
  const output: Record<string, PriorCampaignEvidence[]> = {};
  for (const raw of result.rows) {
    const row = raw as Record<string, unknown>;
    const id = String(row.scope_id);
    output[id] = [...(output[id] ?? []), {
      snapshotDate: String(row.snapshot_date),
      state: String(row.state) as PriorCampaignEvidence['state'],
      contributionProfit: row.contribution_profit == null ? null : Number(row.contribution_profit),
      purchases: Number(row.purchases) || 0,
    }];
  }
  return output;
}
