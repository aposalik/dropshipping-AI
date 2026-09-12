import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVisionResponse } from '../lib/tiktok-product-vision.ts';

test('parses a fenced JSON batch and clamps confidence', () => {
  const result = parseVisionResponse('```json\n[{"index":0,"isPhysicalProduct":true,"isSingleProduct":true,"productVisible":true,"demonstrationVisible":true,"canonicalName":"Mini Chopper","category":"Kitchen","function":"Chops food","problemSolved":"Slow prep","confidence":104}]\n```', 1);
  assert.equal(result.length, 1);
  assert.equal(result[0]?.canonicalName, 'Mini Chopper');
  assert.equal(result[0]?.confidence, 100);
});

test('normalizes model confidence from a 0-1 probability to percent', () => {
  const result = parseVisionResponse('[{"index":0,"isPhysicalProduct":true,"isSingleProduct":true,"productVisible":true,"demonstrationVisible":true,"canonicalName":"Pet Water Bottle","category":"Pet","function":"Carries water","problemSolved":"Hydration","confidence":0.85}]', 1);
  assert.equal(result[0]?.confidence, 85);
});

test('drops out-of-range and malformed batch items without inventing evidence', () => {
  const result = parseVisionResponse('[{"index":9,"isPhysicalProduct":true},{"index":0,"isPhysicalProduct":"yes"}]', 1);
  assert.equal(result.length, 1);
  assert.equal(result[0], null);
});
