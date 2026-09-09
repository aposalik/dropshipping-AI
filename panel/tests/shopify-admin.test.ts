import assert from 'node:assert/strict';
import test from 'node:test';

import { fetchShopifyOrders, fetchShopifyProducts } from '../lib/shopify-admin.ts';

const store = { id: 1, name: 'Store', shop_domain: 'example.myshopify.com', access_token: 'private-shopify-token' };

test('sends Shopify token only in the access-token header', async () => {
  const originalFetch = globalThis.fetch;
  const requests: Array<{ url: string; headers: Headers }> = [];
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    requests.push({ url: String(input), headers: new Headers(init?.headers) });
    return Response.json({ products: [] });
  }) as typeof fetch;

  try {
    await fetchShopifyProducts(store);
    assert.equal(requests.length, 1);
    assert.equal(new URL(requests[0].url).searchParams.has('access_token'), false);
    assert.equal(requests[0].headers.get('x-shopify-access-token'), 'private-shopify-token');
    assert.match(new URL(requests[0].url).searchParams.get('fields') ?? '', /handle/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('requests orders with attribution, refunds, and line-item fields', async () => {
  const originalFetch = globalThis.fetch;
  let requestedUrl = '';
  globalThis.fetch = (async (input: string | URL | Request) => {
    requestedUrl = String(input);
    return Response.json({ orders: [] });
  }) as typeof fetch;

  try {
    await fetchShopifyOrders(store, '2026-09-01T00:00:00.000Z');
    const url = new URL(requestedUrl);
    const fields = url.searchParams.get('fields') ?? '';
    assert.equal(url.searchParams.get('status'), 'any');
    assert.equal(url.searchParams.get('created_at_min'), '2026-09-01T00:00:00.000Z');
    assert.match(fields, /landing_site/);
    assert.match(fields, /refunds/);
    assert.match(fields, /line_items/);
  } finally {
    globalThis.fetch = originalFetch;
  }
});

test('follows Shopify cursor pagination', async () => {
  const originalFetch = globalThis.fetch;
  let calls = 0;
  globalThis.fetch = (async () => {
    calls += 1;
    if (calls === 1) {
      return new Response(JSON.stringify({ products: [{ id: 1 }] }), {
        headers: { 'Content-Type': 'application/json', Link: '<https://example.myshopify.com/next>; rel="next"' },
      });
    }
    return Response.json({ products: [{ id: 2 }] });
  }) as typeof fetch;

  try {
    const products = await fetchShopifyProducts(store);
    assert.equal(calls, 2);
    assert.deepEqual(products.map(product => product.id), [1, 2]);
  } finally {
    globalThis.fetch = originalFetch;
  }
});
