import type { InArgs, ResultSet } from '@libsql/client';
import { execute } from './db.ts';
import type { DatePreset } from './meta-ads.ts';
import type { CreativeLabelRecord, CreativeMatrixResult, CreativeTaxonomy } from './creative-matrix.ts';

type ExecuteFn = (sql: string, args?: InArgs) => Promise<ResultSet>;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta_creative_labels (
    account_id TEXT NOT NULL,
    ad_id TEXT NOT NULL,
    creative_id TEXT,
    original_ad_name TEXT NOT NULL,
    current_ad_name TEXT NOT NULL,
    angle TEXT NOT NULL,
    hook TEXT NOT NULL,
    concept TEXT NOT NULL,
    format TEXT NOT NULL,
    creator_type TEXT NOT NULL,
    cta TEXT NOT NULL,
    offer TEXT NOT NULL,
    notes TEXT,
    product_identity TEXT,
    test_group TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    PRIMARY KEY(account_id, ad_id)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_creative_labels_creative ON meta_creative_labels(account_id, creative_id)`,
  `CREATE INDEX IF NOT EXISTS idx_creative_labels_group ON meta_creative_labels(account_id, test_group, product_identity)`,
  `CREATE TABLE IF NOT EXISTS meta_creative_label_history (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL,
    ad_id TEXT NOT NULL,
    creative_id TEXT,
    label_json TEXT NOT NULL,
    changed_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_creative_label_history ON meta_creative_label_history(account_id, ad_id, changed_at DESC)`,
  `CREATE TABLE IF NOT EXISTS meta_creative_matrix_snapshots (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL,
    date_preset TEXT NOT NULL,
    snapshot_date TEXT NOT NULL,
    period_start TEXT NOT NULL,
    period_end TEXT NOT NULL,
    state TEXT NOT NULL,
    snapshot_json TEXT NOT NULL,
    evaluated_at TEXT NOT NULL,
    UNIQUE(account_id, date_preset, snapshot_date)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_creative_matrix_current ON meta_creative_matrix_snapshots(account_id, date_preset, evaluated_at DESC)`,
] as const;

let schemaPromise: Promise<void> | null = null;
export async function bootstrapCreativeMatrixSchema(run: ExecuteFn = execute): Promise<void> {
  for (const sql of SCHEMA) await run(sql);
}
async function ensureSchema(): Promise<void> {
  if (!schemaPromise) schemaPromise = bootstrapCreativeMatrixSchema().catch(error => { schemaPromise = null; throw error; });
  await schemaPromise;
}
async function ready(run: ExecuteFn): Promise<void> { if (run === execute) await ensureSchema(); else await bootstrapCreativeMatrixSchema(run); }

function rowToLabel(row: Record<string, unknown>): CreativeLabelRecord {
  return {
    accountId: String(row.account_id), adId: String(row.ad_id), creativeId: row.creative_id ? String(row.creative_id) : null,
    originalAdName: String(row.original_ad_name), currentAdName: String(row.current_ad_name),
    angle: String(row.angle), hook: String(row.hook), concept: String(row.concept), format: String(row.format),
    creatorType: String(row.creator_type), cta: String(row.cta), offer: String(row.offer),
    ...(row.notes ? { notes: String(row.notes) } : {}),
    ...(row.product_identity ? { productIdentity: String(row.product_identity) } : {}),
    ...(row.test_group ? { testGroup: String(row.test_group) } : {}),
    createdAt: String(row.created_at), updatedAt: String(row.updated_at),
  };
}

export async function saveCreativeLabel(input: {
  accountId: string; adId: string; creativeId: string | null; adName: string; taxonomy: CreativeTaxonomy; now?: string;
}, run: ExecuteFn = execute): Promise<CreativeLabelRecord> {
  await ready(run);
  const now = input.now ?? new Date().toISOString();
  await run(
    `INSERT INTO meta_creative_labels (
      account_id, ad_id, creative_id, original_ad_name, current_ad_name, angle, hook, concept,
      format, creator_type, cta, offer, notes, product_identity, test_group, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_id, ad_id) DO UPDATE SET
      creative_id=COALESCE(excluded.creative_id, meta_creative_labels.creative_id),
      current_ad_name=excluded.current_ad_name, angle=excluded.angle, hook=excluded.hook,
      concept=excluded.concept, format=excluded.format, creator_type=excluded.creator_type,
      cta=excluded.cta, offer=excluded.offer, notes=excluded.notes,
      product_identity=excluded.product_identity, test_group=excluded.test_group, updated_at=excluded.updated_at`,
    [input.accountId, input.adId, input.creativeId, input.adName, input.adName, input.taxonomy.angle,
      input.taxonomy.hook, input.taxonomy.concept, input.taxonomy.format, input.taxonomy.creatorType,
      input.taxonomy.cta, input.taxonomy.offer, input.taxonomy.notes ?? null,
      input.taxonomy.productIdentity ?? null, input.taxonomy.testGroup ?? null, now, now],
  );
  const result = await run('SELECT * FROM meta_creative_labels WHERE account_id = ? AND ad_id = ?', [input.accountId, input.adId]);
  const label = rowToLabel(result.rows[0] as Record<string, unknown>);
  await run(
    'INSERT INTO meta_creative_label_history (account_id, ad_id, creative_id, label_json, changed_at) VALUES (?, ?, ?, ?, ?)',
    [input.accountId, input.adId, label.creativeId, JSON.stringify(label), now],
  );
  return label;
}

export async function loadCreativeLabels(accountId: string, run: ExecuteFn = execute): Promise<CreativeLabelRecord[]> {
  await ready(run);
  const result = await run('SELECT * FROM meta_creative_labels WHERE account_id = ? ORDER BY updated_at DESC', [accountId]);
  return result.rows.map(row => rowToLabel(row as Record<string, unknown>));
}

export async function loadCreativeLabelHistory(accountId: string, adId?: string, limit = 100, run: ExecuteFn = execute): Promise<CreativeLabelRecord[]> {
  await ready(run);
  const clauses = ['account_id = ?'];
  const args: Array<string | number> = [accountId];
  if (adId) { clauses.push('ad_id = ?'); args.push(adId); }
  args.push(Math.min(500, Math.max(1, limit)));
  const result = await run(`SELECT label_json FROM meta_creative_label_history WHERE ${clauses.join(' AND ')} ORDER BY changed_at DESC LIMIT ?`, args);
  return result.rows.flatMap(row => { try { return [JSON.parse(String(row.label_json)) as CreativeLabelRecord]; } catch { return []; } });
}

export async function saveCreativeMatrix(matrix: CreativeMatrixResult, run: ExecuteFn = execute): Promise<void> {
  await ready(run);
  await run(
    `INSERT INTO meta_creative_matrix_snapshots (account_id, date_preset, snapshot_date, period_start, period_end, state, snapshot_json, evaluated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)
     ON CONFLICT(account_id, date_preset, snapshot_date) DO UPDATE SET period_start=excluded.period_start,
       period_end=excluded.period_end, state=excluded.state, snapshot_json=excluded.snapshot_json, evaluated_at=excluded.evaluated_at`,
    [matrix.accountId, matrix.datePreset, matrix.evaluatedAt.slice(0, 10), matrix.period.start, matrix.period.end,
      matrix.state, JSON.stringify(matrix), matrix.evaluatedAt],
  );
}

function parseMatrix(row: Record<string, unknown> | undefined): CreativeMatrixResult | null {
  if (!row) return null;
  try { return JSON.parse(String(row.snapshot_json)) as CreativeMatrixResult; } catch { return null; }
}
export async function loadCurrentCreativeMatrix(accountId: string, datePreset: DatePreset, run: ExecuteFn = execute): Promise<CreativeMatrixResult | null> {
  await ready(run);
  const result = await run('SELECT snapshot_json FROM meta_creative_matrix_snapshots WHERE account_id = ? AND date_preset = ? ORDER BY evaluated_at DESC LIMIT 1', [accountId, datePreset]);
  return parseMatrix(result.rows[0] as Record<string, unknown> | undefined);
}
export async function loadCreativeMatrixHistory(accountId: string, datePreset: DatePreset, limit = 30, run: ExecuteFn = execute): Promise<CreativeMatrixResult[]> {
  await ready(run);
  const result = await run('SELECT snapshot_json FROM meta_creative_matrix_snapshots WHERE account_id = ? AND date_preset = ? ORDER BY evaluated_at DESC LIMIT ?', [accountId, datePreset, Math.min(180, Math.max(1, limit))]);
  return result.rows.flatMap(row => { const parsed = parseMatrix(row as Record<string, unknown>); return parsed ? [parsed] : []; });
}
