import test from 'node:test';
import assert from 'node:assert/strict';
import { MissingTrendTrackKeyError, TrendTrackClient } from '../lib/trendtrack/client.ts';

const jsonResponse = (body: unknown, status = 200, headers: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...headers } });

test('measures paid request cost from before/after balance delta, not credit headers', async () => {
  const calls: string[] = [];
  const responses = [
    jsonResponse({ credits: { totalRemaining: 100 } }),
    jsonResponse({ data: [{ id: 'a' }] }, 200, { 'X-Credits-Used': '999' }),
    jsonResponse({ credits: { totalRemaining: 93 } }),
  ];
  const fetcher: typeof fetch = async input => {
    calls.push(String(input));
    return responses.shift()!;
  };
  const client = new TrendTrackClient({ apiKey: 'server-only-test-key', fetcher });
  const result = await client.meteredRequest<{ data: Array<{ id: string }> }>('/v1/ads/query', {
    method: 'POST', body: { limit: 1 },
  });

  assert.deepEqual(calls.map(url => new URL(url).pathname), ['/v1/usage', '/v1/ads/query', '/v1/usage']);
  assert.equal(result.actualCredits, 7);
  assert.equal(result.ok, true);
});

test('checks usage after a failed paid response', async () => {
  const responses = [
    jsonResponse({ data: { total: { remaining: 50 } } }),
    jsonResponse({ error: { message: 'upstream failed' } }, 500),
    jsonResponse({ data: { total: { remaining: 48 } } }),
  ];
  let calls = 0;
  const client = new TrendTrackClient({ apiKey: 'server-only-test-key', fetcher: async () => { calls += 1; return responses.shift()!; } });
  const result = await client.meteredRequest('/v1/ads/query', { method: 'POST', body: { limit: 1 } });
  assert.equal(calls, 3);
  assert.equal(result.ok, false);
  assert.equal(result.actualCredits, 2);
  assert.match(result.error ?? '', /upstream failed/i);
});

test('normalizes the unmetered usage endpoint balance as remaining credits', async () => {
  let request: { url: string; init?: RequestInit } | null = null;
  const client = new TrendTrackClient({
    apiKey: 'server-only-test-key',
    fetcher: async (input, init) => {
      request = { url: String(input), init };
      return jsonResponse({ credits: { totalRemaining: 321, recurring: { remaining: 300 }, topup: { balance: 21 } } });
    },
  });

  const usage = await client.getUsage();
  assert.equal(new URL(request!.url).pathname, '/v1/usage');
  assert.equal(request!.init?.method, undefined);
  assert.equal(usage.totalRemaining, 321);
  assert.equal(usage.includedRemaining, 300);
  assert.equal(usage.topupRemaining, 21);
});

test('reports missing key before making any network request', async () => {
  let calls = 0;
  const client = new TrendTrackClient({ apiKey: '', fetcher: async () => { calls += 1; return jsonResponse({}); } });
  await assert.rejects(() => client.getUsage(), MissingTrendTrackKeyError);
  assert.equal(calls, 0);
});
