import test from 'node:test';
import assert from 'node:assert/strict';
import { parseVisionResponse } from '../lib/tiktok-product-vision.ts';

test('parses a fenced JSON batch and clamps confidence', () => {
  const result = parseVisionResponse('```json\n[{"index":0,"isPhysicalProduct":true,"isSingleProduct":true,"productVisible":true,"demonstrationVisible":true,"canonicalName":"Mini Chopper","category":"Kitchen","function":"Chops food","problemSolved":"Slow prep","confidence":104}]\n```', 1);
  assert.equal(result.length, 1);
  assert.equal(result[0]?.canonicalName, 'Mini Chopper');
  assert.equal(result[0]?.confidence, 100);
});

test('drops out-of-range and malformed batch items without inventing evidence', () => {
  const result = parseVisionResponse('[{"index":9,"isPhysicalProduct":true},{"index":0,"isPhysicalProduct":"yes"}]', 1);
  assert.equal(result.length, 1);
  assert.equal(result[0], null);
});
