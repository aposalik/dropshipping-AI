import type { InArgs, ResultSet } from '@libsql/client';
import { execute } from './db.ts';
import type { DatePreset } from './meta-ads.ts';
import type { DiagnosisScopeLevel, FunnelDiagnosisResult } from './funnel-diagnosis.ts';

type ExecuteFn = (sql: string, args?: InArgs) => Promise<ResultSet>;

const SCHEMA_STATEMENTS = [
  `CREATE TABLE IF NOT EXISTS meta_funnel_diagnosis_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL,
    scope_level TEXT NOT NULL,
    scope_id TEXT NOT NULL,
    scope_name TEXT NOT NULL,
    date_preset TEXT NOT NULL,
    snapshot_date TEXT NOT NULL,
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    diagnosis TEXT NOT NULL,
    severity TEXT NOT NULL,
    confidence TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    evaluated_at TEXT NOT NULL,
    source_collected_at TEXT NOT NULL,
    UNIQUE(account_id, scope_level, scope_id, date_preset, snapshot_date)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_funnel_diagnosis_current
    ON meta_funnel_diagnosis_snapshots(account_id, date_preset, scope_level, evaluated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_funnel_diagnosis_history
    ON meta_funnel_diagnosis_snapshots(account_id, scope_level, scope_id, date_preset, snapshot_date DESC)`,
] as const;

let schemaPromise: Promise<void> | null = null;

export async function bootstrapFunnelDiagnosisSchema(run: ExecuteFn = execute): Promise<void> {
  for (const sql of SCHEMA_STATEMENTS) await run(sql);
}

async function ensureSchema(): Promise<void> {
  if (!schemaPromise) {
    schemaPromise = bootstrapFunnelDiagnosisSchema().catch(error => {
      schemaPromise = null;
      throw error;
    });
  }
  await schemaPromise;
}

function parseSnapshot(row: Record<string, unknown>): FunnelDiagnosisResult | null {
  try {
    return JSON.parse(String(row.snapshot_json)) as FunnelDiagnosisResult;
  } catch {
    return null;
  }
}

export async function saveFunnelDiagnoses(
  accountId: string,
  datePreset: DatePreset,
  diagnoses: FunnelDiagnosisResult[],
  run: ExecuteFn = execute,
): Promise<void> {
  if (run === execute) await ensureSchema(); else await bootstrapFunnelDiagnosisSchema(run);
  for (const diagnosis of diagnoses) {
    await run(
      `INSERT INTO meta_funnel_diagnosis_snapshots (
        account_id, scope_level, scope_id, scope_name, date_preset, snapshot_date,
        period_start, period_end, diagnosis, severity, confidence, snapshot_json,
        evaluated_at, source_collected_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
      ON CONFLICT(account_id, scope_level, scope_id, date_preset, snapshot_date) DO UPDATE SET
        scope_name=excluded.scope_name, period_start=excluded.period_start, period_end=excluded.period_end,
        diagnosis=excluded.diagnosis, severity=excluded.severity, confidence=excluded.confidence,
        snapshot_json=excluded.snapshot_json, evaluated_at=excluded.evaluated_at,
        source_collected_at=excluded.source_collected_at`,
      [
        accountId,
        diagnosis.scope.level,
        diagnosis.scope.id,
        diagnosis.scope.name,
        datePreset,
        diagnosis.evaluatedAt.slice(0, 10),
        diagnosis.period.start,
        diagnosis.period.end,
        diagnosis.primaryDiagnosis,
        diagnosis.severity,
        diagnosis.confidence,
        JSON.stringify(diagnosis),
        diagnosis.evaluatedAt,
        diagnosis.period.sourceCollectedAt,
      ],
    );
  }
}

export async function loadCurrentFunnelDiagnoses(
  accountId: string,
  datePreset: DatePreset,
  run: ExecuteFn = execute,
): Promise<{ account: FunnelDiagnosisResult | null; campaigns: FunnelDiagnosisResult[] }> {
  if (run === execute) await ensureSchema(); else await bootstrapFunnelDiagnosisSchema(run);
  const result = await run(
    `SELECT scope_level, scope_id, snapshot_json
       FROM meta_funnel_diagnosis_snapshots
      WHERE account_id = ? AND date_preset = ?
      ORDER BY evaluated_at DESC`,
    [accountId, datePreset],
  );
  const seen = new Set<string>();
  const snapshots: FunnelDiagnosisResult[] = [];
  for (const rawRow of result.rows) {
    const row = rawRow as Record<string, unknown>;
    const key = `${String(row.scope_level)}:${String(row.scope_id)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    const parsed = parseSnapshot(row);
    if (parsed) snapshots.push(parsed);
  }
  return {
    account: snapshots.find(item => item.scope.level === 'account') ?? null,
    campaigns: snapshots.filter(item => item.scope.level === 'campaign'),
  };
}

export async function loadFunnelDiagnosisHistory(
  accountId: string,
  datePreset: DatePreset,
  options: { level?: DiagnosisScopeLevel; id?: string; limit?: number } = {},
  run: ExecuteFn = execute,
): Promise<FunnelDiagnosisResult[]> {
  if (run === execute) await ensureSchema(); else await bootstrapFunnelDiagnosisSchema(run);
  const clauses = ['account_id = ?', 'date_preset = ?'];
  const args: Array<string | number> = [accountId, datePreset];
  if (options.level) { clauses.push('scope_level = ?'); args.push(options.level); }
  if (options.id) { clauses.push('scope_id = ?'); args.push(options.id); }
  args.push(Math.min(180, Math.max(1, options.limit ?? 30)));
  const result = await run(
    `SELECT snapshot_json FROM meta_funnel_diagnosis_snapshots
      WHERE ${clauses.join(' AND ')} ORDER BY evaluated_at DESC LIMIT ?`,
    args,
  );
  return result.rows
    .map(row => parseSnapshot(row as Record<string, unknown>))
    .filter((snapshot): snapshot is FunnelDiagnosisResult => snapshot !== null);
}
