import assert from 'node:assert/strict';
import test from 'node:test';

import {
  computeROAS,
  enrichMetrics,
  getAds,
  getCampaigns,
  getPurchaseCount,
  getTrackingConfiguration,
  setObjectStatus,
  type MetaInsights,
} from '../lib/meta-ads.ts';

test('computes purchase count and ROAS from Meta action arrays', () => {
  const insights: MetaInsights = {
    spend: '25.00',
    impressions: '1000',
    reach: '800',
    clicks: '30',
    ctr: '3.0',
    cpc: '0.83',
    frequency: '1.25',
    actions: [{ action_type: 'purchase', value: '2' }],
    action_values: [{ action_type: 'purchase', value: '75.00' }],
  };

  assert.equal(getPurchaseCount(insights), 2);
  assert.equal(computeROAS(insights), 3);
});

test('normalizes funnel, efficiency, and value metrics', () => {
  const metrics = enrichMetrics({
    date_start: '2026-09-01',
    date_stop: '2026-09-07',
    spend: '50.00',
    impressions: '2000',
    reach: '1500',
    clicks: '100',
    inline_link_clicks: '80',
    ctr: '5',
    cpc: '0.50',
    cpm: '25',
    frequency: '1.33',
    outbound_clicks: [{ action_type: 'outbound_click', value: '70' }],
    outbound_clicks_ctr: [{ action_type: 'outbound_click', value: '3.5' }],
    actions: [
      { action_type: 'landing_page_view', value: '60' },
      { action_type: 'add_to_cart', value: '12' },
      { action_type: 'initiate_checkout', value: '6' },
      { action_type: 'purchase', value: '2' },
    ],
    action_values: [{ action_type: 'purchase', value: '150.00' }],
  });

  assert.deepEqual(metrics, {
    spend: '50.00', impressions: 2000, reach: 1500, clicks: 100,
    link_clicks: 80, outbound_clicks: 70, ctr: '5.00', outbound_ctr: '3.50',
    cpc: '0.50', cpm: '25.00', frequency: '1.33', landing_page_views: 60,
    add_to_cart: 12, initiate_checkout: 6, purchases: 2,
    purchase_value: '150.00', cpa: '25.00', roas: '3.00', aov: '75.00',
    date_start: '2026-09-01', date_stop: '2026-09-07',
  });
});

test('sends Meta read token in Authorization header, never in URL', async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = '';
  let requestedInit: RequestInit | undefined;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    requestedUrl = String(input);
    requestedInit = init;
    return Response.json({ data: [] });
  }) as typeof fetch;

  try {
    await getCampaigns('12345', 'private-token', 'last_7d');
    assert.equal(new URL(requestedUrl).searchParams.has('access_token'), false);
    assert.equal(new Headers(requestedInit?.headers).get('authorization'), 'Bearer private-token');
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('does not treat an empty legacy Pixel list as proof that no Dataset exists', async () => {
  const originalFetch = globalThis.fetch;
  globalThis.fetch = (async (input: string | URL | Request) => {
    const url = new URL(String(input));
    return Response.json(url.pathname.endsWith('/adspixels') ? { data: [] } : { currency: 'USD' });
  }) as typeof fetch;

  try {
    const configuration = await getTrackingConfiguration('12345', 'private-token');
    assert.equal(configuration.pixelConfigured, null);
    assert.equal(configuration.pixelCount, 0);
    assert.match(configuration.configurationExplanation, /Meta Dataset/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('requests ads with creative and funnel insight fields', async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = '';
  globalThis.fetch = (async (input: string | URL | Request) => {
    requestedUrl = String(input);
    return Response.json({ data: [] });
  }) as typeof fetch;

  try {
    await getAds('campaign-1', 'private-token', 'today');
    const fields = new URL(requestedUrl).searchParams.get('fields') ?? '';
    assert.match(fields, /adset_id/);
    assert.match(fields, /creative\{id,name,thumbnail_url/);
    assert.match(fields, /landing_page_view|actions/);
    assert.match(fields, /cpm/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('sends Meta mutation token in Authorization header, never in body', async () => {
  const originalFetch = globalThis.fetch;
  let requestedBody = '';
  let requestedInit: RequestInit | undefined;
  globalThis.fetch = (async (_input: string | URL | Request, init?: RequestInit) => {
    requestedInit = init;
    requestedBody = String(init?.body ?? '');
    return Response.json({ success: true });
  }) as typeof fetch;

  try {
    await setObjectStatus('campaign-1', 'PAUSED', 'private-token');
    assert.equal(new Headers(requestedInit?.headers).get('authorization'), 'Bearer private-token');
    assert.deepEqual(JSON.parse(requestedBody), { status: 'PAUSED' });
    assert.equal(requestedBody.includes('private-token'), false);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
