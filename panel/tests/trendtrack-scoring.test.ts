import test from 'node:test';
import assert from 'node:assert/strict';
import { dedupeAndScoreAds, normalizeTrendTrackAd, rescoreWithSupplier } from '../lib/trendtrack/scoring.ts';

const ad = (overrides: Record<string, unknown> = {}) => ({
  id: 'facebook_1',
  collationId: 'creative_1',
  status: 'active',
  firstSeenAt: '2026-08-20T00:00:00.000Z',
  lastSeenAt: '2026-09-09T00:00:00.000Z',
  daysRunning: 20,
  media: { type: 'video', thumbnailUrl: 'https://cdn.example/pet.jpg', mediaUrl: 'https://cdn.example/pet.mp4' },
  advertiser: { id: 'adv_1', name: 'Happy Paw', liveAdsCount: 120, reach30d: 0, totalReach: 0 },
  content: {
    title: 'Calming lick mat for anxious dogs',
    body: 'Keep your dog calm during grooming. Buy 2 get 1 free for $29.99.',
    landingPageUrl: 'https://happypaw.example/products/calming-lick-mat?utm_source=meta',
    landingPageDomain: 'happypaw.example',
    callToAction: 'Shop now',
  },
  metrics: { reach: 0, estimatedSpend: 0, duplicates: 5, reachDelta7d: 0 },
  audience: { mainCountry: 'US', targetedCountries: ['US'] },
  rank: { currentRank: 8, rankDelta: -18, improvementPct: 0.55 },
  ...overrides,
});

function sameProduct(id: number, domain: string) {
  return ad({
    id: `facebook_${id}`,
    advertiser: { id: `adv_${id}`, name: `Seller ${id}`, liveAdsCount: 1000 },
    content: {
      title: 'Dog anxiety calming lick mat',
      body: 'A calmer grooming routine for $29.99.',
      landingPageUrl: `https://${domain}/products/calming-lick-mat`,
      landingPageDomain: domain,
      callToAction: 'Shop now',
    },
  });
}

test('normalizes a TrendTrack ad without treating US zero reach as zero demand', () => {
  const normalized = normalizeTrendTrackAd(ad(), 'US');
  assert.equal(normalized.market, 'US');
  assert.equal(normalized.metrics.reach, 0);
  assert.equal(normalized.signals.rankImproving, true);
  assert.equal(normalized.title, 'Calming lick mat for anxious dogs');
});

test('dedupes repeated ad ids and landing-page tracking variants', () => {
  const duplicate = ad({
    id: 'facebook_1',
    content: {
      title: 'Calming lick mat for anxious dogs', body: 'Keep your dog calm during grooming.',
      landingPageUrl: 'https://happypaw.example/products/calming-lick-mat?fbclid=duplicate',
      landingPageDomain: 'happypaw.example', callToAction: 'Shop now',
    },
  });
  const results = dedupeAndScoreAds([ad(), duplicate], { market: 'US', niche: 'pet care' });
  assert.equal(results.length, 1);
  assert.equal(results[0].supportingAds.length, 1);
});

test('scores US momentum from product-level evidence and never advertiser-wide live-ad volume', () => {
  const oneAd = dedupeAndScoreAds([ad()], { market: 'US', niche: 'pet care' })[0];
  assert.ok(oneAd.scores.momentum <= 25);
  assert.equal(oneAd.creativeLaunchVelocity, 1);
  assert.equal(oneAd.independentSignals.includes('product_creative_velocity'), false);
});

test('one advertiser can never be HIGH confidence even with strong rank, duration, and duplicates', () => {
  const result = dedupeAndScoreAds([ad()], { market: 'US', niche: 'pet care' })[0];
  assert.equal(result.distinctAdvertiserCount, 1);
  assert.equal(result.confidence, 'LOW');
});

test('HIGH confidence requires at least three advertisers and two independent stores', () => {
  const result = dedupeAndScoreAds([
    sameProduct(1, 'seller-one.example'),
    sameProduct(2, 'seller-two.example'),
    sameProduct(3, 'seller-three.example'),
  ], { market: 'US', niche: 'pet care' })[0];
  assert.equal(result.distinctAdvertiserCount, 3);
  assert.equal(result.distinctStoreCount, 3);
  assert.equal(result.confidence, 'HIGH');
  assert.ok(result.confidenceScore >= 75);
  // Economics is still unknown, so strong trend evidence is not mislabeled TEST.
  assert.equal(result.verdict, 'WATCH');
});

test('returns at most twenty real product clusters without fabricating rows', () => {
  const rows = Array.from({ length: 25 }, (_, index) => ad({
    id: `unique_${index}`,
    advertiser: { id: `unique_adv_${index}`, name: `Unique Seller ${index}`, liveAdsCount: 1 },
    content: {
      title: `Specializer${index} device`, body: `Specializer${index} solves a recurring routine.`,
      landingPageUrl: `https://seller${index}.example/products/specializer${index}`,
      landingPageDomain: `seller${index}.example`, callToAction: 'Shop now',
    },
  }));
  const results = dedupeAndScoreAds(rows, { market: 'US', niche: 'home gadgets' });
  assert.equal(results.length, 20);
  assert.equal(new Set(results.map(result => result.key)).size, 20);
  assert.ok(results.every(result => result.supportingAds.length >= 1));
});

test('GPT semantic hints may group and rename products while deterministic scoring remains in control', () => {
  const results = dedupeAndScoreAds([
    sameProduct(1, 'seller-one.example'), sameProduct(2, 'seller-two.example'),
  ], {
    market: 'US', niche: 'pet care', semanticHints: [{
      adIds: ['facebook_1', 'facebook_2'], canonicalName: 'Dog Calming Lick Mat',
      mechanism: 'Textured licking surface', problem: 'Reduces grooming anxiety', category: 'Pet enrichment',
    }],
  });
  assert.equal(results.length, 1);
  assert.equal(results[0].name, 'Dog Calming Lick Mat');
  assert.equal(results[0].semantic?.category, 'Pet enrichment');
  assert.equal(results[0].scores.total <= 100, true);
});

test('verified supplier COGS adds only pre-shipping economics and keeps TEST fail-closed', () => {
  const candidate = dedupeAndScoreAds([
    sameProduct(1, 'seller-one.example'), sameProduct(2, 'seller-two.example'), sameProduct(3, 'seller-three.example'),
  ], { market: 'US', niche: 'pet care' })[0];
  const enriched = rescoreWithSupplier(candidate, {
    matched: true, supplier: 'cj', title: 'Dog calming lick mat', cogs: 8,
    url: 'https://supplier.example/item', confidence: 0.9, method: 'image', reason: null, tried: ['cj'],
  });
  assert.equal(enriched.feasibility.supplier, 'verified');
  assert.equal(enriched.economics.supplierCost, 8);
  assert.equal(enriched.economics.landedCost, null);
  assert.equal(enriched.economics.breakEvenCpa, null);
  assert.ok((enriched.economics.priceToCostRatio ?? 0) > 3);
  assert.equal(enriched.verdict, 'WATCH');
});

test('hard child-safety gate forces REJECT regardless of momentum', () => {
  const risky = ad({
    content: {
      title: 'Baby walking harness', body: 'Baby walking harness for first steps.',
      landingPageUrl: 'https://risk.example/products/baby-walking-harness',
      landingPageDomain: 'risk.example', callToAction: 'Shop now',
    },
  });
  const result = dedupeAndScoreAds([risky], { market: 'US', niche: 'baby & new parents' })[0];
  assert.equal(result.feasibility.safety, 'failed');
  assert.equal(result.verdict, 'REJECT');
});
