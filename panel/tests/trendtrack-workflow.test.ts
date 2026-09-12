import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildAdScanRequest,
  buildDiscoveryPlan,
  buildProductValidationRequest,
  canClaimRun,
  endpointCreditReservation,
  hasCreditReservation,
  isFreshRequestCache,
  keywordsFromLanes,
  monthBounds,
  requestFingerprint,
  resumeRunState,
  shouldCachePaidResponse,
  stageProgress,
  validationCount,
} from '../lib/trendtrack/workflow.ts';
import { canUseWinningProducts, validateWinningRunInput } from '../lib/trendtrack/validation.ts';

test('request fingerprints are stable across object key order for cache idempotency', () => {
  const a = requestFingerprint('POST', '/v1/ads/query', { limit: 20, search: ['pets'], nested: { b: 2, a: 1 } });
  const b = requestFingerprint('post', '/v1/ads/query', { nested: { a: 1, b: 2 }, search: ['pets'], limit: 20 });
  assert.equal(a, b);
});

test('sizes the hard scan limit conservatively from remaining cap', () => {
  const request = buildAdScanRequest({
    keywords: ['pet product'], market: 'US', month: '2026-09', monthEnd: '2026-09', mode: 'deep', creditCap: 10, actualCredits: 1,
  });
  assert.equal(request.limit, 3);
  assert.ok(request.limit <= 20);
});

test('targets ads distributed in the market instead of requiring a populated main country', () => {
  const request = buildAdScanRequest({
    keywords: ['pet product'], market: 'US', month: '2026-09', monthEnd: '2026-09', mode: 'deep', creditCap: 50, actualCredits: 0,
  });
  assert.deepEqual(request.adCountries, { include: ['US'] });
  assert.equal('mainCountries' in request, false);
});

test('24 hour request cache expires at the boundary', () => {
  const now = Date.parse('2026-09-09T12:00:00Z');
  assert.equal(isFreshRequestCache('2026-09-08T12:00:01Z', now), true);
  assert.equal(isFreshRequestCache('2026-09-08T12:00:00Z', now), false);
});

test('does not cache an empty collection response that Resume is meant to retry', () => {
  assert.equal(shouldCachePaidResponse({ data: [], pagination: { total: 0 } }), false);
  assert.equal(shouldCachePaidResponse({ data: { items: [] } }), false);
  assert.equal(shouldCachePaidResponse({ data: [{ id: 'ad-1' }] }), true);
  assert.equal(shouldCachePaidResponse({ data: { id: 'ad-1' } }), true);
});

test('active lease prevents concurrent duplicate stage claims', () => {
  const now = Date.parse('2026-09-09T12:00:00Z');
  assert.equal(canClaimRun({ status: 'running', leaseUntil: '2026-09-09T12:00:30Z' }, now), false);
  assert.equal(canClaimRun({ status: 'running', leaseUntil: '2026-09-09T11:59:59Z' }, now), true);
});

test('resume preserves stage and cursor while respecting exhausted actual cap', () => {
  const ready = resumeRunState({ stage: 'validate', stageCursor: 2, actualCredits: 12, creditCap: 50 });
  assert.deepEqual(ready, { stage: 'validate', stageCursor: 2, status: 'pending', error: null });
  const exhausted = resumeRunState({ stage: 'shops', stageCursor: 1, actualCredits: 50, creditCap: 50 });
  assert.equal(exhausted.status, 'paused');
  assert.equal(exhausted.stageCursor, 1);
});

test('stage progress counts repeated top-three validation and shop stages', () => {
  assert.equal(stageProgress('validate', 2), 4);
  assert.equal(stageProgress('shops', 1), 6);
  assert.equal(stageProgress('complete', 0), 10);
});

test('RBAC permits admins or niche-scraper members and rejects others', () => {
  assert.equal(canUseWinningProducts({ role: 'admin' }, []), true);
  assert.equal(canUseWinningProducts({ role: 'customer' }, ['niche-scraper']), true);
  assert.equal(canUseWinningProducts({ role: 'customer' }, ['products']), false);
  assert.equal(canUseWinningProducts(null, ['niche-scraper']), false);
});

test('API input validation applies US/default cap and rejects unsafe fields', () => {
  assert.deepEqual(validateWinningRunInput({ niche: 'Pet Care', month: '2026-09' }), {
    ok: true,
    value: { niche: 'Pet Care', market: 'US', month: '2026-09', monthEnd: '2026-09', mode: 'deep', creditCap: 250 },
  });
  assert.equal(validateWinningRunInput({ niche: '', month: '2026-13' }).ok, false);
  assert.equal(validateWinningRunInput({ niche: 'Pets', month: '2026-09', creditCap: 251 }).ok, false);
  assert.equal(validateWinningRunInput({ niche: 'Pets', month: '2026-09', mode: 'standard', creditCap: 101 }).ok, false);
  assert.equal(validateWinningRunInput({ niche: 'Pets', month: '2026-09', monthEnd: '2026-08' }).ok, false);
  assert.equal(validateWinningRunInput({ niche: 'Pets', month: '2025-01', monthEnd: '2026-01' }).ok, false);
});

 test('single and multi-month bounds include the full through month', () => {
  assert.equal(monthBounds('2026-07', '2026-08').createdAfter, '2026-07-01T00:00:00.000Z');
  assert.equal(monthBounds('2026-07', '2026-08').createdBefore, '2026-08-31T23:59:59.999Z');
});

 test('Standard and Deep modes have real paid-validation depth', () => {
  assert.equal(validationCount('standard'), 2);
  assert.equal(validationCount('deep'), 3);
  const standard = buildAdScanRequest({ keywords: ['pet product'], market: 'US', month: '2026-07', monthEnd: '2026-08', mode: 'standard', creditCap: 100, actualCredits: 0 });
  const deep = buildAdScanRequest({ keywords: ['pet product'], market: 'US', month: '2026-07', monthEnd: '2026-08', mode: 'deep', creditCap: 250, actualCredits: 0 });
  assert.equal(standard.limit, 30);
  assert.equal(deep.limit, 60);
  assert.equal(standard.createdBefore, '2026-08-31T23:59:59.999Z');
});

test('builds all five discovery lanes while keeping one bounded paid scan', () => {
  const lanes = buildDiscoveryPlan('Baby & New Parents');
  assert.deepEqual(lanes.map(lane => lane.id), ['problem', 'category', 'emerging', 'proven', 'seasonal']);
  assert.ok(lanes.every(lane => lane.terms.length >= 2));
  const keywords = keywordsFromLanes(lanes, 7);
  assert.equal(keywords.length, 7);
  assert.deepEqual(keywords.slice(0, 5), lanes.map(lane => lane.terms[0]));
});

test('reserves observed worst-case headroom before atomic paid requests', () => {
  assert.equal(endpointCreditReservation('/v1/ads/query', 'POST', { limit: 6 }), 18);
  assert.equal(endpointCreditReservation('/v1/shops/shop-id', 'GET'), 4);
  assert.equal(hasCreditReservation({ actualCredits: 232, creditCap: 250 }, 18), true);
  assert.equal(hasCreditReservation({ actualCredits: 233, creditCap: 250 }, 18), false);
});

test('product validation is a product-specific ad query capped at six rows', () => {
  const request = buildProductValidationRequest({ name: 'Automatic bottle washer', market: 'US' }, '2026-09');
  assert.deepEqual(request.search, ['Automatic bottle washer']);
  assert.deepEqual(request.adCountries, { include: ['US'] });
  assert.equal(request.limit, 6);
});
