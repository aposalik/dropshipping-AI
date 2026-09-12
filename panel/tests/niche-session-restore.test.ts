import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSavedNicheSession } from '../lib/niche-session-restore.ts';

const product = (id: string) => ({ id, name: id, score: 50 });

test('restores both platform lists from a persisted cross-reference session', () => {
  const restored = parseSavedNicheSession({
    meta: { id: 37, niche: 'all', sources: ['meta_ads', 'tiktok'], created_at: '2026-09-08 21:48:53' },
    facebook: [product('fb-1'), product('fb-2')],
    tiktok: [product('tt-1')],
  });

  assert.equal(restored.facebook.length, 2);
  assert.equal(restored.tiktok.length, 1);
  assert.deepEqual(restored.crossrefStats, {
    facebookOnly: 2,
    tiktokOnly: 1,
    crossValidated: 0,
    productsFound: 3,
  });
});

test('restores a legacy Meta-only session from products', () => {
  const restored = parseSavedNicheSession({
    meta: { id: 35, niche: 'pet care', sources: ['meta_ads'] },
    products: [product('fb-1')],
  });

  assert.equal(restored.facebook.length, 1);
  assert.equal(restored.tiktok.length, 0);
  assert.equal(restored.niche, 'pet care');
});

test('does not invent rows from malformed session data', () => {
  const restored = parseSavedNicheSession({ meta: { niche: 'all' }, facebook: {}, products: 'bad' });
  assert.equal(restored.facebook.length, 0);
  assert.equal(restored.tiktok.length, 0);
});
