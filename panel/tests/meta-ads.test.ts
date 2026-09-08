import assert from 'node:assert/strict';
import test from 'node:test';

import {
  computeROAS,
  getCampaigns,
  getPurchaseCount,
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
