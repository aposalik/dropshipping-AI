import assert from 'node:assert/strict';
import test from 'node:test';
import {
  FUNNEL_DIAGNOSIS_THRESHOLDS,
  evaluateFunnelDiagnosis,
  evaluateFunnelDiagnosisSet,
  type FunnelDiagnosisInput,
} from '../lib/funnel-diagnosis.ts';
import { evaluateTrackingHealth } from '../lib/tracking-health.ts';

const healthyMetrics = {
  spend: 200,
  impressions: 5000,
  linkClicks: 100,
  outboundClicks: 100,
  landingPageViews: 80,
  addToCart: 12,
  initiateCheckout: 6,
  purchases: 3,
  purchaseValue: 600,
};

const base: FunnelDiagnosisInput = {
  scope: { level: 'campaign', id: 'cmp-1', name: 'Campaign One' },
  period: { preset: 'last_7d', start: '2026-09-01', end: '2026-09-07', sourceCollectedAt: '2026-09-07T23:00:00.000Z' },
  evaluatedAt: '2026-09-08T00:00:00.000Z',
  tracking: { status: 'HEALTHY', diagnosisEligible: true, checkedAt: '2026-09-07T23:30:00.000Z', reasons: [] },
  metrics: healthyMetrics,
  economics: {
    status: 'READY',
    attributionReliable: true,
    attributedOrders: 6,
    contributionProfit: 100,
    targetCpa: 40,
    actualCpa: 30,
    actualRoas: 3,
  },
};

const diagnose = (patch: Partial<FunnelDiagnosisInput> = {}) => evaluateFunnelDiagnosis({
  ...base,
  ...patch,
  scope: { ...base.scope, ...patch.scope },
  period: { ...base.period, ...patch.period },
  tracking: { ...base.tracking, ...patch.tracking },
  metrics: { ...base.metrics, ...patch.metrics },
  economics: patch.economics === null ? null : { ...base.economics!, ...patch.economics },
});

test('zero delivery is NOT_ENOUGH_DATA and never assumes failure', () => {
  const result = diagnose({ metrics: { ...healthyMetrics, spend: 0, impressions: 0, linkClicks: 0, outboundClicks: 0, landingPageViews: 0, addToCart: 0, initiateCheckout: 0, purchases: 0, purchaseValue: 0 } });
  assert.equal(result.primaryDiagnosis, 'NOT_ENOUGH_DATA');
  assert.equal(result.severity, 'INFO');
  assert.match(result.reasons[0], /No delivery/i);
  assert.ok(result.recommendations.every(item => !/fix|replace|pause/i.test(item)));
  assert.equal(result.automationPolicy.actionTaken, false);
});

test('an account with zero campaigns returns one NOT_ENOUGH_DATA account result and no campaign failures', () => {
  const tracking = evaluateTrackingHealth({
    periodStart: '2026-09-01', periodEnd: '2026-09-07', checkedAt: base.evaluatedAt,
    sourceCollectedAt: base.period.sourceCollectedAt, metaReachable: true, pixelConfigured: null,
    meta: { impressions: 0, landingPageViews: 0, addToCart: 0, initiateCheckout: 0, purchases: 0, purchaseValue: 0, currency: 'USD' },
    shopify: { orders: 0, netRevenue: 0, currency: 'USD', refunds: 0, cancellations: 0, sourceComplete: true },
  });
  const result = evaluateFunnelDiagnosisSet({ accountId: 'act-1', datePreset: 'last_7d', campaigns: [], tracking, economics: {}, evaluatedAt: base.evaluatedAt });
  assert.equal(result.account.primaryDiagnosis, 'NOT_ENOUGH_DATA');
  assert.deepEqual(result.campaigns, []);
  assert.match(result.account.reasons[0], /No delivery/i);
});

test('low sample refuses to guess', () => {
  const result = diagnose({ metrics: { ...healthyMetrics, impressions: FUNNEL_DIAGNOSIS_THRESHOLDS.creative.minimumImpressions - 1 } });
  assert.equal(result.primaryDiagnosis, 'NOT_ENOUGH_DATA');
  assert.equal(result.confidence, 'LOW');
});

test('tracking CRITICAL takes precedence over funnel and economics', () => {
  const result = diagnose({
    tracking: { status: 'CRITICAL', diagnosisEligible: false, checkedAt: base.tracking.checkedAt, reasons: ['Meta and Shopify differ materially.'] },
    metrics: { ...healthyMetrics, outboundClicks: 1, landingPageViews: 0 },
    economics: { ...base.economics!, contributionProfit: -500 },
  });
  assert.equal(result.primaryDiagnosis, 'TRACKING_PROBLEM');
  assert.equal(result.severity, 'CRITICAL');
});

test('tracking WARNING is diagnosed before downstream stages', () => {
  const result = diagnose({ tracking: { status: 'WARNING', diagnosisEligible: false, checkedAt: base.tracking.checkedAt, reasons: ['Moderate mismatch.'] } });
  assert.equal(result.primaryDiagnosis, 'TRACKING_PROBLEM');
  assert.equal(result.confidence, 'MEDIUM');
});

test('missing tracking evidence prevents a confident downstream diagnosis', () => {
  const result = diagnose({ tracking: { status: 'NOT_ENOUGH_DATA', diagnosisEligible: false, checkedAt: base.tracking.checkedAt, reasons: ['Dataset assignment is not observable.'] } });
  assert.equal(result.primaryDiagnosis, 'NOT_ENOUGH_DATA');
  assert.match(result.reasons.join(' '), /tracking/i);
});

test('aligned observable evidence enables advice-only diagnosis while scaling remains blocked', () => {
  const result = diagnose({
    tracking: {
      status: 'NOT_ENOUGH_DATA',
      diagnosisEligible: true,
      checkedAt: base.tracking.checkedAt,
      reasons: ['Advanced CAPI diagnostics are not exposed by the current API.'],
    },
    metrics: { ...healthyMetrics, outboundClicks: 10, linkClicks: 10, landingPageViews: 8 },
  });
  assert.equal(result.primaryDiagnosis, 'CREATIVE_PROBLEM');
  assert.equal(result.confidence, 'MEDIUM');
  assert.match(result.reasons.join(' '), /scaling stays blocked/i);
  assert.equal(result.automationPolicy.actionTaken, false);
});

test('diagnoses CREATIVE_PROBLEM below outbound CTR boundary', () => {
  const impressions = 5000;
  const boundaryClicks = Math.ceil(impressions * FUNNEL_DIAGNOSIS_THRESHOLDS.creative.badBelowOutboundCtr);
  assert.equal(diagnose({ metrics: { ...healthyMetrics, impressions, outboundClicks: boundaryClicks - 1, linkClicks: boundaryClicks - 1 } }).primaryDiagnosis, 'CREATIVE_PROBLEM');
  assert.notEqual(diagnose({ metrics: { ...healthyMetrics, impressions, outboundClicks: boundaryClicks, linkClicks: boundaryClicks } }).primaryDiagnosis, 'CREATIVE_PROBLEM');
});

test('diagnoses TRAFFIC_OR_SITE_HANDOFF_PROBLEM below click to LPV boundary', () => {
  const clicks = 100;
  const boundaryLpv = Math.ceil(clicks * FUNNEL_DIAGNOSIS_THRESHOLDS.handoff.badBelowClickToLpv);
  assert.equal(diagnose({ metrics: { ...healthyMetrics, outboundClicks: clicks, linkClicks: clicks, landingPageViews: boundaryLpv - 1 } }).primaryDiagnosis, 'TRAFFIC_OR_SITE_HANDOFF_PROBLEM');
  assert.notEqual(diagnose({ metrics: { ...healthyMetrics, outboundClicks: clicks, linkClicks: clicks, landingPageViews: boundaryLpv } }).primaryDiagnosis, 'TRAFFIC_OR_SITE_HANDOFF_PROBLEM');
});

test('diagnoses PRODUCT_PAGE_OR_OFFER_PROBLEM below LPV to ATC boundary', () => {
  const lpv = 100;
  const boundaryAtc = Math.ceil(lpv * FUNNEL_DIAGNOSIS_THRESHOLDS.productPage.badBelowLpvToAtc);
  assert.equal(diagnose({ metrics: { ...healthyMetrics, outboundClicks: 120, linkClicks: 120, landingPageViews: lpv, addToCart: boundaryAtc - 1 } }).primaryDiagnosis, 'PRODUCT_PAGE_OR_OFFER_PROBLEM');
  assert.notEqual(diagnose({ metrics: { ...healthyMetrics, outboundClicks: 120, linkClicks: 120, landingPageViews: lpv, addToCart: boundaryAtc } }).primaryDiagnosis, 'PRODUCT_PAGE_OR_OFFER_PROBLEM');
});

test('diagnoses CHECKOUT_PROBLEM for weak ATC to checkout', () => {
  const result = diagnose({ metrics: { ...healthyMetrics, landingPageViews: 200, addToCart: 40, initiateCheckout: 8, purchases: 4 } });
  assert.equal(result.primaryDiagnosis, 'CHECKOUT_PROBLEM');
  assert.match(result.reasons.join(' '), /checkout/i);
});

test('diagnoses CHECKOUT_PROBLEM for weak checkout to purchase', () => {
  const result = diagnose({ metrics: { ...healthyMetrics, landingPageViews: 200, addToCart: 40, initiateCheckout: 20, purchases: 4 } });
  assert.equal(result.primaryDiagnosis, 'CHECKOUT_PROBLEM');
});

test('diagnoses ECONOMICS_PROBLEM only from READY reliable Shopify economics', () => {
  const result = diagnose({ economics: { ...base.economics!, attributedOrders: 6, contributionProfit: -1 } });
  assert.equal(result.primaryDiagnosis, 'ECONOMICS_PROBLEM');
  assert.match(result.reasons.join(' '), /contribution profit/i);

  for (const economics of [
    { ...base.economics!, status: 'ATTRIBUTION_INCOMPLETE' as const, contributionProfit: -100 },
    { ...base.economics!, attributionReliable: false, contributionProfit: -100 },
  ]) {
    assert.notEqual(diagnose({ economics }).primaryDiagnosis, 'ECONOMICS_PROBLEM');
  }
});

test('returns HEALTHY_FUNNEL when every measured stage clears healthy boundaries', () => {
  const result = diagnose();
  assert.equal(result.primaryDiagnosis, 'HEALTHY_FUNNEL');
  assert.equal(result.severity, 'INFO');
});

test('returns NO_CLEAR_BOTTLENECK in conservative threshold grey zones', () => {
  const impressions = 5000;
  const outboundClicks = Math.round(impressions * ((FUNNEL_DIAGNOSIS_THRESHOLDS.creative.badBelowOutboundCtr + FUNNEL_DIAGNOSIS_THRESHOLDS.creative.healthyAtOrAboveOutboundCtr) / 2));
  const result = diagnose({ metrics: { ...healthyMetrics, impressions, outboundClicks, linkClicks: outboundClicks } });
  assert.equal(result.primaryDiagnosis, 'NO_CLEAR_BOTTLENECK');
  assert.equal(result.confidence, 'LOW');
});

test('guards every denominator and exposes null instead of Infinity or NaN', () => {
  const result = diagnose({ metrics: { ...healthyMetrics, impressions: 1000, outboundClicks: 0, linkClicks: 0, landingPageViews: 0, addToCart: 0, initiateCheckout: 0, purchases: 0, spend: 0, purchaseValue: 0 } });
  assert.equal(result.metrics.clickToLandingPageViewRate, null);
  assert.equal(result.metrics.landingPageViewToAddToCartRate, null);
  assert.equal(result.metrics.addToCartToCheckoutRate, null);
  assert.equal(result.metrics.checkoutToPurchaseRate, null);
  assert.equal(result.metrics.cpa, null);
  assert.equal(result.metrics.roas, null);
  assert.equal(JSON.stringify(result).includes('Infinity'), false);
});

test('evaluation is deterministic and has no input or action side effects', () => {
  const input = structuredClone(base);
  const before = structuredClone(input);
  const first = evaluateFunnelDiagnosis(input);
  const second = evaluateFunnelDiagnosis(input);
  assert.deepEqual(input, before);
  assert.deepEqual(first, second);
  assert.equal(first.automationPolicy.actionTaken, false);
  assert.equal(first.automationPolicy.campaignMutationAllowed, false);
  assert.equal(first.automationPolicy.spendingActionAllowed, false);
});

test('result carries evidence, period freshness, recommendations, and advice-only policy', () => {
  const result = diagnose();
  assert.ok(result.evidence.length >= 7);
  assert.equal(result.period.preset, 'last_7d');
  assert.equal(result.freshness.hours, 1);
  assert.ok(result.recommendations.length > 0);
  assert.deepEqual(result.automationPolicy, {
    mode: 'ADVICE_ONLY',
    actionTaken: false,
    campaignMutationAllowed: false,
    spendingActionAllowed: false,
  });
});
