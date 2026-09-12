import assert from 'node:assert/strict';
import test from 'node:test';
import type { CampaignEconomicsResult } from '../lib/economics.ts';
import type { FunnelDiagnosisResult } from '../lib/funnel-diagnosis.ts';
import type { EnrichedCampaign } from '../lib/meta-ads.ts';
import {
  RECOMMENDATION_THRESHOLDS, evaluateCampaignRecommendation, evaluateRecommendations,
  sortDailyActions, type CampaignCreativeContext, type PriorCampaignEvidence,
} from '../lib/recommendations.ts';
import type { TrackingHealthSnapshot } from '../lib/tracking-health.ts';

const evaluatedAt = '2026-09-10T12:00:00.000Z';
const campaign: EnrichedCampaign = {
  id: 'cmp-1', name: 'Campaign One', status: 'ACTIVE', objective: 'OUTCOME_SALES', daily_budget: '50.00',
  spend: '120.00', impressions: 5000, reach: 4000, clicks: 150, link_clicks: 120, outbound_clicks: 100,
  ctr: '3.00', outbound_ctr: '2.00', cpc: '0.80', cpm: '24.00', frequency: '1.25',
  landing_page_views: 80, add_to_cart: 16, initiate_checkout: 12, purchases: 6,
  purchase_value: '600.00', cpa: '20.00', roas: '5.00', aov: '100.00',
  date_start: '2026-09-04', date_stop: '2026-09-10',
};
const tracking: TrackingHealthSnapshot = {
  status: 'HEALTHY', diagnosisEligible: true, scalingEligible: true, reasons: [], checks: [],
  periodStart: '2026-09-04', periodEnd: '2026-09-10', checkedAt: evaluatedAt,
  sourceCollectedAt: '2026-09-10T11:00:00.000Z', freshnessHours: 1, source: 'meta_shopify_read_only',
  totals: { impressions: 5000, landingPageViews: 80, addToCart: 16, initiateCheckout: 12,
    purchases: 6, purchaseValue: 600, currency: 'USD', shopifyOrders: 6, shopifyNetRevenue: 600,
    shopifyRefunds: 0, shopifyCancellations: 0 },
};
function economics(purchases = 6, profit = 150): CampaignEconomicsResult {
  return {
    status: 'READY', safe_to_scale: profit > 0, tracking_health: 'HEALTHY', reasons: [], mapping: {
      account_id: 'act-1', campaign_id: 'cmp-1', campaign_name: 'Campaign One', store_id: 1,
      product_id: 'p1', variant_id: '', product_title: 'Product', match_method: 'manual', confirmed: true,
    },
    projected: { complete: true, missing_fields: [], expected_net_revenue: 100, variable_cost_before_ads: 55,
      contribution_before_ads: 45, break_even_cpa: 45, target_cpa: 30, break_even_roas: 2.22, target_roas: 3.33 },
    shopify: { attributed_orders: purchases, attributed_units: purchases, gross_revenue: purchases * 100,
      discounts: 0, refunds: 0, net_revenue: purchases * 100, unattributed_product_orders: 0 },
    meta: { purchases, purchase_value: purchases * 100, spend: 120 },
    reconciliation: { purchase_difference: 0, revenue_difference: 0, purchase_match_rate: 1 },
    actual: { product_and_fulfillment_cost: 200, payment_cost: 20, refund_reserve: 10,
      contribution_before_ads: 350, contribution_profit: profit, margin_percent: profit / (purchases || 1),
      actual_cpa: purchases ? 120 / purchases : null, actual_roas: 5 },
  };
}
const diagnosis: FunnelDiagnosisResult = {
  scope: { level: 'campaign', id: 'cmp-1', name: 'Campaign One' }, primaryDiagnosis: 'HEALTHY_FUNNEL', severity: 'INFO', confidence: 'MEDIUM',
  metrics: { linkCtr: .024, outboundCtr: .02, creativeCtr: .02, creativeCtrSource: 'outbound_clicks',
    clickToLandingPageViewRate: .8, landingPageViewToAddToCartRate: .2, addToCartToCheckoutRate: .75,
    checkoutToPurchaseRate: .5, cpa: 20, roas: 5 }, evidence: [], reasons: ['Healthy measured funnel.'], recommendations: ['Monitor.'],
  evaluatedAt, period: { preset: 'last_7d', start: '2026-09-04', end: '2026-09-10', sourceCollectedAt: tracking.sourceCollectedAt },
  freshness: { hours: 1, stale: false }, automationPolicy: { mode: 'ADVICE_ONLY', actionTaken: false, campaignMutationAllowed: false, spendingActionAllowed: false },
};
const creative: CampaignCreativeContext = { total: 2, unlabeled: 0, leading: 1, lagging: 1, reasons: [] };
function recommend(input: {
  campaign?: Partial<EnrichedCampaign>; tracking?: TrackingHealthSnapshot | null; economics?: CampaignEconomicsResult | null;
  diagnosis?: FunnelDiagnosisResult | null; creative?: CampaignCreativeContext; prior?: PriorCampaignEvidence[];
} = {}) {
  return evaluateCampaignRecommendation({ campaign: { ...campaign, ...input.campaign }, datePreset: 'last_7d',
    tracking: input.tracking === undefined ? tracking : input.tracking,
    economics: input.economics === undefined ? economics() : input.economics,
    diagnosis: input.diagnosis === undefined ? diagnosis : input.diagnosis,
    creative: input.creative ?? creative, prior: input.prior, evaluatedAt });
}

test('state constants cover all six states through deterministic scenarios', () => {
  const priorPositive: PriorCampaignEvidence[] = [{ snapshotDate: '2026-09-09', state: 'POTENTIAL_WINNER', contributionProfit: 100, purchases: 6 }];
  const cases = [
    recommend({ campaign: { spend: '0.00', impressions: 0, purchases: 0 } }),
    recommend({ economics: economics(2, 20) }),
    recommend({ economics: economics(5, -1) }),
    recommend({ economics: economics(10, -50), prior: [{ snapshotDate: '2026-09-09', state: 'LIKELY_LOSER', contributionProfit: -10, purchases: 5 }] }),
    recommend(),
    recommend({ economics: economics(10, 300), prior: priorPositive }),
  ];
  assert.deepEqual(cases.map(item => item.state), ['NOT_ENOUGH_DATA', 'WATCH', 'LIKELY_LOSER', 'CONFIRMED_LOSER', 'POTENTIAL_WINNER', 'CONFIRMED_WINNER']);
});

test('winner purchase threshold is inclusive and conservative', () => {
  const threshold = RECOMMENDATION_THRESHOLDS.purchases.potentialWinner;
  assert.equal(recommend({ economics: economics(threshold - 1, 10) }).state, 'WATCH');
  assert.equal(recommend({ economics: economics(threshold, 10) }).state, 'POTENTIAL_WINNER');
});

test('no delivery never fabricates a performance verdict', () => {
  const result = recommend({ campaign: { spend: '0.00', impressions: 0 }, economics: economics(0, 0) });
  assert.equal(result.state, 'NOT_ENOUGH_DATA');
  assert.equal(result.recommendedActions[0].kind, 'COLLECT_DATA');
});

test('missing mapping, costs, and attribution are blockers rather than losers', () => {
  for (const status of ['NOT_LINKED', 'COST_DATA_INCOMPLETE', 'ATTRIBUTION_INCOMPLETE'] as const) {
    const value = economics(); value.status = status; value.safe_to_scale = false;
    const result = recommend({ economics: value });
    assert.equal(result.state, 'NOT_ENOUGH_DATA');
    assert.equal(result.recommendedActions[0].kind, 'COMPLETE_ECONOMICS');
    assert.ok(result.blockers.length > 0);
  }
});

test('stale and incomplete tracking cannot become winner or loser', () => {
  const stale = { ...tracking, sourceCollectedAt: '2026-09-08T00:00:00.000Z', freshnessHours: 60 };
  assert.equal(recommend({ tracking: stale, economics: economics(20, -500) }).state, 'NOT_ENOUGH_DATA');
  assert.equal(recommend({ tracking: { ...tracking, status: 'NOT_ENOUGH_DATA', scalingEligible: false }, economics: economics(20, 500) }).state, 'NOT_ENOUGH_DATA');
});

test('tracking WARNING and CRITICAL override strong positive and negative performance', () => {
  for (const status of ['WARNING', 'CRITICAL'] as const) {
    const result = recommend({ tracking: { ...tracking, status, scalingEligible: false, reasons: ['Untrusted events.'] }, economics: economics(20, status === 'WARNING' ? 500 : -500) });
    assert.equal(result.state, 'WATCH');
    assert.equal(result.priority, 'CRITICAL');
    assert.equal(result.recommendedActions[0].kind, 'FIX_TRACKING');
  }
});

test('positive and negative outcomes use Shopify contribution profit, not Meta ROAS', () => {
  assert.equal(recommend({ campaign: { roas: '10.00' }, economics: economics(5, -1) }).state, 'LIKELY_LOSER');
  assert.equal(recommend({ campaign: { roas: '0.20' }, economics: economics(5, 1) }).state, 'POTENTIAL_WINNER');
});

test('spend without purchase is relative to explicit target CPA at exact boundaries', () => {
  const value = economics(0, 0); value.safe_to_scale = false;
  value.projected!.target_cpa = 30;
  assert.equal(recommend({ campaign: { spend: '44.99' }, economics: value }).state, 'WATCH');
  const likely = recommend({ campaign: { spend: '45.00' }, economics: value });
  assert.equal(likely.state, 'LIKELY_LOSER');
  assert.match(likely.reasons[0], /1\.50×/);
  const noTarget = economics(0, 0); noTarget.projected!.target_cpa = null; noTarget.projected!.break_even_cpa = null;
  assert.equal(recommend({ campaign: { spend: '9999.00' }, economics: noTarget }).state, 'WATCH');
});

test('confirmed spend-without-purchase requires prior-day negative evidence', () => {
  const value = economics(0, -75); value.safe_to_scale = false;
  assert.equal(recommend({ campaign: { spend: '75.00' }, economics: value }).state, 'LIKELY_LOSER');
  assert.equal(recommend({ campaign: { spend: '75.00' }, economics: value, prior: [{ snapshotDate: '2026-09-09', state: 'LIKELY_LOSER', contributionProfit: -10, purchases: 0 }] }).state, 'CONFIRMED_LOSER');
});

test('confirmed winner needs a distinct prior day and same-day evidence does not inflate stability', () => {
  const strong = economics(10, 300);
  assert.equal(recommend({ economics: strong }).state, 'POTENTIAL_WINNER');
  assert.equal(recommend({ economics: strong, prior: [{ snapshotDate: '2026-09-10', state: 'POTENTIAL_WINNER', contributionProfit: 100, purchases: 6 }] }).state, 'POTENTIAL_WINNER');
  assert.equal(recommend({ economics: strong, prior: [{ snapshotDate: '2026-09-09', state: 'POTENTIAL_WINNER', contributionProfit: 100, purchases: 6 }] }).state, 'CONFIRMED_WINNER');
});

test('critical funnel contradiction blocks winner and maps bottleneck advice', () => {
  const conflict = { ...diagnosis, primaryDiagnosis: 'ECONOMICS_PROBLEM' as const, severity: 'CRITICAL' as const };
  assert.equal(recommend({ diagnosis: conflict, economics: economics(10, 300), prior: [{ snapshotDate: '2026-09-09', state: 'POTENTIAL_WINNER', contributionProfit: 100, purchases: 6 }] }).state, 'WATCH');
  const checkout = { ...diagnosis, primaryDiagnosis: 'CHECKOUT_PROBLEM' as const, severity: 'WARNING' as const };
  const result = recommend({ diagnosis: checkout, economics: economics(2, 10) });
  assert.equal(result.recommendedActions[0].kind, 'FIX_CHECKOUT');
});

test('creative evidence informs supporting actions but cannot bypass economics', () => {
  const incomplete = economics(20, 500); incomplete.status = 'ATTRIBUTION_INCOMPLETE'; incomplete.safe_to_scale = false;
  const result = recommend({ economics: incomplete, creative: { total: 3, unlabeled: 1, leading: 2, lagging: 1, reasons: [] } });
  assert.equal(result.state, 'NOT_ENOUGH_DATA');
  assert.equal(result.recommendedActions[0].kind, 'COMPLETE_ECONOMICS');
  assert.ok(result.recommendedActions.some(item => item.kind === 'COMPLETE_CREATIVE_LABELS'));
});

test('request-scale appears only when every safe gate passes', () => {
  const prior = [{ snapshotDate: '2026-09-09', state: 'POTENTIAL_WINNER' as const, contributionProfit: 100, purchases: 6 }];
  const passing = recommend({ economics: economics(10, 300), prior });
  assert.equal(passing.recommendedActions[0].kind, 'REQUEST_SCALE_APPROVAL');
  assert.equal(passing.recommendedActions[0].requiresApproval, true);
  assert.equal(passing.safeToScale, true);
  const blockedEconomics = economics(10, 300); blockedEconomics.safe_to_scale = false;
  const blocked = recommend({ economics: blockedEconomics, prior });
  assert.ok(blocked.recommendedActions.every(item => item.kind !== 'REQUEST_SCALE_APPROVAL'));
  assert.equal(blocked.safeToScale, false);
});

test('loser advice is review-only and always requires human approval', () => {
  const result = recommend({ economics: economics(5, -10) });
  assert.equal(result.recommendedActions[0].kind, 'REVIEW_PAUSE_CANDIDATE');
  assert.equal(result.recommendedActions[0].requiresApproval, true);
  assert.equal(result.automationPolicy.automaticPauseAllowed, false);
});

test('daily actions are deduped and deterministically sorted', () => {
  const first = recommend({ economics: economics(5, -1) }).recommendedActions[0];
  const second = { ...first, priority: 'LOW' as const, primary: false };
  const other = { ...first, id: 'cmp-2:FIX_TRACKING', campaignId: 'cmp-2', campaignName: 'Alpha', kind: 'FIX_TRACKING' as const, priority: 'CRITICAL' as const };
  const sorted = sortDailyActions([second, other, first]);
  assert.equal(sorted.length, 2);
  assert.equal(sorted[0].kind, 'FIX_TRACKING');
  assert.equal(sorted[1].priority, 'HIGH');
});

test('zero-campaign account is NOT_ENOUGH_DATA with empty action list', () => {
  const result = evaluateRecommendations({ accountId: 'act-1', datePreset: 'last_7d', campaigns: [], tracking,
    economics: {}, diagnoses: [], creativeMatrix: null, evaluatedAt });
  assert.equal(result.account.state, 'NOT_ENOUGH_DATA');
  assert.equal(result.account.campaignTotal, 0);
  assert.deepEqual(result.campaigns, []);
  assert.deepEqual(result.dailyActions, []);
});

test('evaluation is deterministic and the no-action policy is immutable', () => {
  const first = recommend();
  const second = recommend();
  assert.deepEqual(first, second);
  assert.equal(Object.isFrozen(first.automationPolicy), true);
  assert.deepEqual(first.automationPolicy, {
    mode: 'RECOMMENDATION_ONLY', actionTaken: false, campaignMutationAllowed: false,
    spendingActionAllowed: false, automaticPauseAllowed: false, automaticScaleAllowed: false,
  });
});
