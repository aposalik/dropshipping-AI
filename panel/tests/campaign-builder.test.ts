import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildMetaPayloadPlan, campaignReviewDigest, evaluateCampaignDraftReadiness, normalizeCampaignDraft,
  type CampaignDraftReadiness,
} from '../lib/campaign-builder.ts';
import type { ProductEconomicsProfile } from '../lib/economics.ts';
import type { TrackingHealthSnapshot } from '../lib/tracking-health.ts';

const base = {
  campaignName: '  US   Test  ', mode: 'MODERN_BROAD', countries: ['us', 'CA', 'US'], currency: 'usd',
  dailyBudget: 25.129, testDays: 7, pageId: '123456', conversionSourceId: '998877', adCopy: ' Buy now ', cta: 'SHOP_NOW',
  product: { source: 'SHOPIFY', storeId: 4, storeName: 'Pawsy', productId: '55', variantId: '', title: 'Pet Bed',
    imageUrl: 'https://cdn.example.com/product.jpg', destinationUrl: 'https://pawsy.example/products/pet-bed' },
  creative: { source: 'DIRECT_URL', id: 'direct-hero', name: 'Hero image', url: 'https://cdn.example.com/ad.jpg', mediaType: 'IMAGE' },
  advanced: null,
};
const profile: ProductEconomicsProfile = {
  store_id: 4, product_id: '55', variant_id: '', product_title: 'Pet Bed', currency: 'USD', selling_price: 60,
  supplier_cost: 15, inbound_freight: 2, prep_receiving: 1, pick_pack: 3, outbound_shipping: 6,
  payment_fee_percent: 3, payment_fee_fixed: .3, refund_reserve_percent: 5, average_discount_percent: 0,
  other_variable_cost: 1, target_profit_margin_percent: 10,
};
const tracking: TrackingHealthSnapshot = {
  status: 'HEALTHY', diagnosisEligible: true, scalingEligible: true, reasons: [], checks: [],
  periodStart: '2026-09-04', periodEnd: '2026-09-10', checkedAt: '2026-09-10T15:00:00.000Z',
  sourceCollectedAt: '2026-09-10T14:00:00.000Z', freshnessHours: 1, source: 'meta_shopify_read_only',
  totals: { impressions: 1000, landingPageViews: 100, addToCart: 20, initiateCheckout: 10, purchases: 6,
    purchaseValue: 360, currency: 'USD', shopifyOrders: 6, shopifyNetRevenue: 360, shopifyRefunds: 0, shopifyCancellations: 0 },
};

test('modern defaults normalize deterministically and create broad automatic-placement PAUSED sales plan', () => {
  const draft = normalizeCampaignDraft(base);
  assert.equal(draft.campaignName, 'US Test');
  assert.deepEqual(draft.countries, ['CA', 'US']);
  assert.equal(draft.currency, 'USD');
  assert.equal(draft.dailyBudget, 25.13);
  assert.equal(draft.plannedTotalTestBudget, 175.91);
  const plan = buildMetaPayloadPlan(draft, { accountId: 'act_42' });
  assert.equal(plan.campaign.path, '/act_42/campaigns');
  assert.equal(plan.campaign.body.objective, 'OUTCOME_SALES');
  assert.equal(plan.campaign.body.status, 'PAUSED');
  assert.equal(plan.adSet.body.status, 'PAUSED');
  assert.equal(plan.ad.body.status, 'PAUSED');
  assert.equal(plan.adSet.body.optimization_goal, 'OFFSITE_CONVERSIONS');
  assert.deepEqual(plan.adSet.body.promoted_object, { pixel_id: '998877', custom_event_type: 'PURCHASE' });
  assert.deepEqual(plan.adSet.body.targeting, { geo_locations: { countries: ['CA', 'US'] } });
  const targeting = plan.adSet.body.targeting as Record<string, unknown>;
  assert.equal('publisher_platforms' in targeting, false);
  assert.equal('facebook_positions' in targeting, false);
  assert.match(String(plan.creative.body.url_tags), /utm_campaign=%24CAMPAIGN_ID/);
});

test('advanced manual mode emits only explicit age and feed/reels/stories placement fields', () => {
  const draft = normalizeCampaignDraft({ ...base, mode: 'ADVANCED_MANUAL', advanced: { ageMin: 24, ageMax: 54, placements: ['stories', 'feed'] } });
  const targeting = buildMetaPayloadPlan(draft, { accountId: '42', campaignId: 'cmp' }).adSet.body.targeting;
  assert.deepEqual(targeting, {
    geo_locations: { countries: ['CA', 'US'] }, age_min: 24, age_max: 54,
    publisher_platforms: ['facebook', 'instagram'], facebook_positions: ['feed', 'story'], instagram_positions: ['stream', 'story'],
  });
});

test('rejects invalid/unknown budget, URL, country, age, CTA, placement, mode, media and fields', () => {
  const invalid: Array<[string, unknown]> = [
    ['budget', { ...base, dailyBudget: 0 }],
    ['URL', { ...base, creative: { ...base.creative, url: 'javascript:alert(1)' } }],
    ['countries', { ...base, countries: ['USA'] }],
    ['valid two-letter country', { ...base, countries: ['ZZ'] }],
    ['ISO 4217', { ...base, currency: 'ZZZ' }],
    ['age', { ...base, mode: 'ADVANCED_MANUAL', advanced: { ageMin: 55, ageMax: 20, placements: ['feed'] } }],
    ['CTA', { ...base, cta: 'INVENTED_CTA' }],
    ['placement', { ...base, mode: 'ADVANCED_MANUAL', advanced: { ageMin: 20, ageMax: 50, placements: ['audience_network'] } }],
    ['mode', { ...base, mode: 'LEGACY' }],
    ['IMAGE', { ...base, creative: { ...base.creative, mediaType: 'VIDEO' } }],
    ['unknown field', { ...base, autoPublish: true }],
  ];
  for (const [message, value] of invalid) assert.throws(() => normalizeCampaignDraft(value), new RegExp(message, 'i'));
});

test('Product Pool remains honestly NOT_READY without inventing Shopify economics', () => {
  const draft = normalizeCampaignDraft({ ...base, product: {
    source: 'PRODUCT_POOL', poolId: 9, name: 'Research Product', imageUrl: null, storeLink: 'https://competitor.example/product',
    sourceEvidence: { signal: 'strong', score: 88, why: 'Saved evidence', adLibraryUrl: 'https://facebook.com/ads/library', sourceRunDate: '2026-09-10' },
  } });
  const readiness = evaluateCampaignDraftReadiness({ draft, accountId: '42', profile: null, tracking });
  assert.equal(readiness.status, 'NOT_READY');
  assert.equal(readiness.economics.exactShopifyEconomics, false);
  assert.match(readiness.blockers.join(' '), /unavailable until linked/i);
});

test('missing economics or non-HEALTHY tracking fails closed while exact ready values are shown', () => {
  const draft = normalizeCampaignDraft(base);
  const noProfile = evaluateCampaignDraftReadiness({ draft, accountId: '42', profile: null, tracking });
  assert.equal(noProfile.status, 'NOT_READY');
  const warning = evaluateCampaignDraftReadiness({ draft, accountId: '42', profile, tracking: { ...tracking, status: 'WARNING', scalingEligible: false, reasons: ['Mismatch.'] } });
  assert.equal(warning.tracking.status, 'NOT_READY');
  assert.match(warning.blockers.join(' '), /WARNING/);
  const ready = evaluateCampaignDraftReadiness({ draft, accountId: '42', profile, tracking });
  assert.equal(ready.status, 'READY');
  assert.equal(ready.economics.sellingPrice, 60);
  assert.equal(ready.economics.variableCostBeforeAds, 33.1);
  assert.equal(ready.economics.contributionBeforeAds, 26.9);
  assert.equal(ready.economics.breakEvenCpa, 26.9);
  assert.equal(ready.economics.targetCpa, 20.9);
});

test('review digest is deterministic and changes with version/content/readiness', () => {
  const draft = normalizeCampaignDraft(base);
  const readiness = evaluateCampaignDraftReadiness({ draft, accountId: '42', profile, tracking });
  const first = campaignReviewDigest(draft, readiness, 1);
  assert.equal(first, campaignReviewDigest(draft, JSON.parse(JSON.stringify(readiness)) as CampaignDraftReadiness, 1));
  assert.notEqual(first, campaignReviewDigest(draft, readiness, 2));
  assert.notEqual(first, campaignReviewDigest({ ...draft, dailyBudget: 30 }, readiness, 1));
  assert.equal(first.length, 64);
});
