import test from 'node:test';
import assert from 'node:assert/strict';
import { scoreTikTokOpportunity } from '../lib/tiktok-opportunity-score.ts';

const base = {
  productConfidence: 90,
  distinctCreators: 1,
  medianPlays: 100,
  medianEngagementRate: 0.5,
  maxPlays: 0,
  daysSinceFirst: 200,
  daysSinceNewest: 10,
  medianFollowers: 1000,
  topCreatorShare: 1,
  nicheCount: 1,
};

test('one huge video cannot outrank broad recent creator convergence', () => {
  const outlier = scoreTikTokOpportunity({ ...base, maxPlays: 50_000_000 });
  const convergence = scoreTikTokOpportunity({
    ...base,
    distinctCreators: 7,
    medianPlays: 50_000,
    medianEngagementRate: 3.2,
    maxPlays: 500_000,
    daysSinceFirst: 20,
  });

  assert.ok(convergence.score > outlier.score + 35);
  assert.ok(outlier.reasons.some(reason => /single creator/i.test(reason)));
});

test('penalizes a product whose newest post is stale', () => {
  const active = scoreTikTokOpportunity({ ...base, distinctCreators: 4, daysSinceNewest: 5 });
  const stale = scoreTikTokOpportunity({ ...base, distinctCreators: 4, daysSinceNewest: 90 });
  assert.ok(active.score > stale.score);
  assert.ok(stale.reasons.some(reason => /gone quiet/i.test(reason)));
});
