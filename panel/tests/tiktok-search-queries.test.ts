import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTikTokProductQueries } from '../lib/tiktok-search-queries.ts';

test('every TikTok discovery query carries explicit product intent', () => {
  const queries = buildTikTokProductQueries(0, 'all');
  assert.equal(queries.length, 5);
  for (const query of queries) {
    assert.match(query, /product|gadget|review|aliexpress|tiktokmademebuyit/i);
  }
  assert.ok(!queries.includes('This changed my life'));
});

test('a selected niche is included in every TikTok query', () => {
  const queries = buildTikTokProductQueries(1, 'Pet Care');
  assert.equal(queries.length, 5);
  for (const query of queries) assert.match(query, /pet care/i);
});
