import test from 'node:test';
import assert from 'node:assert/strict';
import { parseSemanticClusters, parseSemanticPlan } from '../lib/trendtrack/semantic.ts';
import { buildDiscoveryPlan } from '../lib/trendtrack/workflow.ts';

test('semantic plan validation falls back lane by lane without inventing missing lanes', () => {
  const fallback = buildDiscoveryPlan('Baby & New Parents');
  const plan = parseSemanticPlan({ lanes: [
    { id: 'problem', terms: ['bottle cleaning routine', 'night feeding helper'] },
    { id: 'category', terms: [] },
    { id: 'unknown', terms: ['ignored'] },
  ] }, fallback);
  assert.deepEqual(plan.map(lane => lane.id), ['problem', 'category', 'emerging', 'proven', 'seasonal']);
  assert.deepEqual(plan[0].terms, [
    fallback[0].terms[0], 'bottle cleaning routine',
    fallback[0].terms[1], 'night feeding helper',
  ]);
  assert.deepEqual(plan[1].terms, fallback[1].terms);
});

test('semantic planning rejects sentence-like ad hooks and keeps deterministic coverage', () => {
  const fallback = buildDiscoveryPlan('Home Gadgets');
  const plan = parseSemanticPlan({ lanes: [
    { id: 'problem', terms: ['Tired of clutter? Discover space-saving home gadgets!', 'space saving organizer'] },
    { id: 'category', terms: ['Explore the latest in smart home technology!', 'smart home sensor'] },
  ] }, fallback);
  assert.equal(plan[0].terms.includes('Tired of clutter? Discover space-saving home gadgets!'), false);
  assert.equal(plan[1].terms.includes('Explore the latest in smart home technology!'), false);
  assert.ok(plan[0].terms.includes('space saving organizer'));
  assert.ok(plan[1].terms.includes('smart home sensor'));
  assert.ok(plan[0].terms.includes(fallback[0].terms[0]));
});

test('semantic cluster validation accepts only supplied ad ids and prevents double claims', () => {
  const hints = parseSemanticClusters({ clusters: [
    { adIds: ['ad-1', 'ad-2', 'not-allowed'], canonicalName: 'Automatic Bottle Washer', mechanism: 'water jets', category: 'feeding', problem: 'cleaning bottles' },
    { adIds: ['ad-2', 'ad-3'], canonicalName: 'Duplicate Claim' },
    { adIds: ['ad-4'], canonicalName: '' },
  ] }, new Set(['ad-1', 'ad-2', 'ad-3', 'ad-4']));
  assert.equal(hints.length, 2);
  assert.deepEqual(hints[0].adIds, ['ad-1', 'ad-2']);
  assert.deepEqual(hints[1].adIds, ['ad-3']);
});
