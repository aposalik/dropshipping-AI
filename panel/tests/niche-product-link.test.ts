import test from 'node:test';
import assert from 'node:assert/strict';
import { createNicheProductKey, rankShopifyCandidates, canExposeSales } from '../lib/niche-product-link.ts';

test('stable keys normalize names and include supplier SKU', () => {
  assert.equal(createNicheProductKey('  Portable Électric Juicer! ', 'SKU-42'), createNicheProductKey('portable electric juicer', 'sku-42'));
  assert.notEqual(createNicheProductKey('portable electric juicer', 'sku-42'), createNicheProductKey('portable electric juicer', 'sku-43'));
});

test('strong title overlap ranks first while distinctive mismatch is penalized', () => {
  const ranked = rankShopifyCandidates('Portable Electric Juicer Bottle', [
    { id: '2', title: 'Portable Manual Juicer Bottle' },
    { id: '1', title: 'Portable Electric Juicer Bottle USB' },
    { id: '3', title: 'Dog Hair Vacuum' },
  ]);
  assert.equal(ranked[0].id, '1');
  assert.ok(ranked[0].confidence > ranked[1].confidence);
});

test('sales require explicit confirmed status', () => {
  assert.equal(canExposeSales('suggested'), false);
  assert.equal(canExposeSales('rejected'), false);
  assert.equal(canExposeSales('confirmed'), true);
});
