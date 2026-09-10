import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateTrackingHealth, trackingBlocksScaling, type TrackingHealthInput } from '../lib/tracking-health.ts';

const base: TrackingHealthInput = {
  periodStart: '2026-09-01', periodEnd: '2026-09-07', checkedAt: '2026-09-08T00:00:00Z', sourceCollectedAt: '2026-09-07T23:00:00Z',
  metaReachable: true, pixelConfigured: true, pixelCount: 1,
  meta: { impressions: 1000, landingPageViews: 100, addToCart: 30, initiateCheckout: 15, purchases: 10, purchaseValue: 500, currency: 'USD' },
  shopify: { orders: 10, netRevenue: 500, currency: 'USD', refunds: 0, cancellations: 0, sourceComplete: true },
  diagnostics: {
    browserServer: { status: 'HEALTHY', explanation: 'Browser and server events are present.' },
    deduplication: { status: 'HEALTHY', explanation: 'Deduplication is healthy.' },
    eventMatchQuality: { status: 'HEALTHY', explanation: 'Event Match Quality is healthy.' },
    eventDelay: { status: 'HEALTHY', explanation: 'Event delay is healthy.' },
    duplicateEvents: { status: 'HEALTHY', explanation: 'No duplicate-event issue detected.' },
  },
};

const run = (patch: Partial<TrackingHealthInput> = {}) => evaluateTrackingHealth({ ...base, ...patch, meta: { ...base.meta, ...patch.meta }, shopify: { ...base.shopify, ...patch.shopify } });

test('returns HEALTHY with aligned, fresh, sufficient observable evidence', () => assert.equal(run().status, 'HEALTHY'));
test('returns WARNING for a moderate count discrepancy', () => assert.equal(run({ shopify: { ...base.shopify, orders: 8 } }).status, 'WARNING'));
test('returns CRITICAL for a severe revenue discrepancy', () => assert.equal(run({ shopify: { ...base.shopify, netRevenue: 250 } }).status, 'CRITICAL'));
test('both-zero periods are not enough data, never healthy', () => {
  const result = run({ meta: { impressions: 0, landingPageViews: 0, addToCart: 0, initiateCheckout: 0, purchases: 0, purchaseValue: 0, currency: 'USD' }, shopify: { ...base.shopify, orders: 0, netRevenue: 0 } });
  assert.equal(result.status, 'NOT_ENOUGH_DATA');
  assert.equal(result.diagnosisEligible, false);
  assert.equal(result.scalingEligible, false);
});
test('Shopify purchases missing in Meta are critical above sample threshold', () => assert.equal(run({ meta: { ...base.meta, purchases: 0, purchaseValue: 0 } }).status, 'CRITICAL'));
test('Meta purchases without Shopify are critical above sample threshold', () => assert.equal(run({ shopify: { ...base.shopify, orders: 0, netRevenue: 0 } }).status, 'CRITICAL'));
test('count discrepancy is scored deterministically', () => assert.equal(run({ shopify: { ...base.shopify, orders: 6 } }).checks.find(c => c.key === 'shopify_meta_count')?.status, 'CRITICAL'));
test('currency mismatch is critical', () => assert.equal(run({ shopify: { ...base.shopify, currency: 'EUR' } }).status, 'CRITICAL'));
test('stale evidence is critical', () => assert.equal(run({ sourceCollectedAt: '2026-09-01T00:00:00Z' }).status, 'CRITICAL'));
test('missing Pixel visibility is not enough data and blocks scaling', () => {
  const result = run({ pixelConfigured: null, pixelConfigurationExplanation: 'Shopify Dataset requires manual asset verification.' });
  const pixelCheck = result.checks.find(c => c.key === 'pixel_configuration');
  assert.equal(pixelCheck?.status, 'NOT_ENOUGH_DATA');
  assert.equal(pixelCheck?.explanation, 'Shopify Dataset requires manual asset verification.');
  assert.equal(result.status, 'NOT_ENOUGH_DATA');
  assert.equal(result.diagnosisEligible, true);
  assert.equal(result.scalingEligible, false);
});
test('unavailable CAPI diagnostics keep scaling fail-closed while aligned observable data permits diagnosis', () => {
  const result = run({ diagnostics: {} });
  assert.equal(result.checks.find(c => c.key === 'deduplication')?.status, 'NOT_ENOUGH_DATA');
  assert.equal(result.status, 'NOT_ENOUGH_DATA');
  assert.equal(result.diagnosisEligible, true);
  assert.equal(result.scalingEligible, false);
});
test('small samples remain not enough data', () => assert.equal(run({ meta: { ...base.meta, purchases: 2, purchaseValue: 100 }, shopify: { ...base.shopify, orders: 2, netRevenue: 100 } }).status, 'NOT_ENOUGH_DATA'));
test('scaling gate fails closed for every non-healthy or missing state', () => {
  assert.equal(trackingBlocksScaling('HEALTHY'), false);
  for (const status of ['WARNING', 'CRITICAL', 'NOT_ENOUGH_DATA', null] as const) assert.equal(trackingBlocksScaling(status), true);
});
