import { randomUUID } from 'node:crypto';
import type { InArgs, ResultSet } from '@libsql/client';
import { execute, executeBatch } from './db.ts';
import { stableDigest } from './safe-actions.ts';
import {
  DEFAULT_OPTIMIZER_POLICY, optimizerPolicyDigest, parseOptimizerPolicy, type OptimizerDecision, type OptimizerEvaluation,
  type OptimizerInputSnapshot, type OptimizerPolicyConfig, type OptimizerPolicyRecord,
} from './auto-optimizer.ts';

type ExecuteFn = (sql: string, args?: InArgs) => Promise<ResultSet>;
type BatchFn = (statements: Array<{ sql: string; args?: InArgs }>) => Promise<unknown>;

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta_optimizer_policy_versions (
    account_id TEXT NOT NULL,
    version INTEGER NOT NULL CHECK(version >= 1),
    policy_digest TEXT NOT NULL,
    policy_json TEXT NOT NULL,
    actor_user_id INTEGER,
    created_at TEXT NOT NULL,
    PRIMARY KEY(account_id, version)
  )`,
  `CREATE INDEX IF NOT EXISTS idx_optimizer_policy_current
    ON meta_optimizer_policy_versions(account_id, version DESC)`,
  `CREATE TABLE IF NOT EXISTS meta_optimizer_config_requests (
    request_key TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    request_kind TEXT NOT NULL,
    requested_digest TEXT NOT NULL,
    policy_version INTEGER NOT NULL,
    actor_user_id INTEGER,
    created_at TEXT NOT NULL
  )`,
  `CREATE TABLE IF NOT EXISTS meta_optimizer_evaluation_runs (
    id TEXT PRIMARY KEY,
    request_key TEXT NOT NULL UNIQUE,
    account_id TEXT NOT NULL,
    date_preset TEXT NOT NULL,
    policy_version INTEGER NOT NULL,
    policy_digest TEXT NOT NULL,
    snapshot_digest TEXT NOT NULL,
    immutable_snapshot_json TEXT NOT NULL,
    evaluation_json TEXT NOT NULL,
    actor_user_id INTEGER,
    evaluated_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_optimizer_runs_account
    ON meta_optimizer_evaluation_runs(account_id, evaluated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS meta_optimizer_decisions (
    id TEXT PRIMARY KEY,
    evaluation_run_id TEXT NOT NULL,
    account_id TEXT NOT NULL,
    campaign_id TEXT NOT NULL,
    decision_kind TEXT NOT NULL,
    eligible INTEGER NOT NULL,
    decision_json TEXT NOT NULL,
    snapshot_digest TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_optimizer_decisions_account
    ON meta_optimizer_decisions(account_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS meta_optimizer_local_artifacts (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    campaign_id TEXT NOT NULL,
    decision_id TEXT NOT NULL UNIQUE,
    artifact_type TEXT NOT NULL CHECK(artifact_type IN ('ALERT', 'REPLACEMENT_BRIEF')),
    artifact_json TEXT NOT NULL,
    snapshot_digest TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_optimizer_artifacts_account
    ON meta_optimizer_local_artifacts(account_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS meta_optimizer_action_queue (
    id TEXT PRIMARY KEY,
    account_id TEXT NOT NULL,
    campaign_id TEXT NOT NULL,
    decision_id TEXT NOT NULL UNIQUE,
    lifecycle TEXT NOT NULL CHECK(lifecycle IN ('SHADOW_QUEUED', 'CANCELLED', 'REVIEWED')),
    decision_snapshot_json TEXT NOT NULL,
    snapshot_digest TEXT NOT NULL,
    execution_allowed INTEGER NOT NULL DEFAULT 0 CHECK(execution_allowed = 0),
    requires_fresh_phase8_review INTEGER NOT NULL DEFAULT 1 CHECK(requires_fresh_phase8_review = 1),
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_optimizer_queue_account
    ON meta_optimizer_action_queue(account_id, created_at DESC)`,
  `CREATE TABLE IF NOT EXISTS meta_optimizer_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    account_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    actor_user_id INTEGER,
    policy_version INTEGER,
    evaluation_run_id TEXT,
    detail_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_optimizer_audit_account
    ON meta_optimizer_audit(account_id, id DESC)`,
] as const;

let schemaPromise: Promise<void> | null = null;
export async function bootstrapAutoOptimizerSchema(run: ExecuteFn = execute): Promise<void> {
  for (const sql of SCHEMA) await run(sql);
}
async function ready(run: ExecuteFn): Promise<void> {
  if (run !== execute) return bootstrapAutoOptimizerSchema(run);
  if (!schemaPromise) schemaPromise = bootstrapAutoOptimizerSchema().catch(error => { schemaPromise = null; throw error; });
  await schemaPromise;
}
function parse<T>(value: unknown): T | null { try { return JSON.parse(String(value)) as T; } catch { return null; } }
function rowToPolicy(row: Record<string, unknown>): OptimizerPolicyRecord | null {
  const rawConfig = parse<unknown>(row.policy_json);
  if (!rawConfig) return null;
  try {
    const config = parseOptimizerPolicy(rawConfig);
    const digest = String(row.policy_digest);
    if (optimizerPolicyDigest(config) !== digest) return null;
    return { accountId: String(row.account_id), version: Number(row.version), config, digest,
      actorUserId: row.actor_user_id == null ? null : Number(row.actor_user_id), createdAt: String(row.created_at) };
  } catch { return null; }
}

export async function getCurrentOptimizerPolicy(accountId: string, run: ExecuteFn = execute): Promise<OptimizerPolicyRecord | null> {
  await ready(run);
  const result = await run('SELECT * FROM meta_optimizer_policy_versions WHERE account_id = ? ORDER BY version DESC LIMIT 1', [accountId]);
  return result.rows[0] ? rowToPolicy(result.rows[0] as Record<string, unknown>) : null;
}

export async function ensureDefaultOptimizerPolicy(accountId: string, run: ExecuteFn = execute): Promise<OptimizerPolicyRecord> {
  await ready(run);
  const current = await getCurrentOptimizerPolicy(accountId, run);
  if (current) return current;
  const now = new Date().toISOString();
  const config = { ...DEFAULT_OPTIMIZER_POLICY } as OptimizerPolicyConfig;
  const digest = optimizerPolicyDigest(config);
  await run(`INSERT OR IGNORE INTO meta_optimizer_policy_versions
    (account_id, version, policy_digest, policy_json, actor_user_id, created_at) VALUES (?, 1, ?, ?, NULL, ?)`,
  [accountId, digest, JSON.stringify(config), now]);
  const loaded = await getCurrentOptimizerPolicy(accountId, run);
  if (!loaded) throw new Error('Could not initialize fail-closed optimizer policy');
  return loaded;
}

export async function saveOptimizerPolicy(input: {
  accountId: string; requestKey: string; requestKind: 'UPDATE_POLICY' | 'SET_KILL_SWITCH';
  config: OptimizerPolicyConfig; expectedPolicyVersion: number; expectedPolicyDigest: string;
  actorUserId: number; now?: string;
}, run: ExecuteFn = execute, batch: BatchFn = executeBatch): Promise<{ policy: OptimizerPolicyRecord; created: boolean }> {
  await ready(run);
  const digest = optimizerPolicyDigest(input.config);
  const request = await run('SELECT * FROM meta_optimizer_config_requests WHERE request_key = ?', [input.requestKey]);
  if (request.rows[0]) {
    const row = request.rows[0] as Record<string, unknown>;
    if (String(row.account_id) !== input.accountId || String(row.request_kind) !== input.requestKind || String(row.requested_digest) !== digest) {
      throw new Error('requestKey was already used for a different optimizer configuration request');
    }
    const policyResult = await run('SELECT * FROM meta_optimizer_policy_versions WHERE account_id = ? AND version = ?', [input.accountId, Number(row.policy_version)]);
    const policy = policyResult.rows[0] ? rowToPolicy(policyResult.rows[0] as Record<string, unknown>) : null;
    if (!policy) throw new Error('Optimizer policy request references a missing immutable version');
    return { policy, created: false };
  }
  const current = await ensureDefaultOptimizerPolicy(input.accountId, run);
  if (current.version !== input.expectedPolicyVersion || current.digest !== input.expectedPolicyDigest) {
    throw new Error('Optimizer policy is stale; reload the current immutable version before saving');
  }
  const now = input.now ?? new Date().toISOString();
  if (current.digest === digest) {
    await batch([
      { sql: `INSERT INTO meta_optimizer_config_requests
        (request_key, account_id, request_kind, requested_digest, policy_version, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
        args: [input.requestKey, input.accountId, input.requestKind, digest, current.version, input.actorUserId, now] },
      { sql: `INSERT INTO meta_optimizer_audit
        (account_id, event_type, actor_user_id, policy_version, detail_json, created_at) VALUES (?, 'POLICY_NO_CHANGE', ?, ?, ?, ?)`,
        args: [input.accountId, input.actorUserId, current.version, JSON.stringify({ requestKind: input.requestKind, digest }), now] },
    ]);
    return { policy: current, created: false };
  }
  const version = current.version + 1;
  await batch([
    { sql: `INSERT INTO meta_optimizer_policy_versions
      (account_id, version, policy_digest, policy_json, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      args: [input.accountId, version, digest, JSON.stringify(input.config), input.actorUserId, now] },
    { sql: `INSERT INTO meta_optimizer_config_requests
      (request_key, account_id, request_kind, requested_digest, policy_version, actor_user_id, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
      args: [input.requestKey, input.accountId, input.requestKind, digest, version, input.actorUserId, now] },
    { sql: `INSERT INTO meta_optimizer_audit
      (account_id, event_type, actor_user_id, policy_version, detail_json, created_at) VALUES (?, ?, ?, ?, ?, ?)`,
      args: [input.accountId, input.requestKind === 'SET_KILL_SWITCH' ? 'KILL_SWITCH_CHANGED' : 'POLICY_CHANGED', input.actorUserId, version,
        JSON.stringify({ previousDigest: current.digest, digest, killSwitchEngaged: input.config.killSwitchEngaged }), now] },
  ]);
  return { policy: { accountId: input.accountId, version, config: input.config, digest, actorUserId: input.actorUserId, createdAt: now }, created: true };
}

export interface OptimizerEvaluationRecord {
  id: string; requestKey: string; evaluation: OptimizerEvaluation; immutableSnapshot: OptimizerInputSnapshot;
  actorUserId: number | null; createdAt: string;
}
function rowToEvaluation(row: Record<string, unknown>): OptimizerEvaluationRecord | null {
  const evaluation = parse<OptimizerEvaluation>(row.evaluation_json);
  const immutableSnapshot = parse<OptimizerInputSnapshot>(row.immutable_snapshot_json);
  if (!evaluation || !immutableSnapshot) return null;
  return { id: String(row.id), requestKey: String(row.request_key), evaluation, immutableSnapshot,
    actorUserId: row.actor_user_id == null ? null : Number(row.actor_user_id), createdAt: String(row.created_at) };
}
export async function getOptimizerEvaluationByRequestKey(requestKey: string, run: ExecuteFn = execute): Promise<OptimizerEvaluationRecord | null> {
  await ready(run);
  const result = await run('SELECT * FROM meta_optimizer_evaluation_runs WHERE request_key = ?', [requestKey]);
  return result.rows[0] ? rowToEvaluation(result.rows[0] as Record<string, unknown>) : null;
}
export async function loadCurrentOptimizerEvaluation(accountId: string, datePreset?: string, run: ExecuteFn = execute): Promise<OptimizerEvaluationRecord | null> {
  await ready(run);
  const result = datePreset
    ? await run('SELECT * FROM meta_optimizer_evaluation_runs WHERE account_id = ? AND date_preset = ? ORDER BY evaluated_at DESC LIMIT 1', [accountId, datePreset])
    : await run('SELECT * FROM meta_optimizer_evaluation_runs WHERE account_id = ? ORDER BY evaluated_at DESC LIMIT 1', [accountId]);
  return result.rows[0] ? rowToEvaluation(result.rows[0] as Record<string, unknown>) : null;
}

export async function saveOptimizerEvaluation(input: {
  requestKey: string; evaluation: OptimizerEvaluation; immutableSnapshot: OptimizerInputSnapshot; actorUserId?: number | null;
}, run: ExecuteFn = execute, batch: BatchFn = executeBatch): Promise<{ record: OptimizerEvaluationRecord; created: boolean }> {
  await ready(run);
  if (stableDigest(input.immutableSnapshot) !== input.evaluation.snapshotDigest) {
    throw new Error('Optimizer immutable snapshot does not match its recorded digest');
  }
  const existing = await getOptimizerEvaluationByRequestKey(input.requestKey, run);
  if (existing) {
    if (existing.evaluation.snapshotDigest !== input.evaluation.snapshotDigest) throw new Error('requestKey was already used for a different optimizer snapshot');
    return { record: existing, created: false };
  }
  const runId = `opt_${randomUUID().replaceAll('-', '')}`;
  const now = input.evaluation.evaluatedAt;
  const statements: Array<{ sql: string; args?: InArgs }> = [{
    sql: `INSERT INTO meta_optimizer_evaluation_runs (
      id, request_key, account_id, date_preset, policy_version, policy_digest, snapshot_digest,
      immutable_snapshot_json, evaluation_json, actor_user_id, evaluated_at, created_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    args: [runId, input.requestKey, input.evaluation.accountId, input.evaluation.datePreset, input.evaluation.policyVersion,
      input.evaluation.policyDigest, input.evaluation.snapshotDigest, JSON.stringify(input.immutableSnapshot), JSON.stringify(input.evaluation),
      input.actorUserId ?? null, input.evaluation.evaluatedAt, now],
  }];
  for (const [index, decision] of input.evaluation.decisions.entries()) {
    const persistedDecisionId = `${runId}_${index}`;
    const fingerprint = decisionFingerprint(input.evaluation, decision);
    statements.push({ sql: `INSERT INTO meta_optimizer_decisions
      (id, evaluation_run_id, account_id, campaign_id, decision_kind, eligible, decision_json, snapshot_digest, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`, args: [persistedDecisionId, runId, input.evaluation.accountId, decision.campaignId,
      decision.kind, decision.eligible ? 1 : 0, JSON.stringify(decision), input.evaluation.snapshotDigest, now] });
    if (decision.eligible && decision.artifact) statements.push({ sql: `INSERT OR IGNORE INTO meta_optimizer_local_artifacts
      (id, account_id, campaign_id, decision_id, artifact_type, artifact_json, snapshot_digest, created_at)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?)`, args: [`artifact_${fingerprint}`, input.evaluation.accountId, decision.campaignId,
      persistedDecisionId, decision.artifact.type, JSON.stringify(decision.artifact), input.evaluation.snapshotDigest, now] });
    if (decision.eligible && decision.kind === 'QUEUE_PAUSE_CANDIDATE') statements.push({ sql: `INSERT OR IGNORE INTO meta_optimizer_action_queue
      (id, account_id, campaign_id, decision_id, lifecycle, decision_snapshot_json, snapshot_digest,
       execution_allowed, requires_fresh_phase8_review, created_at, updated_at)
      VALUES (?, ?, ?, ?, 'SHADOW_QUEUED', ?, ?, 0, 1, ?, ?)`, args: [`queue_${fingerprint}`, input.evaluation.accountId,
      decision.campaignId, persistedDecisionId, JSON.stringify(decision), input.evaluation.snapshotDigest, now, now] });
  }
  statements.push({ sql: `INSERT INTO meta_optimizer_audit
    (account_id, event_type, actor_user_id, policy_version, evaluation_run_id, detail_json, created_at)
    VALUES (?, 'EVALUATION_RECORDED', ?, ?, ?, ?, ?)`, args: [input.evaluation.accountId, input.actorUserId ?? null,
    input.evaluation.policyVersion, runId, JSON.stringify({ snapshotDigest: input.evaluation.snapshotDigest,
      summary: input.evaluation.summary, externalWrites: false }), now] });
  await batch(statements);
  const record = await getOptimizerEvaluationByRequestKey(input.requestKey, run);
  if (!record) throw new Error('Optimizer evaluation was not persisted');
  return { record, created: true };
}
function decisionFingerprint(evaluation: OptimizerEvaluation, decision: OptimizerDecision): string {
  const stableDecision = Object.fromEntries(Object.entries(decision).filter(([key]) => key !== 'id')) as Omit<OptimizerDecision, 'id'>;
  return stableDigest({
    accountId: evaluation.accountId, datePreset: evaluation.datePreset, policyDigest: evaluation.policyDigest,
    decision: { ...stableDecision, evidence: stableDecision.evidence.map(item => item.source === 'META' ? { ...item, observedAt: null } : item) },
  }).slice(0, 32);
}

export async function listOptimizerQueue(accountId: string, limit = 50, run: ExecuteFn = execute): Promise<Array<Record<string, unknown>>> {
  await ready(run);
  const result = await run('SELECT * FROM meta_optimizer_action_queue WHERE account_id = ? ORDER BY created_at DESC LIMIT ?', [accountId, Math.min(100, Math.max(1, limit))]);
  return result.rows.map(raw => { const row = raw as Record<string, unknown>; return {
    id: String(row.id), campaignId: String(row.campaign_id), decisionId: String(row.decision_id), lifecycle: String(row.lifecycle),
    decision: parse<OptimizerDecision>(row.decision_snapshot_json), snapshotDigest: String(row.snapshot_digest),
    executionAllowed: false, requiresFreshPhase8Review: true, createdAt: String(row.created_at), updatedAt: String(row.updated_at),
  }; });
}
export async function listOptimizerArtifacts(accountId: string, limit = 50, run: ExecuteFn = execute): Promise<Array<Record<string, unknown>>> {
  await ready(run);
  const result = await run('SELECT * FROM meta_optimizer_local_artifacts WHERE account_id = ? ORDER BY created_at DESC LIMIT ?', [accountId, Math.min(100, Math.max(1, limit))]);
  return result.rows.map(raw => { const row = raw as Record<string, unknown>; return {
    id: String(row.id), campaignId: String(row.campaign_id), decisionId: String(row.decision_id), type: String(row.artifact_type),
    artifact: parse<Record<string, unknown>>(row.artifact_json), snapshotDigest: String(row.snapshot_digest), createdAt: String(row.created_at),
  }; });
}
export async function listOptimizerAudit(accountId: string, limit = 100, run: ExecuteFn = execute): Promise<Array<Record<string, unknown>>> {
  await ready(run);
  const result = await run('SELECT * FROM meta_optimizer_audit WHERE account_id = ? ORDER BY id DESC LIMIT ?', [accountId, Math.min(250, Math.max(1, limit))]);
  return result.rows.map(raw => { const row = raw as Record<string, unknown>; return {
    id: Number(row.id), eventType: String(row.event_type), actorUserId: row.actor_user_id == null ? null : Number(row.actor_user_id),
    policyVersion: row.policy_version == null ? null : Number(row.policy_version), evaluationRunId: row.evaluation_run_id == null ? null : String(row.evaluation_run_id),
    detail: parse<Record<string, unknown>>(row.detail_json) ?? {}, createdAt: String(row.created_at),
  }; });
}
export async function loadOptimizerPolicyHistory(accountId: string, limit = 30, run: ExecuteFn = execute): Promise<OptimizerPolicyRecord[]> {
  await ready(run);
  const result = await run('SELECT * FROM meta_optimizer_policy_versions WHERE account_id = ? ORDER BY version DESC LIMIT ?', [accountId, Math.min(100, Math.max(1, limit))]);
  return result.rows.flatMap(row => { const policy = rowToPolicy(row as Record<string, unknown>); return policy ? [policy] : []; });
}
