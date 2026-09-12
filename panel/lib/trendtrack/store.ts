import { execute, executeBatch } from '@/lib/db';
import type {
  WinningCandidate,
  WinningRun,
  WinningRunStatus,
  WinningStage,
} from './types';
import { isFreshRequestCache } from './workflow';

type DbRow = Record<string, unknown>;

function parseJson<T>(value: unknown, fallback: T): T {
  if (typeof value !== 'string') return fallback;
  try { return JSON.parse(value) as T; } catch { return fallback; }
}

async function candidatesForRun(runId: number): Promise<WinningCandidate[]> {
  const rows = (await execute(
    'SELECT candidate_json FROM trendtrack_winning_candidates WHERE run_id = ? ORDER BY rank_position, id',
    [runId],
  )).rows as unknown as DbRow[];
  return rows.map(row => parseJson<WinningCandidate>(row.candidate_json, null as never)).filter(Boolean);
}

async function rowToRun(row: DbRow): Promise<WinningRun> {
  const id = Number(row.id);
  return {
    id,
    userId: Number(row.user_id),
    niche: String(row.niche),
    market: String(row.market),
    month: String(row.research_month),
    monthEnd: row.research_month_end ? String(row.research_month_end) : String(row.research_month),
    mode: row.research_mode === 'standard' ? 'standard' : 'deep',
    creditCap: Number(row.credit_cap),
    stage: String(row.stage) as WinningStage,
    stageCursor: Number(row.stage_cursor),
    status: String(row.status) as WinningRunStatus,
    version: Number(row.version),
    leaseUntil: row.lease_until ? String(row.lease_until).replace(' ', 'T') + 'Z' : null,
    initialBalance: row.initial_balance == null ? null : Number(row.initial_balance),
    currentBalance: row.current_balance == null ? null : Number(row.current_balance),
    actualCredits: Number(row.actual_credits),
    keywords: parseJson<string[]>(row.keywords_json, []),
    exclusions: parseJson<string[]>(row.exclusions_json, []),
    semantic: parseJson(row.semantic_json, {
      planning: 'fallback', clustering: 'fallback', model: null,
      note: 'Semantic enrichment was not recorded for this historical run.',
    }),
    candidates: await candidatesForRun(id),
    winnerKey: row.winner_key ? String(row.winner_key) : null,
    cacheHits: Number(row.cache_hits),
    error: row.error ? String(row.error) : null,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export async function createWinningRun(input: {
  userId: number;
  niche: string;
  market: string;
  month: string;
  monthEnd: string;
  mode: 'standard' | 'deep';
  creditCap: number;
  balance: number;
}): Promise<WinningRun> {
  const result = await execute(
    `INSERT INTO trendtrack_winning_runs
      (user_id, niche, market, research_month, research_month_end, research_mode,
       credit_cap, initial_balance, current_balance)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [input.userId, input.niche, input.market, input.month, input.monthEnd, input.mode,
      input.creditCap, input.balance, input.balance],
  );
  return (await getWinningRun(Number(result.lastInsertRowid), input.userId))!;
}

export async function getWinningRun(id: number, userId: number): Promise<WinningRun | null> {
  const row = (await execute(
    'SELECT * FROM trendtrack_winning_runs WHERE id = ? AND user_id = ?', [id, userId],
  )).rows[0] as unknown as DbRow | undefined;
  return row ? rowToRun(row) : null;
}

export async function listWinningRuns(userId: number, limit = 12): Promise<WinningRun[]> {
  const rows = (await execute(
    `SELECT * FROM trendtrack_winning_runs WHERE user_id = ? ORDER BY id DESC LIMIT ?`,
    [userId, Math.max(1, Math.min(25, limit))],
  )).rows as unknown as DbRow[];
  return Promise.all(rows.map(rowToRun));
}

export async function claimWinningRun(run: WinningRun): Promise<boolean> {
  const result = await execute(
    `UPDATE trendtrack_winning_runs
       SET status = 'running', lease_until = datetime('now', '+45 seconds'), version = version + 1,
           error = NULL, updated_at = datetime('now')
     WHERE id = ? AND user_id = ? AND version = ? AND status <> 'completed'
       AND (status <> 'running' OR lease_until IS NULL OR lease_until <= datetime('now'))`,
    [run.id, run.userId, run.version],
  );
  return Number(result.rowsAffected) === 1;
}

export async function updateWinningRun(id: number, userId: number, patch: {
  stage?: WinningStage;
  stageCursor?: number;
  status?: WinningRunStatus;
  creditCap?: number;
  balance?: number | null;
  actualCreditDelta?: number;
  keywords?: string[];
  exclusions?: string[];
  semantic?: WinningRun['semantic'];
  winnerKey?: string | null;
  cacheHitDelta?: number;
  error?: string | null;
}): Promise<WinningRun> {
  const sets = ["lease_until = NULL", "updated_at = datetime('now')"];
  const args: Array<string | number | null> = [];
  if (patch.stage !== undefined) { sets.push('stage = ?'); args.push(patch.stage); }
  if (patch.stageCursor !== undefined) { sets.push('stage_cursor = ?'); args.push(patch.stageCursor); }
  if (patch.status !== undefined) { sets.push('status = ?'); args.push(patch.status); }
  if (patch.creditCap !== undefined) { sets.push('credit_cap = ?'); args.push(patch.creditCap); }
  if (patch.balance !== undefined) { sets.push('current_balance = ?'); args.push(patch.balance); }
  if (patch.actualCreditDelta !== undefined) { sets.push('actual_credits = actual_credits + ?'); args.push(patch.actualCreditDelta); }
  if (patch.keywords !== undefined) { sets.push('keywords_json = ?'); args.push(JSON.stringify(patch.keywords)); }
  if (patch.exclusions !== undefined) { sets.push('exclusions_json = ?'); args.push(JSON.stringify(patch.exclusions)); }
  if (patch.semantic !== undefined) { sets.push('semantic_json = ?'); args.push(JSON.stringify(patch.semantic)); }
  if (patch.winnerKey !== undefined) { sets.push('winner_key = ?'); args.push(patch.winnerKey); }
  if (patch.cacheHitDelta !== undefined) { sets.push('cache_hits = cache_hits + ?'); args.push(patch.cacheHitDelta); }
  if (patch.error !== undefined) { sets.push('error = ?'); args.push(patch.error); }
  args.push(id, userId);
  await execute(`UPDATE trendtrack_winning_runs SET ${sets.join(', ')} WHERE id = ? AND user_id = ?`, args);
  const run = await getWinningRun(id, userId);
  if (!run) throw new Error('Winning Products run disappeared during update.');
  return run;
}

export async function replaceWinningCandidates(runId: number, candidates: WinningCandidate[]): Promise<void> {
  await executeBatch([
    { sql: 'DELETE FROM trendtrack_winning_candidates WHERE run_id = ?', args: [runId] },
    ...candidates.map((candidate, index) => ({
      sql: `INSERT INTO trendtrack_winning_candidates
        (run_id, candidate_key, rank_position, candidate_json, evidence_json)
        VALUES (?, ?, ?, ?, ?)`,
      args: [runId, candidate.key, index + 1, JSON.stringify(candidate), JSON.stringify(candidate.evidence)],
    })),
  ]);
}

export async function updateWinningCandidate(runId: number, candidate: WinningCandidate): Promise<void> {
  await execute(
    `UPDATE trendtrack_winning_candidates
       SET candidate_json = ?, evidence_json = ?, updated_at = datetime('now')
     WHERE run_id = ? AND candidate_key = ?`,
    [JSON.stringify(candidate), JSON.stringify(candidate.evidence), runId, candidate.key],
  );
}

export async function readRequestCache(fingerprint: string): Promise<unknown | null> {
  const row = (await execute(
    'SELECT response_json, created_at FROM trendtrack_request_cache WHERE fingerprint = ?', [fingerprint],
  )).rows[0] as unknown as DbRow | undefined;
  if (!row || !isFreshRequestCache(String(row.created_at))) return null;
  return parseJson(row.response_json, null);
}

export async function writeRequestCache(fingerprint: string, endpoint: string, response: unknown): Promise<void> {
  await execute(
    `INSERT INTO trendtrack_request_cache (fingerprint, endpoint, response_json, created_at)
     VALUES (?, ?, ?, datetime('now'))
     ON CONFLICT(fingerprint) DO UPDATE SET endpoint = excluded.endpoint,
       response_json = excluded.response_json, created_at = excluded.created_at`,
    [fingerprint, endpoint, JSON.stringify(response)],
  );
}

export async function settleCreditLedger(entry: {
  runId: number;
  userId: number;
  stage: WinningStage;
  stageCursor: number;
  endpoint: string;
  beforeBalance: number | null;
  afterBalance: number | null;
  actualDelta: number;
  cacheHit: boolean;
  success: boolean;
  requestId: string | null;
  error: string | null;
}): Promise<void> {
  // The ledger row and the run total settle atomically before response
  // processing. A crash after a paid call therefore cannot leave the cap
  // counter behind the durable ledger while the stage is retried.
  await executeBatch([
    {
      sql: `INSERT INTO trendtrack_credit_ledger
        (run_id, stage, stage_cursor, endpoint, before_balance, after_balance,
         actual_delta, cache_hit, success, request_id, error)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [entry.runId, entry.stage, entry.stageCursor, entry.endpoint, entry.beforeBalance,
        entry.afterBalance, entry.actualDelta, entry.cacheHit ? 1 : 0, entry.success ? 1 : 0,
        entry.requestId, entry.error],
    },
    {
      sql: `UPDATE trendtrack_winning_runs
               SET current_balance = ?, actual_credits = actual_credits + ?,
                   cache_hits = cache_hits + ?, updated_at = datetime('now')
             WHERE id = ? AND user_id = ?`,
      args: [entry.afterBalance, entry.actualDelta, entry.cacheHit ? 1 : 0, entry.runId, entry.userId],
    },
  ]);
}

export async function getCreditLedger(runId: number): Promise<Array<Record<string, unknown>>> {
  return (await execute(
    `SELECT stage, stage_cursor, endpoint, before_balance, after_balance, actual_delta,
            cache_hit, success, request_id, error, created_at
       FROM trendtrack_credit_ledger WHERE run_id = ? ORDER BY id`, [runId],
  )).rows as unknown as Array<Record<string, unknown>>;
}
