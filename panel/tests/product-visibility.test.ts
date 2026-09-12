import test from 'node:test';
import assert from 'node:assert/strict';
import {
  buildProductIdentity,
  matchesProductIdentity,
  visibilityIsActive,
} from '../lib/product-visibility.ts';

test('same generic name does not hide a different physical product', () => {
  const pawCup = buildProductIdentity({
    name: 'Dog scrubber',
    category: 'paw cleaner',
    functionText: 'silicone cup washes muddy dog paws',
    imageDhash: '0000000000000000',
  });
  const groomingBrush = buildProductIdentity({
    name: 'Dog scrubber',
    category: 'grooming brush',
    functionText: 'electric brush removes loose dog fur',
    imageDhash: 'ffffffffffffffff',
  });

  assert.equal(matchesProductIdentity(pawCup, groomingBrush), false);
});

test('same normalized product URL hides despite tracking parameters', () => {
  const hidden = buildProductIdentity({
    name: 'Paw Cleaner',
    productUrl: 'https://example.com/products/paw-cleaner?utm_source=facebook',
  });
  const incoming = buildProductIdentity({
    name: 'Dog Scrubber Cup',
    productUrl: 'https://EXAMPLE.com/products/paw-cleaner/?fbclid=123',
  });

  assert.equal(matchesProductIdentity(hidden, incoming), true);
});

test('same supplier product key hides despite a different seller title', () => {
  const hidden = buildProductIdentity({ name: 'Electric cleaner', supplierKey: 'cj:12345' });
  const incoming = buildProductIdentity({ name: 'Portable spin brush', supplierKey: 'CJ:12345' });
  assert.equal(matchesProductIdentity(hidden, incoming), true);
});

test('similar image plus overlapping title hides the same renamed product', () => {
  const hidden = buildProductIdentity({ name: 'Electric dog grooming scrubber', imageDhash: '0f0f0f0f0f0f0f0f' });
  const incoming = buildProductIdentity({ name: 'Portable dog scrubber brush', imageDhash: '0f0f0f0f0f0f0f07' });
  assert.equal(matchesProductIdentity(hidden, incoming), true);
});

test('same title and same semantic function hides when URLs and images are unavailable', () => {
  const hidden = buildProductIdentity({ name: 'Dog scrubber', category: 'paw cleaner', functionText: 'washes muddy dog paws' });
  const incoming = buildProductIdentity({ name: 'Dog scrubber', category: 'Paw Cleaner', functionText: 'Washes muddy dog paws' });
  assert.equal(matchesProductIdentity(hidden, incoming), true);
});

test('same name and semantics do not override conflicting product URLs', () => {
  const hidden = buildProductIdentity({
    name: 'Dog scrubber', category: 'pet cleaning', functionText: 'cleans a dog',
    productUrl: 'https://one.example/products/paw-cup',
  });
  const incoming = buildProductIdentity({
    name: 'Dog scrubber', category: 'pet cleaning', functionText: 'cleans a dog',
    productUrl: 'https://two.example/products/grooming-brush',
  });
  assert.equal(matchesProductIdentity(hidden, incoming), false);
});

test('seen visibility expires after 30 days while an unexpired row remains active', () => {
  const now = new Date('2026-09-10T16:00:00Z');
  assert.equal(visibilityIsActive('2026-10-10T15:59:59Z', now), true);
  assert.equal(visibilityIsActive('2026-09-10T15:59:59Z', now), false);
});
