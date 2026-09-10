import assert from 'node:assert/strict';
import test from 'node:test';
import { buildCreativeMatrix, creativeMetrics, normalizeCreativeTaxonomy, rollupCreativeMetrics, validateCreativeTaxonomy, type CreativeLabelRecord } from '../lib/creative-matrix.ts';
import type { EnrichedAd } from '../lib/meta-ads.ts';

const now = '2026-09-10T12:00:00.000Z';
function label(adId: string, overrides: Partial<CreativeLabelRecord> = {}): CreativeLabelRecord {
  return { accountId: '1', adId, creativeId: `cr-${adId}`, originalAdName: adId, currentAdName: adId,
    angle: 'Pain relief', hook: 'Stop scrolling', concept: 'Demo', format: 'UGC video', creatorType: 'Customer',
    cta: 'Shop now', offer: '20% off', productIdentity: 'shop:product', createdAt: now, updatedAt: now, ...overrides };
}
function ad(id: string, data: Partial<EnrichedAd> = {}): EnrichedAd {
  return { id, campaign_id: 'c1', adset_id: 's1', name: `Ad ${id}`, status: 'ACTIVE', effective_status: 'ACTIVE',
    creative: { id: `cr-${id}`, name: `Creative ${id}`, thumbnail_url: '', destination_url: '', message: '' },
    spend: '100.00', impressions: 2000, reach: 1500, clicks: 50, link_clicks: 50, outbound_clicks: 50,
    ctr: '2.50', outbound_ctr: '2.50', cpc: '2.00', cpm: '50.00', frequency: '1.33', landing_page_views: 40,
    add_to_cart: 10, initiate_checkout: 7, purchases: 5, purchase_value: '200.00', cpa: '20.00', roas: '2.00', aov: '40.00',
    date_start: '2026-09-04', date_stop: '2026-09-10', ...data };
}
function item(id: string, options: { label?: CreativeLabelRecord | null; campaignId?: string; product?: string | null; audience?: string | null; objective?: string | null; data?: Partial<EnrichedAd> } = {}) {
  const campaignId = options.campaignId ?? 'c1';
  return { accountId: '1', ad: ad(id, { campaign_id: campaignId, ...options.data }), campaignId, campaignName: `Campaign ${campaignId}`,
    productIdentity: options.product === undefined ? 'shop:product' : options.product, objective: options.objective === undefined ? 'OUTCOME_SALES' : options.objective,
    audienceKey: options.audience === undefined ? 'US:18-65' : options.audience, label: options.label === undefined ? label(id) : options.label,
    diagnosis: null };
}
function matrix(items: ReturnType<typeof item>[], trackingStatus: 'HEALTHY' | 'WARNING' | 'CRITICAL' | 'NOT_ENOUGH_DATA' = 'HEALTHY') {
  return buildCreativeMatrix({ accountId: '1', datePreset: 'last_7d', period: { start: '2026-09-04', end: '2026-09-10' }, trackingStatus, items, evaluatedAt: now });
}

test('taxonomy is explicit, normalized, length-bounded, and all seven fields are required', () => {
  const normalized = normalizeCreativeTaxonomy({ angle: '  Pain   relief ', hook: 'x'.repeat(100), concept: 'Demo', format: 'Video', creatorType: 'UGC', cta: 'Buy', offer: '10%', notes: ' n  n ' });
  assert.equal(normalized.angle, 'Pain relief');
  assert.equal(normalized.hook.length, 80);
  assert.equal(normalized.notes, 'n n');
  assert.deepEqual(validateCreativeTaxonomy({ angle: 'Only one field' }), { ok: false, errors: ['hook is required', 'concept is required', 'format is required', 'creatorType is required', 'cta is required', 'offer is required'] });
  assert.equal(validateCreativeTaxonomy(normalized).ok, true);
});

test('empty account returns useful NOT_ENOUGH_DATA without invented labels', () => {
  const result = matrix([]);
  assert.equal(result.state, 'NOT_ENOUGH_DATA');
  assert.deepEqual(result.coverage, { total: 0, labeled: 0, unlabeled: 0 });
  assert.equal(result.trackingStatus, 'HEALTHY');
});

test('UNLABELED is honest and labels are never fabricated', () => {
  const result = matrix([item('a', { label: null })]);
  assert.equal(result.state, 'UNLABELED');
  assert.equal(result.ungrouped[0].state, 'UNLABELED');
  assert.equal(result.ungrouped[0].label, null);
  assert.match(result.ungrouped[0].reasons[0], /never inferred/);
});

test('COLLECTING_DATA applies immediately below minimum boundaries', () => {
  const result = matrix([item('a', { data: { impressions: 999, outbound_clicks: 19, link_clicks: 19, purchases: 4 } }), item('b', { data: { impressions: 999, outbound_clicks: 19, link_clicks: 19, purchases: 4 } })]);
  assert.equal(result.cells[0].state, 'COLLECTING_DATA');
  assert.ok(result.cells[0].items.every(value => value.state === 'COLLECTING_DATA'));
});

test('minimum upper-funnel boundary is COMPARABLE when relative gap is below threshold', () => {
  const result = matrix([
    item('a', { data: { impressions: 1000, outbound_clicks: 20, link_clicks: 20, purchases: 0, purchase_value: '0', spend: '10' } }),
    item('b', { data: { impressions: 1000, outbound_clicks: 22, link_clicks: 22, purchases: 0, purchase_value: '0', spend: '10' } }),
  ]);
  assert.equal(result.cells[0].comparisonMode, 'UPPER_FUNNEL');
  assert.ok(result.cells[0].items.every(value => value.state === 'COMPARABLE'));
});

test('leading, lagging, and middle inconclusive signals include comparator, samples, metric, and confidence', () => {
  const result = matrix([
    item('a', { data: { impressions: 2000, outbound_clicks: 80, link_clicks: 80, purchases: 8, purchase_value: '400', spend: '100' } }),
    item('b', { data: { impressions: 2000, outbound_clicks: 60, link_clicks: 60, purchases: 6, purchase_value: '180', spend: '100' } }),
    item('c', { data: { impressions: 2000, outbound_clicks: 55, link_clicks: 55, purchases: 5, purchase_value: '100', spend: '100' } }),
  ]);
  assert.equal(result.cells[0].items.find(value => value.adId === 'a')?.state, 'LEADING_SIGNAL');
  assert.equal(result.cells[0].items.find(value => value.adId === 'c')?.state, 'LAGGING_SIGNAL');
  assert.equal(result.cells[0].items.find(value => value.adId === 'b')?.state, 'INCONCLUSIVE');
  const evidence = result.cells[0].items[0].evidence!;
  assert.equal(evidence.metric, 'ROAS');
  assert.ok(evidence.comparatorAdId);
  assert.equal(evidence.sample.purchases, 8);
  assert.equal(evidence.confidence, 'MEDIUM');
  assert.match(evidence.explanation, /not a winner\/loser claim/);
});

test('tracking NOT_ENOUGH_DATA permits only low-confidence upper-funnel advice', () => {
  const result = matrix([
    item('a', { data: { outbound_clicks: 80, link_clicks: 80, purchases: 20, purchase_value: '800' } }),
    item('b', { data: { outbound_clicks: 25, link_clicks: 25, purchases: 5, purchase_value: '100' } }),
  ], 'NOT_ENOUGH_DATA');
  assert.equal(result.cells[0].comparisonMode, 'UPPER_FUNNEL');
  assert.equal(result.cells[0].confidence, 'LOW');
  assert.equal(result.cells[0].items[0].evidence?.metric, 'OUTBOUND_CTR');
  assert.match(result.trackingNote, /LOW confidence/);
});

test('tracking WARNING and CRITICAL block conversion comparisons but retain sufficient upper-funnel monitoring', () => {
  for (const status of ['WARNING', 'CRITICAL'] as const) {
    const result = matrix([item('a', { data: { outbound_clicks: 80 } }), item('b', { data: { outbound_clicks: 25 } })], status);
    assert.equal(result.cells[0].comparisonMode, 'UPPER_FUNNEL');
    assert.match(result.cells[0].confounders[0], /conversion-based comparisons are blocked/);
  }
});

test('different campaign, product, objective/audience context and singleton cells surface confounders', () => {
  const differentCampaign = label('b', { testGroup: 'Declared test', productIdentity: 'p2' });
  const firstDeclared = label('a', { testGroup: 'Declared test', productIdentity: 'p1' });
  const result = matrix([
    item('a', { label: firstDeclared, campaignId: 'c1', product: 'p1', audience: 'US' }),
    item('b', { label: differentCampaign, campaignId: 'c2', product: 'p2', audience: 'CA', objective: 'OUTCOME_TRAFFIC' }),
  ]);
  assert.equal(result.cells[0].state, 'NOT_COMPARABLE');
  assert.ok(result.cells[0].confounders.some(value => value.includes('Different products')));
  assert.ok(result.cells[0].confounders.some(value => value.includes('audience')));
  assert.ok(result.cells[0].confounders.some(value => value.includes('objectives')));
  assert.equal(matrix([item('a')]).cells[0].state, 'NOT_COMPARABLE');
  const periodMismatch = matrix([item('a'), item('b', { data: { date_start: '2026-09-01' } })]);
  assert.ok(periodMismatch.cells[0].confounders.some(value => value.includes('date windows')));
});

test('rollups are deterministic, weighted, and denominator-safe', () => {
  const zero = creativeMetrics(ad('z', { spend: '0', impressions: 0, outbound_clicks: 0, link_clicks: 0, purchases: 0, purchase_value: '0', frequency: '0' }));
  assert.equal(zero.outboundCtr, null); assert.equal(zero.cpa, null); assert.equal(zero.roas, null);
  const values = [creativeMetrics(ad('a')), creativeMetrics(ad('b', { spend: '50', impressions: 1000, outbound_clicks: 20, frequency: '2' }))];
  assert.deepEqual(rollupCreativeMetrics(values), rollupCreativeMetrics([...values].reverse()));
  assert.equal(rollupCreativeMetrics([zero]).frequency, null);
});

test('matrix is deterministic and immutable no-action policy preserves Phase 6 boundary', () => {
  const a = matrix([item('a'), item('b')]);
  const b = matrix([item('a'), item('b')]);
  assert.deepEqual(a, b);
  assert.deepEqual(a.automationPolicy, { mode: 'ADVICE_ONLY', actionTaken: false, campaignMutationAllowed: false, spendingActionAllowed: false });
  assert.match(a.phaseBoundary, /Phase 6/);
  assert.ok(!JSON.stringify(a).includes('CONFIRMED_WINNER'));
});
