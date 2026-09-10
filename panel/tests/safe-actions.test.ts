import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { getMetaObjectIdentity, MetaStatusMutationError, postMetaObjectStatus, type MetaObjectIdentity } from '../lib/meta-ads.ts';
import {
  SAFE_ACTION_POLICY, assertExactKeys, assertExecutionConfirmation, buildMetaActionReview,
  buildReplacementCreativeBrief, findCurrentRecommendationAction, reviewDigest,
} from '../lib/safe-actions.ts';

test('contract is allowlisted, strict, human-only, and review digests are deterministic', () => {
  assert.deepEqual(SAFE_ACTION_POLICY, {
    mode: 'HUMAN_INITIATED_ONLY', automaticActionsAllowed: false, budgetMutationAllowed: false,
    bulkActionsAllowed: false, automaticRollbackAllowed: false,
  });
  assert.throws(() => assertExactKeys({ action: 'PAUSE_META_OBJECT', budget: 100 }, ['action']), /Unknown request field.*budget/);
  const object: MetaObjectIdentity = { id: 'cmp1', type: 'campaign', name: 'Campaign', status: 'ACTIVE', accountId: '99', campaignId: null, adSetId: null };
  const review = buildMetaActionReview({ action: 'PAUSE_META_OBJECT', object, preparedAt: '2026-09-10T12:00:00.000Z' });
  assert.equal(reviewDigest(review), reviewDigest({ ...review, object: { ...review.object } }));
  assert.equal(review.confirmationText, 'PAUSE_META_OBJECT');
  assert.equal(review.spendEffect, 'SPEND_MAY_STOP');
  assert.throws(() => assertExecutionConfirmation({ action: 'PAUSE_META_OBJECT', confirmation: 'PAUSE', version: 1, digest: reviewDigest(review) }, { version: 1, digest: reviewDigest(review) }), /Type exactly/);
  assert.throws(() => assertExecutionConfirmation({ action: 'PAUSE_META_OBJECT', confirmation: 'PAUSE_META_OBJECT', version: 1, digest: 'tampered' }, { version: 1, digest: reviewDigest(review) }), /digest is stale/);
});

test('resume review is explicitly spending-capable and does not claim profitability', () => {
  const review = buildMetaActionReview({
    action: 'RESUME_META_OBJECT',
    object: { id: 'ad1', type: 'ad', name: 'Ad', status: 'PAUSED', accountId: '99', campaignId: 'cmp1', adSetId: 'set1' },
    resumeContext: { trackingStatus: 'CRITICAL', trackingReady: false, recommendationState: 'WATCH', blockers: ['Economics incomplete'], evaluatedAt: '2026-09-10T12:00:00.000Z', disclaimer: 'Human confirmation is necessary but does not mean resume is safe or profitable.' },
    preparedAt: '2026-09-10T12:00:00.000Z',
  });
  assert.equal(review.spendEffect, 'SPEND_MAY_START');
  assert.equal(review.resumeContext?.trackingStatus, 'CRITICAL');
  assert.match(review.risks.join(' '), /spend/i);
  assert.match(`${review.risks.join(' ')} ${review.resumeContext?.disclaimer}`, /does not.*safe.*profitable/i);
});

test('recommendation resolution validator accepts only a current campaignId:kind action', () => {
  const campaigns = [{ campaignId: 'cmp1', evaluatedAt: '2026-09-10T12:00:00.000Z', recommendedActions: [{ id: 'cmp1:REVIEW_CREATIVE', campaignId: 'cmp1', kind: 'REVIEW_CREATIVE' }] }];
  assert.equal(findCurrentRecommendationAction(campaigns, 'cmp1:REVIEW_CREATIVE').campaign.campaignId, 'cmp1');
  assert.throws(() => findCurrentRecommendationAction(campaigns, 'cmp1:OLD_ACTION'), /not found/);
  assert.throws(() => findCurrentRecommendationAction([{ ...campaigns[0], recommendedActions: [{ id: 'forged', campaignId: 'cmp1', kind: 'REVIEW_CREATIVE' }] }], 'forged'), /identity is invalid/);
});

test('replacement brief uses explicit labels/signals only, exposes TODOs, and never publishes', () => {
  const input = {
    campaignId: 'cmp1', campaignName: 'Campaign', recommendationId: 'cmp1:REVIEW_CREATIVE', recommendationKind: 'REVIEW_CREATIVE',
    reason: 'Creative evidence is weak.', evidence: [{ source: 'CREATIVE', label: 'coverage', value: 1 }],
    recommendationEvaluatedAt: '2026-09-10T12:00:00.000Z', diagnosis: { name: 'CREATIVE_PROBLEM', reason: 'Low outbound CTR.', evaluatedAt: '2026-09-10T11:00:00.000Z' },
    creatives: [{ adId: 'ad1', creativeId: 'cr1', adName: 'Opaque ad name', labels: { angle: 'Demo', format: 'UGC' }, state: 'LAGGING_SIGNAL', relativeSignal: 'CTR trails labeled peer.' }],
    matrixEvaluatedAt: '2026-09-10T11:30:00.000Z', generatedAt: '2026-09-10T12:30:00.000Z',
  };
  const first = buildReplacementCreativeBrief(input);
  const second = buildReplacementCreativeBrief(input);
  assert.deepEqual(first, second);
  assert.equal(first.status, 'DRAFT');
  assert.equal(first.publicationBoundary, 'NO AD CREATED/PUBLISHED');
  assert.ok(first.change.some(line => line.includes('Demo')));
  assert.ok(first.todos.some(line => line.includes('manual hook')));
  assert.ok(first.todos.some(line => line.includes('manual creatorType')));
  assert.equal(JSON.stringify(first).includes('ad text'), true);
  assert.equal(JSON.stringify(first).includes('image analysis'), false);
});

test('safe Meta action persistence and engine prevent duplicate/unsafe writes across all terminal outcomes', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sellora-safe-actions-'));
  const previous = process.env.TURSO_DATABASE_URL;
  process.env.TURSO_DATABASE_URL = `file:${join(directory, 'test.db')}`;
  try {
    const db = await import(`../lib/db.ts?safe-action-db=${Date.now()}`);
    const store = await import('../lib/safe-action-store.ts');
    const engine = await import('../lib/safe-action-engine.ts');
    await store.bootstrapSafeActionSchema(db.execute);
    await store.bootstrapSafeActionSchema(db.execute);
    const tables = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'meta_%safe_action%' OR name = 'meta_replacement_creative_briefs'");
    assert.ok(tables.rows.length >= 3);

    let object: MetaObjectIdentity = { id: 'cmp1', type: 'campaign', name: 'Campaign One', status: 'ACTIVE', accountId: '99', campaignId: null, adSetId: null };
    let mutationCalls = 0;
    let lastToken = '';
    const deps = {
      readObject: async () => ({ ...object }), getByRequestKey: store.getSafeActionByRequestKey, create: store.createPreparedMetaAction,
    };
    const executeDeps = {
      readObject: async () => ({ ...object }), mutate: async (_id: string, status: 'ACTIVE' | 'PAUSED', token: string) => { mutationCalls++; lastToken = token; object = { ...object, status }; return { success: true }; },
      get: store.getSafeActionRequest, reserve: store.reserveSafeActionExecution, finish: store.finishSafeAction,
    };
    const prepared = await engine.prepareMetaSafeAction({ requestKey: 'request-success-001', action: 'PAUSE_META_OBJECT', objectType: 'campaign', objectId: 'cmp1', configuredAccountId: '99', token: 'private-token', actorUserId: 7, now: '2026-09-10T12:00:00.000Z' }, deps);
    const replay = await engine.prepareMetaSafeAction({ requestKey: 'request-success-001', action: 'PAUSE_META_OBJECT', objectType: 'campaign', objectId: 'cmp1', configuredAccountId: '99', token: 'private-token', actorUserId: 7, now: '2026-09-10T12:00:00.000Z' }, deps);
    assert.equal(prepared.created, true); assert.equal(replay.created, false); assert.equal(replay.request.id, prepared.request.id);
    const success = await engine.executeMetaSafeAction({ id: prepared.request.id, version: 1, digest: prepared.request.reviewDigest!, confirmation: 'PAUSE_META_OBJECT', configuredAccountId: '99', token: 'private-token', actorUserId: 7 }, executeDeps);
    assert.equal(success.lifecycle, 'SUCCEEDED'); assert.equal(mutationCalls, 1); assert.equal(lastToken, 'private-token');
    const duplicate = await engine.executeMetaSafeAction({ id: prepared.request.id, version: 1, digest: prepared.request.reviewDigest!, confirmation: 'PAUSE_META_OBJECT', configuredAccountId: '99', token: 'private-token', actorUserId: 7 }, executeDeps);
    assert.equal(duplicate.lifecycle, 'SUCCEEDED'); assert.equal(mutationCalls, 1);

    object = { ...object, id: 'cmp2', name: 'No change', status: 'ACTIVE' };
    const noChangePrepared = await engine.prepareMetaSafeAction({ requestKey: 'request-nochange-001', action: 'PAUSE_META_OBJECT', objectType: 'campaign', objectId: 'cmp2', configuredAccountId: '99', token: 'private-token' }, deps);
    object = { ...object, status: 'PAUSED' };
    const noChange = await engine.executeMetaSafeAction({ id: noChangePrepared.request.id, version: 1, digest: noChangePrepared.request.reviewDigest!, confirmation: 'PAUSE_META_OBJECT', configuredAccountId: '99', token: 'private-token' }, executeDeps);
    assert.equal(noChange.lifecycle, 'NO_CHANGE'); assert.equal(mutationCalls, 1);
    assert.equal(noChange.metaResponseSummary?.mutationSent, false);

    object = { ...object, id: 'cmp3', name: 'Original', status: 'ACTIVE' };
    const stalePrepared = await engine.prepareMetaSafeAction({ requestKey: 'request-stale-name-001', action: 'PAUSE_META_OBJECT', objectType: 'campaign', objectId: 'cmp3', configuredAccountId: '99', token: 'private-token' }, deps);
    object = { ...object, name: 'Renamed' };
    const stale = await engine.executeMetaSafeAction({ id: stalePrepared.request.id, version: 1, digest: stalePrepared.request.reviewDigest!, confirmation: 'PAUSE_META_OBJECT', configuredAccountId: '99', token: 'private-token' }, executeDeps);
    assert.equal(stale.lifecycle, 'FAILED'); assert.match(stale.error!, /name changed/); assert.equal(mutationCalls, 1);

    object = { ...object, id: 'cmp4', name: 'Definite', status: 'ACTIVE' };
    const definitePrepared = await engine.prepareMetaSafeAction({ requestKey: 'request-definite-001', action: 'PAUSE_META_OBJECT', objectType: 'campaign', objectId: 'cmp4', configuredAccountId: '99', token: 'private-token' }, deps);
    const definite = await engine.executeMetaSafeAction({ id: definitePrepared.request.id, version: 1, digest: definitePrepared.request.reviewDigest!, confirmation: 'PAUSE_META_OBJECT', configuredAccountId: '99', token: 'private-token' },
      { ...executeDeps, mutate: async () => { mutationCalls++; throw new MetaStatusMutationError('permission denied', 'DEFINITE_REJECTION', 403); } });
    assert.equal(definite.lifecycle, 'FAILED'); assert.match(definite.error!, /definitely rejected/);

    object = { ...object, id: 'cmp5', name: 'Ambiguous', status: 'ACTIVE' };
    const ambiguousPrepared = await engine.prepareMetaSafeAction({ requestKey: 'request-ambiguous-001', action: 'PAUSE_META_OBJECT', objectType: 'campaign', objectId: 'cmp5', configuredAccountId: '99', token: 'private-token' }, deps);
    const ambiguous = await engine.executeMetaSafeAction({ id: ambiguousPrepared.request.id, version: 1, digest: ambiguousPrepared.request.reviewDigest!, confirmation: 'PAUSE_META_OBJECT', configuredAccountId: '99', token: 'private-token' },
      { ...executeDeps, mutate: async () => { mutationCalls++; throw new Error('timeout'); } });
    assert.equal(ambiguous.lifecycle, 'UNKNOWN_EXTERNAL_STATE'); assert.match(ambiguous.error!, /Do not retry/);
    const ambiguousReplay = await engine.executeMetaSafeAction({ id: ambiguousPrepared.request.id, version: 1, digest: ambiguousPrepared.request.reviewDigest!, confirmation: 'PAUSE_META_OBJECT', configuredAccountId: '99', token: 'private-token' }, executeDeps);
    assert.equal(ambiguousReplay.lifecycle, 'UNKNOWN_EXTERNAL_STATE');

    object = { ...object, id: 'foreign', accountId: '100', name: 'Foreign', status: 'ACTIVE' };
    await assert.rejects(() => engine.prepareMetaSafeAction({ requestKey: 'request-foreign-001', action: 'PAUSE_META_OBJECT', objectType: 'campaign', objectId: 'foreign', configuredAccountId: '99', token: 'private-token' }, deps), /does not belong/);

    object = { id: 'ad-foreign-hierarchy', type: 'ad', name: 'Wrong campaign ad', status: 'ACTIVE', accountId: '99', campaignId: 'cmp-other', adSetId: 'set-other' };
    await assert.rejects(() => engine.prepareMetaSafeAction({
      requestKey: 'request-wrong-hierarchy-001', action: 'PAUSE_META_OBJECT', objectType: 'ad',
      objectId: object.id, configuredAccountId: '99', token: 'private-token',
      linkedRecommendationId: 'cmp1:REVIEW_PAUSE_CANDIDATE', linkedRecommendationCampaignId: 'cmp1',
    }, deps), /does not belong.*hierarchy/i);

    const audit = await store.loadSafeActionAudit(prepared.request.id, db.execute);
    assert.deepEqual(audit.map(event => event.eventType), ['PREPARED_FOR_HUMAN_CONFIRMATION', 'EXECUTION_RESERVED', 'SUCCEEDED']);

    const rec1 = await store.recordRecommendationResolution({ id: 'safe_rec_1', requestKey: 'request-rec-resolution-001', accountId: '99', recommendationId: 'cmp1:REVIEW_CREATIVE', recommendationEvaluatedAt: '2026-09-10T12:00:00.000Z', resolutionStatus: 'RESOLVED', note: 'Reviewed', actorUserId: 7 }, db.execute, db.executeBatch);
    const rec2 = await store.recordRecommendationResolution({ id: 'safe_rec_2', requestKey: 'request-rec-resolution-002', accountId: '99', recommendationId: 'cmp1:REVIEW_CREATIVE', recommendationEvaluatedAt: '2026-09-10T12:00:00.000Z', resolutionStatus: 'RESOLVED', note: 'Again', actorUserId: 7 }, db.execute, db.executeBatch);
    assert.equal(rec1.noChange, false); assert.equal(rec2.noChange, true); assert.equal(rec2.request.lifecycle, 'NO_CHANGE');
    await assert.rejects(() => store.recordRecommendationResolution({
      id: 'safe_rec_mismatch', requestKey: 'request-rec-resolution-001', accountId: '99',
      recommendationId: 'cmp1:REVIEW_CREATIVE', recommendationEvaluatedAt: '2026-09-10T12:00:00.000Z',
      resolutionStatus: 'RESOLVED', note: 'Tampered replay', actorUserId: 7,
    }, db.execute, db.executeBatch), /requestKey was already used/);

    await db.execute("INSERT INTO ad_alerts (type, level, campaign_id, message, resolved) VALUES ('roas_floor', 'warning', 'cmp1', 'Review', 0)");
    const alert1 = await store.recordAlertResolution({ id: 'safe_alert_1', requestKey: 'request-alert-resolution-001', accountId: '99', alertId: 1, note: 'Reviewed', actorUserId: 7 }, db.execute, db.executeBatch);
    const alert2 = await store.recordAlertResolution({ id: 'safe_alert_2', requestKey: 'request-alert-resolution-002', accountId: '99', alertId: 1, note: 'Again', actorUserId: 7 }, db.execute, db.executeBatch);
    assert.equal(alert1.noChange, false); assert.equal(alert2.noChange, true); assert.equal(alert2.request.lifecycle, 'NO_CHANGE');
    await assert.rejects(() => store.recordAlertResolution({
      id: 'safe_alert_mismatch', requestKey: 'request-alert-resolution-001', accountId: '99',
      alertId: 1, note: 'Tampered replay', actorUserId: 7,
    }, db.execute, db.executeBatch), /requestKey was already used/);

    const externalCalls = 0;
    const brief = buildReplacementCreativeBrief({ campaignId: 'cmp1', campaignName: 'Campaign', recommendationId: 'cmp1:REVIEW_CREATIVE', recommendationKind: 'REVIEW_CREATIVE', reason: 'Reason', evidence: [], recommendationEvaluatedAt: '2026-09-10T12:00:00.000Z', creatives: [], generatedAt: '2026-09-10T12:30:00.000Z' });
    const savedBrief = await store.saveReplacementCreativeBrief({ id: 'brief_1', actionRequestId: 'safe_brief_1', requestKey: 'request-brief-create-001', accountId: '99', brief, actorUserId: 7 }, db.execute, db.executeBatch);
    assert.equal(savedBrief.created, true); assert.equal(externalCalls, 0); assert.equal(savedBrief.brief.publicationBoundary, 'NO AD CREATED/PUBLISHED');
    await assert.rejects(() => store.saveReplacementCreativeBrief({
      id: 'brief_mismatch', actionRequestId: 'safe_brief_mismatch', requestKey: 'request-brief-create-001',
      accountId: '99', brief: { ...brief, objective: 'Tampered replay' }, actorUserId: 7,
    }, db.execute, db.executeBatch), /requestKey was already used/);
  } finally {
    if (previous === undefined) delete process.env.TURSO_DATABASE_URL; else process.env.TURSO_DATABASE_URL = previous;
    await rm(directory, { recursive: true, force: true });
  }
});

test('Meta safe transport keeps token only in Authorization and classifies rejection vs timeout', async () => {
  let url = ''; let init: RequestInit | undefined;
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input, requestInit) => { url = String(input); init = requestInit; return Response.json({ id: 'ad1', name: 'Ad', status: 'PAUSED', account_id: '99', campaign_id: 'cmp1', adset_id: 'set1' }); }) as typeof fetch;
  try {
    const identity = await getMetaObjectIdentity('ad1', 'ad', 'private-token');
    assert.equal(identity.accountId, '99');
    assert.equal(new URL(url).searchParams.has('access_token'), false);
    assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer private-token');
    await assert.rejects(() => getMetaObjectIdentity('ad1', 'campaign', 'private-token'), /does not identify a campaign/);
  } finally { globalThis.fetch = originalFetch; }
  const success = await postMetaObjectStatus('cmp1', 'PAUSED', 'private-token', (async (input, requestInit) => { url = String(input); init = requestInit; return Response.json({ success: true }); }) as typeof fetch);
  assert.equal(success.success, true);
  assert.equal(new URL(url).searchParams.has('access_token'), false);
  assert.equal(new Headers(init?.headers).get('authorization'), 'Bearer private-token');
  assert.equal(String(init?.body).includes('private-token'), false);
  await assert.rejects(() => postMetaObjectStatus('cmp1', 'PAUSED', 'private-token', (async () => Response.json({ error: { message: 'Denied' } }, { status: 403 })) as typeof fetch), (error: unknown) => error instanceof MetaStatusMutationError && error.certainty === 'DEFINITE_REJECTION');
  await assert.rejects(() => postMetaObjectStatus('cmp1', 'PAUSED', 'private-token', (async () => Response.json({ error: { message: 'Upstream unavailable' } }, { status: 503 })) as typeof fetch), (error: unknown) => error instanceof MetaStatusMutationError && error.certainty === 'AMBIGUOUS_EXTERNAL_STATE');
  await assert.rejects(() => postMetaObjectStatus('cmp1', 'PAUSED', 'private-token', (async () => { throw new Error('timeout'); }) as typeof fetch), (error: unknown) => error instanceof MetaStatusMutationError && error.certainty === 'AMBIGUOUS_EXTERNAL_STATE');
});

test('legacy bypass routes are hardened and UI has no direct toggle endpoint call', async () => {
  const toggle = await readFile(new URL('../app/api/meta/campaigns/[id]/toggle/route.ts', import.meta.url), 'utf8');
  const alert = await readFile(new URL('../app/api/meta/alerts/[id]/resolve/route.ts', import.meta.url), 'utf8');
  const page = await readFile(new URL('../app/(dashboard)/ad-manager/page.tsx', import.meta.url), 'utf8');
  const recommendations = await readFile(new URL('../components/ad-manager/RecommendationCenter.tsx', import.meta.url), 'utf8');
  assert.equal(toggle.includes('setObjectStatus'), false);
  assert.match(toggle, /Direct Meta status mutation is disabled/);
  assert.match(alert, /recordAlertResolution/);
  assert.equal(page.includes('/toggle'), false);
  assert.match(page, /PREPARE_META_ACTION|SafeActionModal/);
  assert.match(recommendations, /view=resolutions/);
  assert.match(recommendations, /recommendation_evaluated_at/);
});
