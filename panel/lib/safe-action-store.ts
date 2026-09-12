import type { InArgs, ResultSet } from '@libsql/client';
import { execute, executeBatch } from './db.ts';
import {
  stableDigest, type ReplacementCreativeBrief, type SafeActionKind,
  type SafeActionLifecycle, type SafeActionReviewSnapshot,
} from './safe-actions.ts';

type ExecuteFn = (sql: string, args?: InArgs) => Promise<ResultSet>;
type BatchFn = (statements: Array<{ sql: string; args?: InArgs }>) => Promise<unknown>;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta_safe_action_requests (
    id TEXT PRIMARY KEY,
    request_key TEXT NOT NULL UNIQUE,
    action TEXT NOT NULL CHECK(action IN (
      'PAUSE_META_OBJECT', 'RESUME_META_OBJECT', 'RESOLVE_RECOMMENDATION',
      'RESOLVE_ALERT', 'GENERATE_REPLACEMENT_CREATIVE_BRIEF'
    )),
    lifecycle TEXT NOT NULL CHECK(lifecycle IN (
      'PENDING_CONFIRMATION', 'EXECUTING', 'SUCCEEDED', 'FAILED',
      'UNKNOWN_EXTERNAL_STATE', 'NO_CHANGE', 'CANCELLED'
    )),
    account_id TEXT NOT NULL,
    object_type TEXT CHECK(object_type IS NULL OR object_type IN ('campaign', 'adset', 'ad')),
    object_id TEXT,
    object_name TEXT,
    review_json TEXT,
    review_digest TEXT,
    version INTEGER NOT NULL DEFAULT 1 CHECK(version >= 1),
    before_status TEXT,
    target_status TEXT,
    after_status TEXT,
    recommendation_id TEXT,
    alert_id INTEGER,
    actor_user_id INTEGER,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    execution_started_at TEXT,
    completed_at TEXT,
    error TEXT,
    meta_response_summary TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_safe_actions_account_created
    ON meta_safe_action_requests(account_id, created_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_safe_actions_object
    ON meta_safe_action_requests(account_id, object_type, object_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS meta_safe_action_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    action_request_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    lifecycle TEXT NOT NULL,
    actor_user_id INTEGER,
    detail_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_safe_action_audit_request
    ON meta_safe_action_audit(action_request_id, id)`,
  `CREATE TABLE IF NOT EXISTS meta_recommendation_resolutions (
    account_id TEXT NOT NULL,
    recommendation_id TEXT NOT NULL,
    recommendation_evaluated_at TEXT NOT NULL,
    resolution_status TEXT NOT NULL,
    note TEXT NOT NULL,
    actor_user_id INTEGER,
    action_request_id TEXT NOT NULL,
    resolved_at TEXT NOT NULL,
    PRIMARY KEY(account_id, recommendation_id, recommendation_evaluated_at)
  )`,
  `CREATE TABLE IF NOT EXISTS meta_alert_resolutions (
    alert_id INTEGER PRIMARY KEY,
    account_id TEXT NOT NULL,
    note TEXT NOT NULL,
    actor_user_id INTEGER,
    action_request_id TEXT NOT NULL,
    resolved_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS meta_replacement_creative_briefs (
    id TEXT PRIMARY KEY,
    request_key TEXT NOT NULL UNIQUE,
    account_id TEXT NOT NULL,
    campaign_id TEXT NOT NULL,
    recommendation_id TEXT NOT NULL,
    status TEXT NOT NULL,
    brief_json TEXT NOT NULL,
    action_request_id TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_replacement_briefs_account
    ON meta_replacement_creative_briefs(account_id, created_at DESC)`,
] as const;

let schemaPromise: Promise<void> | null = null;
export async function bootstrapSafeActionSchema(run: ExecuteFn = execute): Promise<void> {
  for (const sql of SCHEMA) await run(sql);
}
async function ready(run: ExecuteFn): Promise<void> {
  if (run !== execute) return bootstrapSafeActionSchema(run);
  if (!schemaPromise) schemaPromise = bootstrapSafeActionSchema().catch(error => { schemaPromise = null; throw error; });
  await schemaPromise;
}
function parse<T>(value: unknown): T | null { try { return JSON.parse(String(value)) as T; } catch { return null; } }

export interface SafeActionRequestRecord {
  id: string;
  requestKey: string;
  action: SafeActionKind;
  lifecycle: SafeActionLifecycle;
  accountId: string;
  objectType: string | null;
  objectId: string | null;
  objectName: string | null;
  review: SafeActionReviewSnapshot | null;
  reviewDigest: string | null;
  version: number;
  beforeStatus: string | null;
  targetStatus: string | null;
  afterStatus: string | null;
  recommendationId: string | null;
  alertId: number | null;
  actorUserId: number | null;
  createdAt: string;
  updatedAt: string;
  executionStartedAt: string | null;
  completedAt: string | null;
  error: string | null;
  metaResponseSummary: Record<string, unknown> | null;
}
function rowToRequest(row: Record<string, unknown>): SafeActionRequestRecord {
  return {
    id: String(row.id), requestKey: String(row.request_key), action: String(row.action) as SafeActionKind,
    lifecycle: String(row.lifecycle) as SafeActionLifecycle, accountId: String(row.account_id),
    objectType: row.object_type == null ? null : String(row.object_type), objectId: row.object_id == null ? null : String(row.object_id),
    objectName: row.object_name == null ? null : String(row.object_name), review: row.review_json ? parse<SafeActionReviewSnapshot>(row.review_json) : null,
    reviewDigest: row.review_digest == null ? null : String(row.review_digest), version: Number(row.version),
    beforeStatus: row.before_status == null ? null : String(row.before_status), targetStatus: row.target_status == null ? null : String(row.target_status),
    afterStatus: row.after_status == null ? null : String(row.after_status), recommendationId: row.recommendation_id == null ? null : String(row.recommendation_id),
    alertId: row.alert_id == null ? null : Number(row.alert_id), actorUserId: row.actor_user_id == null ? null : Number(row.actor_user_id),
    createdAt: String(row.created_at), updatedAt: String(row.updated_at), executionStartedAt: row.execution_started_at == null ? null : String(row.execution_started_at),
    completedAt: row.completed_at == null ? null : String(row.completed_at), error: row.error == null ? null : String(row.error),
    metaResponseSummary: row.meta_response_summary ? parse<Record<string, unknown>>(row.meta_response_summary) : null,
  };
}
async function appendAudit(input: {
  id: string; eventType: string; lifecycle: SafeActionLifecycle; actorUserId?: number | null; detail?: Record<string, unknown>; now: string;
}, run: ExecuteFn): Promise<void> {
  await run(
    'INSERT INTO meta_safe_action_audit (action_request_id, event_type, lifecycle, actor_user_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
    [input.id, input.eventType, input.lifecycle, input.actorUserId ?? null, JSON.stringify(input.detail ?? {}), input.now],
  );
}

export async function getSafeActionRequest(id: string, run: ExecuteFn = execute): Promise<SafeActionRequestRecord | null> {
  await ready(run);
  const result = await run('SELECT * FROM meta_safe_action_requests WHERE id = ?', [id]);
  return result.rows[0] ? rowToRequest(result.rows[0] as Record<string, unknown>) : null;
}
export async function getSafeActionByRequestKey(requestKey: string, run: ExecuteFn = execute): Promise<SafeActionRequestRecord | null> {
  await ready(run);
  const result = await run('SELECT * FROM meta_safe_action_requests WHERE request_key = ?', [requestKey]);
  return result.rows[0] ? rowToRequest(result.rows[0] as Record<string, unknown>) : null;
}
export async function listSafeActionRequests(accountId: string, limit = 100, run: ExecuteFn = execute): Promise<SafeActionRequestRecord[]> {
  await ready(run);
  const result = await run('SELECT * FROM meta_safe_action_requests WHERE account_id = ? ORDER BY created_at DESC LIMIT ?', [accountId, Math.min(250, Math.max(1, limit))]);
  return result.rows.map(row => rowToRequest(row as Record<string, unknown>));
}
export async function loadSafeActionAudit(id: string, run: ExecuteFn = execute): Promise<Array<{ eventType: string; lifecycle: SafeActionLifecycle; actorUserId: number | null; detail: Record<string, unknown>; createdAt: string }>> {
  await ready(run);
  const result = await run('SELECT * FROM meta_safe_action_audit WHERE action_request_id = ? ORDER BY id', [id]);
  return result.rows.map(raw => { const row = raw as Record<string, unknown>; return {
    eventType: String(row.event_type), lifecycle: String(row.lifecycle) as SafeActionLifecycle,
    actorUserId: row.actor_user_id == null ? null : Number(row.actor_user_id), detail: parse<Record<string, unknown>>(row.detail_json) ?? {}, createdAt: String(row.created_at),
  }; });
}

export async function createPreparedMetaAction(input: {
  id: string; requestKey: string; accountId: string; review: SafeActionReviewSnapshot; digest: string;
  actorUserId?: number | null; now?: string;
}, run: ExecuteFn = execute): Promise<{ created: boolean; request: SafeActionRequestRecord }> {
  await ready(run);
  const existing = await getSafeActionByRequestKey(input.requestKey, run);
  if (existing) {
    if (existing.action !== input.review.action || existing.objectId !== input.review.object.id || existing.reviewDigest !== input.digest) {
      throw new Error('requestKey was already used for different reviewed action content');
    }
    return { created: false, request: existing };
  }
  const now = input.now ?? new Date().toISOString();
  await run(
    `INSERT INTO meta_safe_action_requests (
      id, request_key, action, lifecycle, account_id, object_type, object_id, object_name,
      review_json, review_digest, version, before_status, target_status, recommendation_id,
      actor_user_id, created_at, updated_at
    ) VALUES (?, ?, ?, 'PENDING_CONFIRMATION', ?, ?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?)`,
    [input.id, input.requestKey, input.review.action, input.accountId, input.review.object.type,
      input.review.object.id, input.review.object.name, JSON.stringify(input.review), input.digest,
      input.review.transition.from, input.review.transition.to, input.review.linkedRecommendationId,
      input.actorUserId ?? null, now, now],
  );
  await appendAudit({ id: input.id, eventType: 'PREPARED_FOR_HUMAN_CONFIRMATION', lifecycle: 'PENDING_CONFIRMATION', actorUserId: input.actorUserId,
    detail: { digest: input.digest, version: 1, transition: input.review.transition }, now }, run);
  return { created: true, request: (await getSafeActionRequest(input.id, run))! };
}

export async function reserveSafeActionExecution(input: {
  id: string; version: number; digest: string; actorUserId?: number | null; now?: string;
}, run: ExecuteFn = execute): Promise<{ reserved: boolean; request: SafeActionRequestRecord }> {
  await ready(run);
  const now = input.now ?? new Date().toISOString();
  const result = await run(
    `UPDATE meta_safe_action_requests SET lifecycle = 'EXECUTING', execution_started_at = ?, updated_at = ?
      WHERE id = ? AND lifecycle = 'PENDING_CONFIRMATION' AND version = ? AND review_digest = ?`,
    [now, now, input.id, input.version, input.digest],
  );
  const request = await getSafeActionRequest(input.id, run);
  if (!request) throw new Error('Safe action request not found');
  if (result.rowsAffected > 0) {
    await appendAudit({ id: input.id, eventType: 'EXECUTION_RESERVED', lifecycle: 'EXECUTING', actorUserId: input.actorUserId,
      detail: { version: input.version, digest: input.digest }, now }, run);
    return { reserved: true, request };
  }
  return { reserved: false, request };
}

export async function finishSafeAction(input: {
  id: string; lifecycle: Extract<SafeActionLifecycle, 'SUCCEEDED' | 'FAILED' | 'UNKNOWN_EXTERNAL_STATE' | 'NO_CHANGE'>;
  afterStatus?: string | null; error?: string | null; metaResponseSummary?: Record<string, unknown> | null;
  actorUserId?: number | null; eventType?: string; now?: string;
}, run: ExecuteFn = execute): Promise<SafeActionRequestRecord> {
  await ready(run);
  const now = input.now ?? new Date().toISOString();
  const result = await run(
    `UPDATE meta_safe_action_requests SET lifecycle = ?, after_status = ?, error = ?, meta_response_summary = ?, completed_at = ?, updated_at = ?
      WHERE id = ? AND lifecycle = 'EXECUTING'`,
    [input.lifecycle, input.afterStatus ?? null, input.error ?? null,
      input.metaResponseSummary ? JSON.stringify(input.metaResponseSummary) : null, now, now, input.id],
  );
  const request = await getSafeActionRequest(input.id, run);
  if (!request) throw new Error('Safe action request not found');
  if (result.rowsAffected === 0 && request.lifecycle !== input.lifecycle) throw new Error(`Safe action is already ${request.lifecycle}; terminal state was not overwritten`);
  if (result.rowsAffected > 0) await appendAudit({ id: input.id, eventType: input.eventType ?? input.lifecycle, lifecycle: input.lifecycle,
    actorUserId: input.actorUserId, detail: { afterStatus: input.afterStatus ?? null, error: input.error ?? null, metaResponseSummary: input.metaResponseSummary ?? null }, now }, run);
  return (await getSafeActionRequest(input.id, run))!;
}

export async function cancelSafeAction(input: { id: string; version: number; digest: string; actorUserId?: number | null; now?: string }, run: ExecuteFn = execute): Promise<SafeActionRequestRecord> {
  await ready(run);
  const now = input.now ?? new Date().toISOString();
  const result = await run(
    `UPDATE meta_safe_action_requests SET lifecycle = 'CANCELLED', completed_at = ?, updated_at = ?
      WHERE id = ? AND lifecycle = 'PENDING_CONFIRMATION' AND version = ? AND review_digest = ?`,
    [now, now, input.id, input.version, input.digest],
  );
  const request = await getSafeActionRequest(input.id, run);
  if (!request) throw new Error('Safe action request not found');
  if (result.rowsAffected > 0) await appendAudit({ id: input.id, eventType: 'CANCELLED_BY_HUMAN', lifecycle: 'CANCELLED', actorUserId: input.actorUserId, now }, run);
  else if (request.lifecycle !== 'CANCELLED') throw new Error(`Only pending actions can be cancelled; request is ${request.lifecycle}`);
  return (await getSafeActionRequest(input.id, run))!;
}

async function createLocalAction(input: {
  id: string; requestKey: string; action: Extract<SafeActionKind, 'RESOLVE_RECOMMENDATION' | 'RESOLVE_ALERT' | 'GENERATE_REPLACEMENT_CREATIVE_BRIEF'>;
  lifecycle: 'SUCCEEDED' | 'NO_CHANGE'; accountId: string; recommendationId?: string | null; alertId?: number | null;
  actorUserId?: number | null; detail: Record<string, unknown>; now: string;
}, run: ExecuteFn): Promise<SafeActionRequestRecord> {
  await run(
    `INSERT INTO meta_safe_action_requests (
      id, request_key, action, lifecycle, account_id, version, recommendation_id, alert_id,
      actor_user_id, created_at, updated_at, completed_at, meta_response_summary
    ) VALUES (?, ?, ?, ?, ?, 1, ?, ?, ?, ?, ?, ?, ?)`,
    [input.id, input.requestKey, input.action, input.lifecycle, input.accountId, input.recommendationId ?? null,
      input.alertId ?? null, input.actorUserId ?? null, input.now, input.now, input.now, JSON.stringify(input.detail)],
  );
  await appendAudit({ id: input.id, eventType: input.lifecycle === 'NO_CHANGE' ? 'LOCAL_ACTION_NO_CHANGE' : 'LOCAL_ACTION_SUCCEEDED',
    lifecycle: input.lifecycle, actorUserId: input.actorUserId, detail: input.detail, now: input.now }, run);
  return (await getSafeActionRequest(input.id, run))!;
}

export async function recordRecommendationResolution(input: {
  id: string; requestKey: string; accountId: string; recommendationId: string; recommendationEvaluatedAt: string;
  resolutionStatus: 'RESOLVED' | 'DISMISSED'; note: string; actorUserId?: number | null; now?: string;
}, run: ExecuteFn = execute, batch: BatchFn = executeBatch): Promise<{ request: SafeActionRequestRecord; noChange: boolean }> {
  await ready(run);
  const detail = { resolutionStatus: input.resolutionStatus, note: input.note, recommendationEvaluatedAt: input.recommendationEvaluatedAt };
  const byKey = await getSafeActionByRequestKey(input.requestKey, run);
  if (byKey) {
    if (byKey.action !== 'RESOLVE_RECOMMENDATION' || byKey.recommendationId !== input.recommendationId
      || stableDigest(byKey.metaResponseSummary) !== stableDigest(detail)) {
      throw new Error('requestKey was already used for a different action');
    }
    return { request: byKey, noChange: byKey.lifecycle === 'NO_CHANGE' };
  }
  const existing = await run(
    'SELECT action_request_id FROM meta_recommendation_resolutions WHERE account_id = ? AND recommendation_id = ? AND recommendation_evaluated_at = ?',
    [input.accountId, input.recommendationId, input.recommendationEvaluatedAt],
  );
  const now = input.now ?? new Date().toISOString();
  const noChange = existing.rows.length > 0;
  if (noChange) {
    const request = await createLocalAction({ id: input.id, requestKey: input.requestKey, action: 'RESOLVE_RECOMMENDATION',
      lifecycle: 'NO_CHANGE', accountId: input.accountId, recommendationId: input.recommendationId,
      actorUserId: input.actorUserId, detail, now }, run);
    return { request, noChange: true };
  }
  const serialized = JSON.stringify(detail);
  await batch([
    { sql: `INSERT INTO meta_safe_action_requests (
      id, request_key, action, lifecycle, account_id, version, recommendation_id,
      actor_user_id, created_at, updated_at, completed_at, meta_response_summary
    ) VALUES (?, ?, 'RESOLVE_RECOMMENDATION', 'SUCCEEDED', ?, 1, ?, ?, ?, ?, ?, ?)`,
      args: [input.id, input.requestKey, input.accountId, input.recommendationId,
        input.actorUserId ?? null, now, now, now, serialized] },
    { sql: 'INSERT INTO meta_safe_action_audit (action_request_id, event_type, lifecycle, actor_user_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      args: [input.id, 'LOCAL_ACTION_SUCCEEDED', 'SUCCEEDED', input.actorUserId ?? null, serialized, now] },
    { sql: `INSERT INTO meta_recommendation_resolutions (
      account_id, recommendation_id, recommendation_evaluated_at, resolution_status, note, actor_user_id, action_request_id, resolved_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [input.accountId, input.recommendationId, input.recommendationEvaluatedAt, input.resolutionStatus,
        input.note, input.actorUserId ?? null, input.id, now] },
  ]);
  return { request: (await getSafeActionRequest(input.id, run))!, noChange: false };
}

export async function recordAlertResolution(input: {
  id: string; requestKey: string; accountId: string; alertId: number; note: string; actorUserId?: number | null; now?: string;
}, run: ExecuteFn = execute, batch: BatchFn = executeBatch): Promise<{ request: SafeActionRequestRecord; noChange: boolean }> {
  await ready(run);
  const requestDetail = { note: input.note, alertId: input.alertId };
  const byKey = await getSafeActionByRequestKey(input.requestKey, run);
  if (byKey) {
    if (byKey.action !== 'RESOLVE_ALERT' || byKey.alertId !== input.alertId
      || stableDigest(byKey.metaResponseSummary) !== stableDigest(requestDetail)) {
      throw new Error('requestKey was already used for a different action');
    }
    return { request: byKey, noChange: byKey.lifecycle === 'NO_CHANGE' };
  }
  const result = await run('SELECT id, resolved FROM ad_alerts WHERE id = ?', [input.alertId]);
  if (!result.rows[0]) throw new Error('Alert not found');
  const existing = await run('SELECT action_request_id FROM meta_alert_resolutions WHERE alert_id = ?', [input.alertId]);
  const noChange = Number((result.rows[0] as Record<string, unknown>).resolved) === 1 || existing.rows.length > 0;
  const now = input.now ?? new Date().toISOString();
  if (noChange) {
    const request = await createLocalAction({ id: input.id, requestKey: input.requestKey, action: 'RESOLVE_ALERT', lifecycle: 'NO_CHANGE',
      accountId: input.accountId, alertId: input.alertId, actorUserId: input.actorUserId, detail: requestDetail, now }, run);
    return { request, noChange: true };
  }
  const detail = JSON.stringify(requestDetail);
  await batch([
    { sql: `INSERT INTO meta_safe_action_requests (
      id, request_key, action, lifecycle, account_id, version, alert_id, actor_user_id, created_at, updated_at, completed_at, meta_response_summary
    ) VALUES (?, ?, 'RESOLVE_ALERT', 'SUCCEEDED', ?, 1, ?, ?, ?, ?, ?, ?)`,
      args: [input.id, input.requestKey, input.accountId, input.alertId, input.actorUserId ?? null, now, now, now, detail] },
    { sql: 'INSERT INTO meta_safe_action_audit (action_request_id, event_type, lifecycle, actor_user_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      args: [input.id, 'LOCAL_ACTION_SUCCEEDED', 'SUCCEEDED', input.actorUserId ?? null, detail, now] },
    { sql: 'INSERT INTO meta_alert_resolutions (alert_id, account_id, note, actor_user_id, action_request_id, resolved_at) VALUES (?, ?, ?, ?, ?, ?)',
      args: [input.alertId, input.accountId, input.note, input.actorUserId ?? null, input.id, now] },
    { sql: 'UPDATE ad_alerts SET resolved = 1 WHERE id = ? AND resolved = 0', args: [input.alertId] },
  ]);
  return { request: (await getSafeActionRequest(input.id, run))!, noChange: false };
}

export async function saveReplacementCreativeBrief(input: {
  id: string; actionRequestId: string; requestKey: string; accountId: string; brief: ReplacementCreativeBrief;
  actorUserId?: number | null; now?: string;
}, run: ExecuteFn = execute, batch: BatchFn = executeBatch): Promise<{ brief: ReplacementCreativeBrief; request: SafeActionRequestRecord; created: boolean }> {
  await ready(run);
  const existing = await run('SELECT brief_json, action_request_id FROM meta_replacement_creative_briefs WHERE request_key = ?', [input.requestKey]);
  if (existing.rows[0]) {
    const brief = parse<ReplacementCreativeBrief>((existing.rows[0] as Record<string, unknown>).brief_json);
    const request = await getSafeActionRequest(String((existing.rows[0] as Record<string, unknown>).action_request_id), run);
    if (!brief || !request || request.recommendationId !== input.brief.recommendationId
      || stableDigest(brief) !== stableDigest(input.brief)) {
      throw new Error('requestKey was already used for different creative brief content');
    }
    return { brief, request, created: false };
  }
  const now = input.now ?? new Date().toISOString();
  const detail = JSON.stringify({ briefId: input.id, boundary: input.brief.publicationBoundary });
  await batch([
    { sql: `INSERT INTO meta_safe_action_requests (
      id, request_key, action, lifecycle, account_id, version, recommendation_id,
      actor_user_id, created_at, updated_at, completed_at, meta_response_summary
    ) VALUES (?, ?, 'GENERATE_REPLACEMENT_CREATIVE_BRIEF', 'SUCCEEDED', ?, 1, ?, ?, ?, ?, ?, ?)`,
      args: [input.actionRequestId, input.requestKey, input.accountId, input.brief.recommendationId,
        input.actorUserId ?? null, now, now, now, detail] },
    { sql: 'INSERT INTO meta_safe_action_audit (action_request_id, event_type, lifecycle, actor_user_id, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)',
      args: [input.actionRequestId, 'LOCAL_ACTION_SUCCEEDED', 'SUCCEEDED', input.actorUserId ?? null, detail, now] },
    { sql: `INSERT INTO meta_replacement_creative_briefs (
      id, request_key, account_id, campaign_id, recommendation_id, status, brief_json, action_request_id, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [input.id, input.requestKey, input.accountId, input.brief.campaignId, input.brief.recommendationId,
        input.brief.status, JSON.stringify(input.brief), input.actionRequestId, now] },
  ]);
  return { brief: input.brief, request: (await getSafeActionRequest(input.actionRequestId, run))!, created: true };
}
export async function listReplacementCreativeBriefs(accountId: string, limit = 50, run: ExecuteFn = execute): Promise<Array<{ id: string; brief: ReplacementCreativeBrief; actionRequestId: string; createdAt: string }>> {
  await ready(run);
  const result = await run('SELECT id, brief_json, action_request_id, created_at FROM meta_replacement_creative_briefs WHERE account_id = ? ORDER BY created_at DESC LIMIT ?', [accountId, Math.min(100, Math.max(1, limit))]);
  return result.rows.flatMap(raw => { const row = raw as Record<string, unknown>; const brief = parse<ReplacementCreativeBrief>(row.brief_json); return brief ? [{ id: String(row.id), brief, actionRequestId: String(row.action_request_id), createdAt: String(row.created_at) }] : []; });
}
export async function listRecommendationResolutions(accountId: string, run: ExecuteFn = execute): Promise<Array<Record<string, unknown>>> {
  await ready(run);
  const result = await run('SELECT * FROM meta_recommendation_resolutions WHERE account_id = ? ORDER BY resolved_at DESC', [accountId]);
  return result.rows.map(row => ({ ...(row as Record<string, unknown>) }));
}
export async function listAlertResolutions(accountId: string, run: ExecuteFn = execute): Promise<Array<Record<string, unknown>>> {
  await ready(run);
  const result = await run('SELECT * FROM meta_alert_resolutions WHERE account_id = ? ORDER BY resolved_at DESC', [accountId]);
  return result.rows.map(row => ({ ...(row as Record<string, unknown>) }));
}
