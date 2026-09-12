import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import {
  DEFAULT_OPTIMIZER_POLICY, SCALING_PROFILE_RULES, buildOptimizerInputSnapshot, evaluateAutoOptimizer, optimizerPolicyDigest,
  parseOptimizerPolicy, type OptimizerCampaignInput, type OptimizerPolicyConfig, type OptimizerPolicyRecord,
} from '../lib/auto-optimizer.ts';

const NOW = '2026-09-10T18:00:00.000Z';
function policy(overrides: Partial<OptimizerPolicyConfig> = {}): OptimizerPolicyRecord {
  const config = parseOptimizerPolicy({ ...DEFAULT_OPTIMIZER_POLICY, ...overrides });
  return { accountId: '99', version: 2, config, digest: optimizerPolicyDigest(config), actorUserId: 7, createdAt: NOW };
}
function campaign(overrides: Partial<OptimizerCampaignInput> = {}): OptimizerCampaignInput {
  return {
    campaignId: 'cmp1', campaignName: 'Campaign One', currentStatus: 'ACTIVE', currentDailyBudget: 100,
    currentSpend: 80, recommendationState: 'CONFIRMED_LOSER', recommendationActionKinds: ['REVIEW_PAUSE_CANDIDATE'],
    recommendationEvaluatedAt: '2026-09-10T17:30:00.000Z', recommendationFreshnessStale: false, recommendationBlockers: [],
    trackingStatus: 'HEALTHY', trackingScalingEligible: true, trackingSourceCollectedAt: '2026-09-10T17:00:00.000Z',
    economicsStatus: 'READY', mappingConfirmed: true, productId: 'product1', productKey: 'store1:product1',
    economicsCurrency: 'USD', spendEvidenceAvailable: true,
    exactAttributedOrders: 12, contributionProfit: -45, funnelDiagnosis: 'CHECKOUT_PROBLEM',
    funnelEvaluatedAt: '2026-09-10T17:15:00.000Z', creativeMatrixEvaluatedAt: '2026-09-10T17:20:00.000Z',
    explicitCreativeLabels: [], confirmedLoserDistinctDays: 2,
    ...overrides,
  };
}
function evaluate(config: Partial<OptimizerPolicyConfig>, item = campaign()) {
  return evaluateAutoOptimizer({ accountId: '99', datePreset: 'last_7d', policy: policy(config), campaigns: [item], evaluatedAt: NOW });
}

test('defaults are immutable fail-closed recommendation-only with no scheduler or mutation capability', () => {
  assert.deepEqual(DEFAULT_OPTIMIZER_POLICY, {
    schema: 'SELLORA_OPTIMIZER_POLICY_V1', mode: 'RECOMMENDATION_ONLY', killSwitchEngaged: true,
    autoAlertsEnabled: false, autoReplacementBriefsEnabled: false, approvedAutoPauseEnabled: false,
    accountSpendCap: null, productSpendCap: null, capCurrency: null, scalingProfile: 'CONSERVATIVE',
    maximumEvidenceAgeHours: 24, minimumConfirmedLoserDistinctDays: 2, minimumExactShopifyOrders: 10,
    backgroundSchedulerEnabled: false, automaticBudgetMutationAllowed: false, automaticMetaMutationAllowed: false,
  });
  assert.throws(() => parseOptimizerPolicy({ ...DEFAULT_OPTIMIZER_POLICY, automaticBudgetMutationAllowed: true }), /immutable false/);
  assert.throws(() => parseOptimizerPolicy({ ...DEFAULT_OPTIMIZER_POLICY, surprise: true }), /Unknown optimizer policy/);
  assert.throws(() => parseOptimizerPolicy({ ...DEFAULT_OPTIMIZER_POLICY, accountSpendCap: 100, capCurrency: null }), /capCurrency is required/);
  const result = evaluate({});
  assert.equal(result.decisions[0].kind, 'NO_ACTION');
  assert.ok(result.decisions[0].blockers.some(value => value.includes('RECOMMENDATION_ONLY')));
  assert.equal(result.externalWrites, false); assert.equal(result.schedulerStarted, false);
  assert.equal(result.budgetMutationAttempted, false); assert.equal(result.metaMutationAttempted, false);
});

test('missing, stale, zero, unhealthy, ambiguous, and conflicting evidence all block pause queueing', () => {
  const active = { mode: 'SHADOW' as const, killSwitchEngaged: false, approvedAutoPauseEnabled: true,
    accountSpendCap: 500, productSpendCap: 200, capCurrency: 'USD' };
  const cases: Array<[string, Partial<OptimizerCampaignInput>, RegExp]> = [
    ['stale recommendation', { recommendationFreshnessStale: true }, /recommendation evidence.*stale/i],
    ['missing tracking', { trackingStatus: null, trackingScalingEligible: false }, /Tracking is not/i],
    ['stale Shopify source', { trackingSourceCollectedAt: '2026-09-08T10:00:00.000Z' }, /source evidence.*stale/i],
    ['zero exact orders', { exactAttributedOrders: 0 }, /order sample/i],
    ['unreliable economics', { economicsStatus: 'ATTRIBUTION_INCOMPLETE' }, /exact reconciled Shopify/i],
    ['ambiguous hierarchy/status', { currentStatus: 'UNKNOWN' }, /authoritative campaign status/i],
    ['conflicting funnel', { funnelDiagnosis: 'TRACKING_PROBLEM' }, /diagnosis conflicts/i],
    ['missing mapping', { mappingConfirmed: false, productId: null }, /confirmed product mapping/i],
    ['insufficient distinct days', { confirmedLoserDistinctDays: 1 }, /distinct days/i],
    ['future recommendation', { recommendationEvaluatedAt: '2026-09-10T20:00:00.000Z' }, /recommendation evidence.*stale/i],
    ['future Shopify source', { trackingSourceCollectedAt: '2026-09-10T20:00:00.000Z' }, /source evidence.*stale/i],
    ['missing Meta spend evidence', { spendEvidenceAvailable: false }, /spend evidence is incomplete/i],
  ];
  for (const [name, patch, expected] of cases) {
    const result = evaluate(active, campaign(patch));
    const pause = result.decisions.find(item => item.campaignId === 'cmp1' && item.kind === 'QUEUE_PAUSE_CANDIDATE');
    assert.equal(pause, undefined, name);
    assert.match(result.decisions.find(item => item.kind === 'NO_ACTION')!.blockers.join(' '), expected, name);
  }
});

test('approved auto-pause can only create a local shadow queue candidate after every gate passes', () => {
  const result = evaluate({ mode: 'SHADOW', killSwitchEngaged: false, approvedAutoPauseEnabled: true,
    accountSpendCap: 500, productSpendCap: 200, capCurrency: 'USD' });
  const decision = result.decisions.find(item => item.kind === 'QUEUE_PAUSE_CANDIDATE')!;
  assert.equal(decision.eligible, true);
  assert.equal(decision.localOnly, true); assert.equal(decision.externalWrite, false);
  assert.equal(decision.requiresHumanApproval, true); assert.equal(decision.requiresFreshPhase8Review, true);
  assert.match(decision.rationale, /not permission.*execute/i);
  const killed = evaluate({ mode: 'SHADOW', killSwitchEngaged: true, approvedAutoPauseEnabled: true,
    accountSpendCap: 500, productSpendCap: 200, capCurrency: 'USD' });
  assert.ok(killed.decisions[0].blockers.some(value => /kill switch/i.test(value)));
});

test('account/product caps and cap currency fail closed', () => {
  const base = { mode: 'SHADOW' as const, killSwitchEngaged: false, approvedAutoPauseEnabled: true,
    accountSpendCap: 500, productSpendCap: 200, capCurrency: 'USD' };
  assert.match(evaluate({ ...base, accountSpendCap: null }).decisions[0].blockers.join(' '), /caps are not fully configured/i);
  assert.match(evaluate({ ...base, accountSpendCap: 50 }).decisions[0].blockers.join(' '), /account spend exceeds/i);
  assert.match(evaluate({ ...base, productSpendCap: 50 }).decisions[0].blockers.join(' '), /aggregated product spend exceeds/i);
  assert.match(evaluate(base, campaign({ economicsCurrency: 'EUR' })).decisions[0].blockers.join(' '), /currency does not match/i);
});

test('product caps aggregate all mapped campaigns and uncertain mappings fail closed', () => {
  const active = policy({ mode: 'SHADOW', killSwitchEngaged: false, approvedAutoPauseEnabled: true,
    accountSpendCap: 500, productSpendCap: 100, capCurrency: 'USD' });
  const grouped = evaluateAutoOptimizer({ accountId: '99', datePreset: 'last_7d', policy: active,
    campaigns: [campaign({ campaignId: 'cmp1', currentSpend: 60 }), campaign({ campaignId: 'cmp2', currentSpend: 60 })], evaluatedAt: NOW });
  assert.equal(grouped.decisions.some(item => item.kind === 'QUEUE_PAUSE_CANDIDATE'), false);
  assert.match(grouped.decisions[0].blockers.join(' '), /aggregated product spend exceeds/i);

  const uncertain = evaluateAutoOptimizer({ accountId: '99', datePreset: 'last_7d', policy: active,
    campaigns: [campaign(), campaign({ campaignId: 'cmp2', recommendationState: 'WATCH', recommendationActionKinds: [],
      mappingConfirmed: false, productId: null, productKey: null })], evaluatedAt: NOW });
  assert.equal(uncertain.decisions.some(item => item.kind === 'QUEUE_PAUSE_CANDIDATE'), false);
  assert.match(uncertain.decisions.find(item => item.campaignId === 'cmp1')!.blockers.join(' '), /product-level spend evidence is incomplete/i);
});

test('automatic alerts and replacement briefs are local, idempotent, explicit-label-only artifacts', () => {
  const config = { mode: 'SHADOW' as const, killSwitchEngaged: false, autoAlertsEnabled: true, autoReplacementBriefsEnabled: true };
  const input = campaign({ recommendationState: 'LIKELY_LOSER', confirmedLoserDistinctDays: 0,
    explicitCreativeLabels: [{ adId: 'ad1', angle: 'Manual demo', format: 'UGC', state: 'LAGGING_SIGNAL' }] });
  const first = evaluate(config, input); const second = evaluate(config, input);
  assert.deepEqual(first, second);
  const alert = first.decisions.find(item => item.kind === 'LOCAL_ALERT')!;
  const brief = first.decisions.find(item => item.kind === 'LOCAL_REPLACEMENT_BRIEF')!;
  assert.equal(alert.artifact?.boundary, 'LOCAL ONLY'); assert.equal(alert.externalWrite, false);
  assert.equal(brief.artifact?.boundary, 'NO AD CREATED/PUBLISHED');
  assert.ok(brief.artifact?.lines.some(value => value.includes('Manual demo')));
  assert.ok(brief.artifact?.todos.some(value => value.includes('manual hook')));
  assert.equal(JSON.stringify(brief).includes('infer it from text or imagery'), true);
  const stale = evaluate(config, { ...input, recommendationFreshnessStale: true });
  assert.equal(stale.decisions.some(item => item.kind === 'LOCAL_ALERT' || item.kind === 'LOCAL_REPLACEMENT_BRIEF'), false);
  const staleCreative = evaluate(config, { ...input, creativeMatrixEvaluatedAt: '2026-09-08T10:00:00.000Z' });
  assert.equal(staleCreative.decisions.some(item => item.kind === 'LOCAL_REPLACEMENT_BRIEF'), false);
});

test('all scaling profiles only calculate bounded approval-required proposals and never mutate budget', () => {
  for (const scalingProfile of ['CONSERVATIVE', 'NORMAL', 'AGGRESSIVE'] as const) {
    const winner = campaign({ recommendationState: 'CONFIRMED_WINNER', recommendationActionKinds: ['REQUEST_SCALE_APPROVAL'],
      exactAttributedOrders: 15, contributionProfit: 200, confirmedLoserDistinctDays: 0 });
    const result = evaluate({ scalingProfile }, winner);
    const proposal = result.decisions.find(item => item.kind === 'SCALE_PROPOSAL_REQUIRES_APPROVAL')!;
    assert.equal(proposal.requiresHumanApproval, true); assert.equal(proposal.externalWrite, false);
    assert.equal(proposal.proposal?.proposedPercent, SCALING_PROFILE_RULES[scalingProfile].proposedPercent);
    assert.equal(proposal.proposal?.boundary, 'PROPOSAL ONLY · NO BUDGET MUTATION');
    assert.equal(result.budgetMutationAttempted, false);
  }
  const staleWinner = campaign({ recommendationState: 'CONFIRMED_WINNER', recommendationActionKinds: ['REQUEST_SCALE_APPROVAL'],
    exactAttributedOrders: 15, contributionProfit: 200, confirmedLoserDistinctDays: 0,
    recommendationEvaluatedAt: '2026-09-08T10:00:00.000Z' });
  const blocked = evaluate({ scalingProfile: 'CONSERVATIVE' }, staleWinner)
    .decisions.find(item => item.kind === 'SCALE_PROPOSAL_REQUIRES_APPROVAL')!;
  assert.equal(blocked.eligible, false);
  assert.match(blocked.blockers.join(' '), /recommendation evidence.*stale/i);
});

test('lazy additive persistence versions policy, freezes evaluations, queues once, and appends audit', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sellora-optimizer-'));
  const previous = process.env.TURSO_DATABASE_URL;
  process.env.TURSO_DATABASE_URL = `file:${join(directory, 'test.db')}`;
  try {
    const db = await import(`../lib/db.ts?optimizer-db=${Date.now()}`);
    const store = await import('../lib/auto-optimizer-store.ts');
    await store.bootstrapAutoOptimizerSchema(db.execute);
    await store.bootstrapAutoOptimizerSchema(db.execute);
    const initial = await store.ensureDefaultOptimizerPolicy('99', db.execute);
    assert.equal(initial.config.killSwitchEngaged, true); assert.equal(initial.config.mode, 'RECOMMENDATION_ONLY');
    const activePolicy = policy({ mode: 'SHADOW', killSwitchEngaged: false, approvedAutoPauseEnabled: true,
      autoAlertsEnabled: true, autoReplacementBriefsEnabled: true, accountSpendCap: 500, productSpendCap: 200, capCurrency: 'USD' });
    const savedPolicy = await store.saveOptimizerPolicy({ accountId: '99', requestKey: 'optimizer-policy-request-001', requestKind: 'UPDATE_POLICY',
      config: activePolicy.config, expectedPolicyVersion: initial.version, expectedPolicyDigest: initial.digest,
      actorUserId: 7, now: NOW }, db.execute, db.executeBatch);
    assert.equal(savedPolicy.created, true); assert.equal(savedPolicy.policy.version, 2);
    const replayPolicy = await store.saveOptimizerPolicy({ accountId: '99', requestKey: 'optimizer-policy-request-001', requestKind: 'UPDATE_POLICY',
      config: activePolicy.config, expectedPolicyVersion: initial.version, expectedPolicyDigest: initial.digest,
      actorUserId: 7, now: NOW }, db.execute, db.executeBatch);
    assert.equal(replayPolicy.created, false); assert.equal(replayPolicy.policy.version, 2);
    await assert.rejects(() => store.saveOptimizerPolicy({ accountId: '99', requestKey: 'optimizer-policy-request-001', requestKind: 'UPDATE_POLICY',
      config: { ...activePolicy.config, scalingProfile: 'NORMAL' }, expectedPolicyVersion: initial.version,
      expectedPolicyDigest: initial.digest, actorUserId: 7 }, db.execute, db.executeBatch), /different optimizer configuration/);
    await assert.rejects(() => store.saveOptimizerPolicy({ accountId: '99', requestKey: 'optimizer-policy-request-002', requestKind: 'UPDATE_POLICY',
      config: { ...activePolicy.config, scalingProfile: 'NORMAL' }, expectedPolicyVersion: initial.version,
      expectedPolicyDigest: initial.digest, actorUserId: 7 }, db.execute, db.executeBatch), /policy is stale/i);

    const result = evaluateAutoOptimizer({ accountId: '99', datePreset: 'last_7d', policy: savedPolicy.policy,
      campaigns: [campaign()], evaluatedAt: NOW });
    const snapshot = buildOptimizerInputSnapshot({ accountId: '99', datePreset: 'last_7d', policy: savedPolicy.policy,
      campaigns: [campaign()], evaluatedAt: NOW });
    const saved = await store.saveOptimizerEvaluation({ requestKey: 'optimizer-evaluation-request-001', evaluation: result,
      immutableSnapshot: snapshot, actorUserId: 7 }, db.execute, db.executeBatch);
    assert.equal(saved.created, true);
    const replay = await store.saveOptimizerEvaluation({ requestKey: 'optimizer-evaluation-request-001', evaluation: result,
      immutableSnapshot: snapshot, actorUserId: 7 }, db.execute, db.executeBatch);
    assert.equal(replay.created, false); assert.equal(replay.record.id, saved.record.id);
    const later = '2026-09-10T18:01:00.000Z';
    const laterResult = evaluateAutoOptimizer({ accountId: '99', datePreset: 'last_7d', policy: savedPolicy.policy,
      campaigns: [campaign()], evaluatedAt: later });
    const laterSnapshot = buildOptimizerInputSnapshot({ accountId: '99', datePreset: 'last_7d', policy: savedPolicy.policy,
      campaigns: [campaign()], evaluatedAt: later });
    await store.saveOptimizerEvaluation({ requestKey: 'optimizer-evaluation-request-002', evaluation: laterResult,
      immutableSnapshot: laterSnapshot, actorUserId: 7 }, db.execute, db.executeBatch);
    const queue = await store.listOptimizerQueue('99', 50, db.execute);
    const artifacts = await store.listOptimizerArtifacts('99', 50, db.execute);
    assert.equal(queue.length, 1); assert.equal(queue[0].executionAllowed, false); assert.equal(queue[0].requiresFreshPhase8Review, true);
    assert.equal(artifacts.length, 2); assert.ok(artifacts.every(item => !JSON.stringify(item).includes('token')));
    const audit = await store.listOptimizerAudit('99', 50, db.execute);
    assert.deepEqual(audit.map(item => item.eventType), ['EVALUATION_RECORDED', 'EVALUATION_RECORDED', 'POLICY_CHANGED']);
    const rows = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'meta_optimizer_%'");
    assert.equal(rows.rows.length, 7);
    const immutable = await db.execute('SELECT immutable_snapshot_json FROM meta_optimizer_evaluation_runs WHERE request_key = ?', ['optimizer-evaluation-request-001']);
    assert.deepEqual(JSON.parse(String(immutable.rows[0].immutable_snapshot_json)), snapshot);
    await assert.rejects(() => store.saveOptimizerEvaluation({ requestKey: 'optimizer-evaluation-request-bad', evaluation: result,
      immutableSnapshot: { ...snapshot, evaluatedAt: '2026-09-10T19:00:00.000Z' }, actorUserId: 7 }, db.execute, db.executeBatch), /does not match/i);
  } finally {
    if (previous === undefined) delete process.env.TURSO_DATABASE_URL; else process.env.TURSO_DATABASE_URL = previous;
    await rm(directory, { recursive: true, force: true });
  }
});

test('API and UI preserve auth, RBAC, secret, scheduler, and legacy safety boundaries', async () => {
  const route = await readFile(new URL('../app/api/meta/auto-optimizer/route.ts', import.meta.url), 'utf8');
  const engine = await readFile(new URL('../lib/auto-optimizer.ts', import.meta.url), 'utf8');
  const ui = await readFile(new URL('../components/ad-manager/AutoOptimizerCenter.tsx', import.meta.url), 'utf8');
  const page = await readFile(new URL('../app/(dashboard)/ad-manager/page.tsx', import.meta.url), 'utf8');
  const legacy = await readFile(new URL('../app/api/meta/campaigns/[id]/toggle/route.ts', import.meta.url), 'utf8');
  const legacyRules = await readFile(new URL('../app/api/meta/rules/run/route.ts', import.meta.url), 'utf8');
  assert.match(route, /getSession/); assert.match(route, /adminOnly\(session\.role\)/);
  assert.match(route, /Unauthorized/); assert.match(route, /assertExactKeys/);
  assert.equal(route.includes('postMetaObjectStatus'), false); assert.equal(engine.includes('postMetaObjectStatus'), false);
  assert.equal(route.includes('setInterval'), false); assert.equal(route.includes('setTimeout'), false);
  assert.match(route, /externalWrite: false/); assert.match(ui, /No scheduler, live Meta mutation, auto-scale, budget change/);
  assert.match(ui, /DISENGAGE_GLOBAL_KILL_SWITCH/); assert.match(ui, /ENABLE_APPROVED_AUTO_PAUSE/);
  assert.match(legacy, /Direct Meta status mutation is disabled/);
  assert.match(legacyRules, /getSession/); assert.match(legacyRules, /status: 409/);
  assert.match(legacyRules, /LEGACY_META_ONLY_RULES_DISABLED/); assert.match(legacyRules, /externalWrite: false/);
  assert.equal(legacyRules.includes('getCampaigns'), false); assert.equal(legacyRules.includes('INSERT INTO ad_alerts'), false);
  assert.equal(legacyRules.includes('roas <'), false); assert.equal(legacyRules.includes('freq >'), false);
  assert.equal(page.includes("fetch('/api/meta/rules/run'"), false); assert.equal(page.includes('Run Rule Check'), false);
  assert.match(page, /Meta-only threshold generation is disabled/);
  assert.equal(JSON.stringify(evaluate({})).includes('private-token'), false);
});
