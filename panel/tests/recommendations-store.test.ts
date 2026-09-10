import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import type { RecommendationEvaluation } from '../lib/recommendations.ts';

const policy = { mode: 'RECOMMENDATION_ONLY' as const, actionTaken: false as const, campaignMutationAllowed: false as const,
  spendingActionAllowed: false as const, automaticPauseAllowed: false as const, automaticScaleAllowed: false as const };
function sample(evaluatedAt: string, state: 'POTENTIAL_WINNER' | 'CONFIRMED_WINNER' = 'POTENTIAL_WINNER'): RecommendationEvaluation {
  const campaign = {
    campaignId: 'cmp-1', campaignName: 'Campaign One', state,
    confidence: { level: 'MEDIUM' as const, evidenceScore: 88 },
    sampleSufficiency: { sufficient: true, purchases: 6, required: 5, basis: 'Shopify purchases' }, evidence: [],
    reasons: ['Positive exact economics.'], blockers: [], recommendedActions: [], priority: 'MEDIUM' as const,
    evaluatedAt, period: { preset: 'last_7d' as const, start: '2026-09-04', end: '2026-09-10' },
    freshness: { hours: 1, stale: false, sourceCollectedAt: '2026-09-10T11:00:00.000Z' },
    safeToScale: false, automationPolicy: policy,
  };
  return {
    accountId: 'act-1', account: { state, campaignCounts: { NOT_ENOUGH_DATA: 0, WATCH: 0, LIKELY_LOSER: 0,
      CONFIRMED_LOSER: 0, POTENTIAL_WINNER: state === 'POTENTIAL_WINNER' ? 1 : 0,
      CONFIRMED_WINNER: state === 'CONFIRMED_WINNER' ? 1 : 0 }, campaignTotal: 1, evaluatedAt,
      period: campaign.period, automationPolicy: policy },
    campaigns: [campaign], dailyActions: [], evaluatedAt, datePreset: 'last_7d', automationPolicy: policy,
  };
}

test('lazy recommendation schema is additive/idempotent and account/campaign history round-trips without same-day inflation', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sellora-recommendations-'));
  const previous = process.env.TURSO_DATABASE_URL;
  process.env.TURSO_DATABASE_URL = `file:${join(directory, 'test.db')}`;
  try {
    const db = await import(`../lib/db.ts?recommendation-db=${Date.now()}`);
    const store = await import(`../lib/recommendations-store.ts?recommendation-store=${Date.now()}`);
    await store.bootstrapRecommendationSchema(db.execute);
    await store.bootstrapRecommendationSchema(db.execute);
    const table = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='meta_recommendation_snapshots'");
    assert.equal(table.rows.length, 1);
    const indexes = await db.execute("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='meta_recommendation_snapshots'");
    const names = indexes.rows.map((row: Record<string, unknown>) => String(row.name));
    assert.ok(names.includes('idx_recommendations_current'));
    assert.ok(names.includes('idx_recommendations_history'));

    await store.saveRecommendationEvaluation(sample('2026-09-09T12:00:00.000Z'), { 'cmp-1': 100 }, db.execute);
    await store.saveRecommendationEvaluation(sample('2026-09-10T08:00:00.000Z'), { 'cmp-1': 150 }, db.execute);
    await store.saveRecommendationEvaluation(sample('2026-09-10T12:00:00.000Z', 'CONFIRMED_WINNER'), { 'cmp-1': 175 }, db.execute);

    const current = await store.loadCurrentRecommendations('act-1', 'last_7d', db.execute);
    assert.equal(current.account?.account.state, 'CONFIRMED_WINNER');
    assert.equal(current.campaigns[0].state, 'CONFIRMED_WINNER');
    const accountHistory = await store.loadRecommendationHistory('act-1', 'last_7d', { limit: 30 }, db.execute);
    assert.equal(accountHistory.length, 2);
    const campaignHistory = await store.loadRecommendationHistory('act-1', 'last_7d', { campaignId: 'cmp-1', limit: 30 }, db.execute);
    assert.equal(campaignHistory.length, 2);
    const prior = await store.loadPriorCampaignEvidence('act-1', 'last_7d', ['cmp-1'], '2026-09-10', db.execute);
    assert.equal(prior['cmp-1'].length, 1);
    assert.equal(prior['cmp-1'][0].snapshotDate, '2026-09-09');
    assert.equal(prior['cmp-1'][0].contributionProfit, 100);
  } finally {
    if (previous === undefined) delete process.env.TURSO_DATABASE_URL; else process.env.TURSO_DATABASE_URL = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
