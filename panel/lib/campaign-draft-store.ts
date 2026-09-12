import { randomUUID } from 'node:crypto';
import type { InArgs, ResultSet } from '@libsql/client';
import { execute } from './db.ts';
import {
  campaignReviewDigest, canonicalJson, type CampaignDraftReadiness, type NormalizedCampaignDraft,
} from './campaign-builder.ts';

type ExecuteFn = (sql: string, args?: InArgs) => Promise<ResultSet>;
export type CampaignDraftStatus = 'LOCAL_DRAFT' | 'REVIEWED' | 'MATERIALIZING' | 'CREATED_PAUSED' | 'PARTIAL_FAILURE' | 'MATERIALIZATION_FAILED';
export interface CampaignDraftRecord {
  id: string;
  status: CampaignDraftStatus;
  version: number;
  reviewDigest: string | null;
  normalized: NormalizedCampaignDraft;
  readiness: CampaignDraftReadiness;
  meta: { campaignId: string | null; adSetId: string | null; creativeId: string | null; adId: string | null };
  createdAt: string;
  updatedAt: string;
  reviewedAt: string | null;
  materializedAt: string | null;
  error: string | null;
}
export interface CampaignDraftEvent {
  id: number;
  draftId: string;
  eventType: string;
  version: number;
  details: Record<string, unknown>;
  createdAt: string;
}

const SCHEMA = [
  `CREATE TABLE IF NOT EXISTS meta_campaign_drafts (
    id TEXT PRIMARY KEY,
    status TEXT NOT NULL,
    version INTEGER NOT NULL DEFAULT 1,
    review_digest TEXT,
    normalized_json TEXT NOT NULL,
    readiness_json TEXT NOT NULL,
    meta_campaign_id TEXT,
    meta_adset_id TEXT,
    meta_creative_id TEXT,
    meta_ad_id TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    reviewed_at TEXT,
    materialized_at TEXT,
    error TEXT
  )`,
  `CREATE INDEX IF NOT EXISTS idx_campaign_drafts_updated ON meta_campaign_drafts(updated_at DESC)`,
  `CREATE INDEX IF NOT EXISTS idx_campaign_drafts_status ON meta_campaign_drafts(status, updated_at DESC)`,
  `CREATE TABLE IF NOT EXISTS meta_campaign_draft_attempts (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    draft_id TEXT NOT NULL,
    draft_version INTEGER NOT NULL,
    review_digest TEXT,
    state TEXT NOT NULL,
    campaign_id TEXT,
    adset_id TEXT,
    creative_id TEXT,
    ad_id TEXT,
    error TEXT,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_campaign_draft_attempts ON meta_campaign_draft_attempts(draft_id, id DESC)`,
  `CREATE TABLE IF NOT EXISTS meta_campaign_draft_audit (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    draft_id TEXT NOT NULL,
    event_type TEXT NOT NULL,
    draft_version INTEGER NOT NULL,
    details_json TEXT NOT NULL,
    created_at TEXT NOT NULL
  )`,
  `CREATE INDEX IF NOT EXISTS idx_campaign_draft_audit ON meta_campaign_draft_audit(draft_id, id ASC)`,
] as const;

let schemaPromise: Promise<void> | null = null;
export async function bootstrapCampaignDraftSchema(run: ExecuteFn = execute): Promise<void> {
  for (const sql of SCHEMA) await run(sql);
}
async function ready(run: ExecuteFn): Promise<void> {
  if (run !== execute) return bootstrapCampaignDraftSchema(run);
  if (!schemaPromise) schemaPromise = bootstrapCampaignDraftSchema().catch(error => { schemaPromise = null; throw error; });
  await schemaPromise;
}
function parse<T>(value: unknown, label: string): T {
  try { return JSON.parse(String(value)) as T; } catch { throw new Error(`Stored ${label} is invalid JSON`); }
}
function stableReadinessJson(readiness: CampaignDraftReadiness): string {
  return canonicalJson({ ...readiness, tracking: { ...readiness.tracking, freshnessHours: null } });
}
function rowToDraft(row: Record<string, unknown>): CampaignDraftRecord {
  return {
    id: String(row.id), status: String(row.status) as CampaignDraftStatus, version: Number(row.version),
    reviewDigest: row.review_digest ? String(row.review_digest) : null,
    normalized: parse<NormalizedCampaignDraft>(row.normalized_json, 'campaign draft'),
    readiness: parse<CampaignDraftReadiness>(row.readiness_json, 'campaign readiness'),
    meta: {
      campaignId: row.meta_campaign_id ? String(row.meta_campaign_id) : null,
      adSetId: row.meta_adset_id ? String(row.meta_adset_id) : null,
      creativeId: row.meta_creative_id ? String(row.meta_creative_id) : null,
      adId: row.meta_ad_id ? String(row.meta_ad_id) : null,
    },
    createdAt: String(row.created_at), updatedAt: String(row.updated_at),
    reviewedAt: row.reviewed_at ? String(row.reviewed_at) : null,
    materializedAt: row.materialized_at ? String(row.materialized_at) : null,
    error: row.error ? String(row.error) : null,
  };
}
function validId(id: string): string {
  const value = id.trim();
  if (!/^[a-zA-Z0-9_-]{8,80}$/.test(value)) throw new Error('Draft ID is invalid');
  return value;
}
async function audit(run: ExecuteFn, draftId: string, version: number, eventType: string, details: Record<string, unknown> = {}): Promise<void> {
  await run('INSERT INTO meta_campaign_draft_audit (draft_id, event_type, draft_version, details_json, created_at) VALUES (?, ?, ?, ?, ?)',
    [draftId, eventType, version, canonicalJson(details), new Date().toISOString()]);
}
async function attempt(run: ExecuteFn, draft: CampaignDraftRecord, state: string, error: string | null = null): Promise<void> {
  await run(`INSERT INTO meta_campaign_draft_attempts (
    draft_id, draft_version, review_digest, state, campaign_id, adset_id, creative_id, ad_id, error, created_at
  ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`, [draft.id, draft.version, draft.reviewDigest, state,
    draft.meta.campaignId, draft.meta.adSetId, draft.meta.creativeId, draft.meta.adId, error, new Date().toISOString()]);
}

export async function getCampaignDraft(id: string, run: ExecuteFn = execute): Promise<CampaignDraftRecord | null> {
  await ready(run);
  const result = await run('SELECT * FROM meta_campaign_drafts WHERE id = ? LIMIT 1', [validId(id)]);
  return result.rows[0] ? rowToDraft(result.rows[0] as Record<string, unknown>) : null;
}
export async function listCampaignDrafts(limit = 50, run: ExecuteFn = execute): Promise<CampaignDraftRecord[]> {
  await ready(run);
  const result = await run('SELECT * FROM meta_campaign_drafts ORDER BY updated_at DESC LIMIT ?', [Math.min(100, Math.max(1, limit))]);
  return result.rows.map(row => rowToDraft(row as Record<string, unknown>));
}

export async function saveCampaignDraft(input: {
  id?: string; expectedVersion?: number; normalized: NormalizedCampaignDraft; readiness: CampaignDraftReadiness;
}, run: ExecuteFn = execute): Promise<{ draft: CampaignDraftRecord; created: boolean; changed: boolean }> {
  await ready(run);
  const id = validId(input.id ?? randomUUID());
  const current = await getCampaignDraft(id, run);
  const normalizedJson = canonicalJson(input.normalized);
  const readinessJson = canonicalJson(input.readiness);
  const now = new Date().toISOString();
  if (!current) {
    if (input.expectedVersion !== undefined && input.expectedVersion !== 0) throw new Error('Draft version is stale');
    await run(`INSERT INTO meta_campaign_drafts (
      id, status, version, review_digest, normalized_json, readiness_json, created_at, updated_at
    ) VALUES (?, 'LOCAL_DRAFT', 1, NULL, ?, ?, ?, ?)`, [id, normalizedJson, readinessJson, now, now]);
    await audit(run, id, 1, 'LOCAL_DRAFT_CREATED', { externalWrites: false });
    return { draft: (await getCampaignDraft(id, run))!, created: true, changed: true };
  }
  if (!['LOCAL_DRAFT', 'REVIEWED'].includes(current.status)) throw new Error(`Draft cannot be edited after materialization state ${current.status}`);
  if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) throw new Error('Draft version is stale');
  if (canonicalJson(current.normalized) === normalizedJson && stableReadinessJson(current.readiness) === stableReadinessJson(input.readiness)) {
    return { draft: current, created: false, changed: false };
  }
  const nextVersion = current.version + 1;
  const result = await run(`UPDATE meta_campaign_drafts SET
    status='LOCAL_DRAFT', version=?, review_digest=NULL, normalized_json=?, readiness_json=?,
    reviewed_at=NULL, updated_at=?, error=NULL
    WHERE id=? AND version=? AND status IN ('LOCAL_DRAFT','REVIEWED')`,
  [nextVersion, normalizedJson, readinessJson, now, id, current.version]);
  if (Number(result.rowsAffected) !== 1) throw new Error('Draft version is stale');
  await audit(run, id, nextVersion, 'LOCAL_DRAFT_UPDATED', { previousVersion: current.version, externalWrites: false });
  return { draft: (await getCampaignDraft(id, run))!, created: false, changed: true };
}

export async function reviewCampaignDraft(input: {
  id: string; expectedVersion: number; readiness: CampaignDraftReadiness;
}, run: ExecuteFn = execute): Promise<CampaignDraftRecord> {
  await ready(run);
  const current = await getCampaignDraft(input.id, run);
  if (!current) throw new Error('Draft not found');
  if (current.version !== input.expectedVersion) throw new Error('Draft version is stale');
  if (current.status !== 'LOCAL_DRAFT' && current.status !== 'REVIEWED') throw new Error(`Draft cannot be reviewed in state ${current.status}`);
  if (input.readiness.status !== 'READY' || input.readiness.blockers.length) throw new Error('Draft is not ready for Meta materialization');
  const digest = campaignReviewDigest(current.normalized, input.readiness, current.version);
  const now = new Date().toISOString();
  const result = await run(`UPDATE meta_campaign_drafts SET status='REVIEWED', review_digest=?, readiness_json=?, reviewed_at=?, updated_at=?, error=NULL
    WHERE id=? AND version=? AND status IN ('LOCAL_DRAFT','REVIEWED')`,
  [digest, canonicalJson(input.readiness), now, now, current.id, current.version]);
  if (Number(result.rowsAffected) !== 1) throw new Error('Draft version is stale');
  await audit(run, current.id, current.version, 'FINAL_REVIEW_CONFIRMED', { reviewDigest: digest, externalWrites: false });
  return (await getCampaignDraft(current.id, run))!;
}

export function assertReviewedDraft(draft: CampaignDraftRecord, request: { version: number; reviewDigest: string }): void {
  if (draft.status !== 'REVIEWED') throw new Error(`Draft is not in REVIEWED state (${draft.status})`);
  if (request.version !== draft.version) throw new Error('Draft version is stale');
  if (!draft.reviewDigest || request.reviewDigest !== draft.reviewDigest) throw new Error('Draft review digest is stale or invalid');
  const expected = campaignReviewDigest(draft.normalized, draft.readiness, draft.version);
  if (expected !== draft.reviewDigest) throw new Error('Persisted draft review digest does not match its reviewed content');
}

export async function reserveCampaignMaterialization(input: {
  id: string; version: number; reviewDigest: string;
}, run: ExecuteFn = execute): Promise<{ reserved: boolean; draft: CampaignDraftRecord }> {
  await ready(run);
  const current = await getCampaignDraft(input.id, run);
  if (!current) throw new Error('Draft not found');
  if (current.status !== 'REVIEWED') return { reserved: false, draft: current };
  assertReviewedDraft(current, input);
  const now = new Date().toISOString();
  const result = await run(`UPDATE meta_campaign_drafts SET status='MATERIALIZING', updated_at=?
    WHERE id=? AND status='REVIEWED' AND version=? AND review_digest=?`, [now, current.id, current.version, current.reviewDigest]);
  if (Number(result.rowsAffected) !== 1) return { reserved: false, draft: (await getCampaignDraft(current.id, run))! };
  const reserved = (await getCampaignDraft(current.id, run))!;
  await attempt(run, reserved, 'RESERVED');
  await audit(run, reserved.id, reserved.version, 'META_MATERIALIZATION_RESERVED', { confirmation: 'CREATE_PAUSED_META_DRAFT' });
  return { reserved: true, draft: reserved };
}

export async function checkpointCampaignMaterialization(input: {
  id: string; meta: CampaignDraftRecord['meta']; state: string;
}, run: ExecuteFn = execute): Promise<CampaignDraftRecord> {
  await ready(run);
  const current = await getCampaignDraft(input.id, run);
  if (!current) throw new Error('Draft not found');
  if (current.status !== 'MATERIALIZING') throw new Error(`Cannot checkpoint materialization from state ${current.status}`);
  await run(`UPDATE meta_campaign_drafts SET meta_campaign_id=?, meta_adset_id=?, meta_creative_id=?, meta_ad_id=?, updated_at=?
    WHERE id=? AND status='MATERIALIZING'`, [input.meta.campaignId, input.meta.adSetId, input.meta.creativeId, input.meta.adId,
    new Date().toISOString(), current.id]);
  const saved = (await getCampaignDraft(current.id, run))!;
  await attempt(run, saved, input.state);
  await audit(run, saved.id, saved.version, input.state, { meta: saved.meta });
  return saved;
}

export async function recordCampaignMaterialization(input: {
  id: string; status: 'CREATED_PAUSED' | 'PARTIAL_FAILURE' | 'MATERIALIZATION_FAILED';
  meta: CampaignDraftRecord['meta']; error?: string | null;
}, run: ExecuteFn = execute): Promise<CampaignDraftRecord> {
  await ready(run);
  const current = await getCampaignDraft(input.id, run);
  if (!current) throw new Error('Draft not found');
  if (current.status !== 'MATERIALIZING') {
    if (current.status === input.status) return current;
    throw new Error(`Cannot record materialization from state ${current.status}`);
  }
  const now = new Date().toISOString();
  const result = await run(`UPDATE meta_campaign_drafts SET status=?, meta_campaign_id=?, meta_adset_id=?, meta_creative_id=?, meta_ad_id=?,
    error=?, materialized_at=?, updated_at=? WHERE id=? AND status='MATERIALIZING'`, [input.status,
    input.meta.campaignId, input.meta.adSetId, input.meta.creativeId, input.meta.adId, input.error ?? null, now, now, current.id]);
  if (Number(result.rowsAffected) !== 1) throw new Error('Materialization state changed concurrently');
  const saved = (await getCampaignDraft(current.id, run))!;
  await attempt(run, saved, input.status, input.error ?? null);
  await audit(run, saved.id, saved.version, input.status, { meta: saved.meta, error: input.error ?? null });
  return saved;
}

export async function loadCampaignDraftEvents(id: string, run: ExecuteFn = execute): Promise<CampaignDraftEvent[]> {
  await ready(run);
  const result = await run('SELECT * FROM meta_campaign_draft_audit WHERE draft_id = ? ORDER BY id ASC', [validId(id)]);
  return result.rows.map(raw => {
    const row = raw as Record<string, unknown>;
    return { id: Number(row.id), draftId: String(row.draft_id), eventType: String(row.event_type), version: Number(row.draft_version),
      details: parse<Record<string, unknown>>(row.details_json, 'audit details'), createdAt: String(row.created_at) };
  });
}
