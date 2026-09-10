import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { evaluateCampaignDraftReadiness, normalizeCampaignDraft } from '../lib/campaign-builder.ts';
import { materializePausedCampaign, postMetaCreationObject } from '../lib/campaign-materializer.ts';
import type { ProductEconomicsProfile } from '../lib/economics.ts';
import type { TrackingHealthSnapshot } from '../lib/tracking-health.ts';

const input = {
  campaignName: 'Test Campaign', mode: 'MODERN_BROAD', countries: ['US'], currency: 'USD', dailyBudget: 20, testDays: 5,
  pageId: '123', conversionSourceId: '456', adCopy: 'Copy', cta: 'SHOP_NOW', advanced: null,
  product: { source: 'SHOPIFY', storeId: 1, storeName: 'Store', productId: 'p1', variantId: '', title: 'Product', imageUrl: null,
    destinationUrl: 'https://store.example/products/product' },
  creative: { source: 'DIRECT_URL', id: 'direct-1', name: 'Main image', url: 'https://cdn.example/image.jpg', mediaType: 'IMAGE' },
};
const profile: ProductEconomicsProfile = { store_id: 1, product_id: 'p1', variant_id: '', product_title: 'Product', currency: 'USD',
  selling_price: 50, supplier_cost: 10, inbound_freight: 1, prep_receiving: 1, pick_pack: 2, outbound_shipping: 5,
  payment_fee_percent: 3, payment_fee_fixed: .3, refund_reserve_percent: 5, average_discount_percent: 0,
  other_variable_cost: 1, target_profit_margin_percent: 10 };
const tracking: TrackingHealthSnapshot = { status: 'HEALTHY', diagnosisEligible: true, scalingEligible: true, reasons: [], checks: [],
  periodStart: '2026-09-04', periodEnd: '2026-09-10', checkedAt: '2026-09-10T10:00:00.000Z', sourceCollectedAt: '2026-09-10T09:00:00.000Z',
  freshnessHours: 1, source: 'meta_shopify_read_only', totals: { impressions: 1, landingPageViews: 1, addToCart: 1, initiateCheckout: 1,
    purchases: 5, purchaseValue: 250, currency: 'USD', shopifyOrders: 5, shopifyNetRevenue: 250, shopifyRefunds: 0, shopifyCancellations: 0 } };

test('lazy draft schema, idempotent local save, strict review, reservation, and partial failure round-trip', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sellora-campaign-drafts-'));
  const previous = process.env.TURSO_DATABASE_URL;
  process.env.TURSO_DATABASE_URL = `file:${join(directory, 'test.db')}`;
  const originalFetch = globalThis.fetch;
  let externalCalls = 0;
  globalThis.fetch = (async () => { externalCalls++; throw new Error('External fetch should not run'); }) as typeof fetch;
  try {
    const db = await import(`../lib/db.ts?campaign-draft-db=${Date.now()}`);
    const store = await import(`../lib/campaign-draft-store.ts?campaign-draft-store=${Date.now()}`);
    await store.bootstrapCampaignDraftSchema(db.execute);
    await store.bootstrapCampaignDraftSchema(db.execute);
    const tables = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'meta_campaign_draft%'");
    assert.deepEqual(tables.rows.map((row: Record<string, unknown>) => String(row.name)).sort(),
      ['meta_campaign_draft_attempts', 'meta_campaign_draft_audit', 'meta_campaign_drafts']);

    const normalized = normalizeCampaignDraft(input);
    const readiness = evaluateCampaignDraftReadiness({ draft: normalized, accountId: 'act1', profile, tracking });
    const first = await store.saveCampaignDraft({ id: 'draft_test_001', normalized, readiness }, db.execute);
    assert.equal(first.created, true);
    assert.equal(first.draft.version, 1);
    assert.equal(externalCalls, 0);
    const same = await store.saveCampaignDraft({ id: 'draft_test_001', expectedVersion: 1, normalized,
      readiness: { ...readiness, tracking: { ...readiness.tracking, freshnessHours: 2 } } }, db.execute);
    assert.equal(same.changed, false);
    assert.equal(same.draft.version, 1);
    assert.equal(externalCalls, 0);

    const reviewed = await store.reviewCampaignDraft({ id: first.draft.id, expectedVersion: 1, readiness }, db.execute);
    assert.equal(reviewed.status, 'REVIEWED');
    assert.equal(reviewed.reviewDigest?.length, 64);
    assert.throws(() => store.assertReviewedDraft(reviewed, { version: 2, reviewDigest: reviewed.reviewDigest! }), /version is stale/);
    assert.throws(() => store.assertReviewedDraft(reviewed, { version: 1, reviewDigest: 'tampered' }), /digest is stale or invalid/);

    const reserved = await store.reserveCampaignMaterialization({ id: reviewed.id, version: 1, reviewDigest: reviewed.reviewDigest! }, db.execute);
    assert.equal(reserved.reserved, true);
    const duplicate = await store.reserveCampaignMaterialization({ id: reviewed.id, version: 1, reviewDigest: reviewed.reviewDigest! }, db.execute);
    assert.equal(duplicate.reserved, false);
    assert.equal(duplicate.draft.status, 'MATERIALIZING');

    await store.checkpointCampaignMaterialization({ id: reviewed.id, state: 'CAMPAIGN_CREATED_PAUSED',
      meta: { campaignId: 'cmp1', adSetId: null, creativeId: null, adId: null } }, db.execute);
    const partial = await store.recordCampaignMaterialization({ id: reviewed.id, status: 'PARTIAL_FAILURE',
      meta: { campaignId: 'cmp1', adSetId: null, creativeId: null, adId: null }, error: 'Ad set rejected' }, db.execute);
    assert.equal(partial.status, 'PARTIAL_FAILURE');
    assert.equal(partial.meta.campaignId, 'cmp1');
    assert.equal(partial.error, 'Ad set rejected');
    const noBlindRetry = await store.reserveCampaignMaterialization({ id: reviewed.id, version: 1, reviewDigest: reviewed.reviewDigest! }, db.execute);
    assert.equal(noBlindRetry.reserved, false);
    assert.equal(noBlindRetry.draft.status, 'PARTIAL_FAILURE');
    const attempts = await db.execute('SELECT state FROM meta_campaign_draft_attempts WHERE draft_id = ? ORDER BY id', [reviewed.id]);
    assert.deepEqual(attempts.rows.map((row: Record<string, unknown>) => row.state), ['RESERVED', 'CAMPAIGN_CREATED_PAUSED', 'PARTIAL_FAILURE']);
    const events = await store.loadCampaignDraftEvents(reviewed.id, db.execute);
    assert.deepEqual(events.map((event: { eventType: string }) => event.eventType),
      ['LOCAL_DRAFT_CREATED', 'FINAL_REVIEW_CONFIRMED', 'META_MATERIALIZATION_RESERVED', 'CAMPAIGN_CREATED_PAUSED', 'PARTIAL_FAILURE']);
  } finally {
    globalThis.fetch = originalFetch;
    if (previous === undefined) delete process.env.TURSO_DATABASE_URL; else process.env.TURSO_DATABASE_URL = previous;
    await rm(directory, { recursive: true, force: true });
  }
});

test('Meta creation transport uses the auth header and never puts a token in URL/body', async () => {
  let requestedUrl = '';
  let requestedInit: RequestInit | undefined;
  const mockFetch = (async (url: string | URL | Request, init?: RequestInit) => {
    requestedUrl = String(url); requestedInit = init; return Response.json({ id: 'created-1' });
  }) as typeof fetch;
  const result = await postMetaCreationObject('/act_1/campaigns', 'private-token', { status: 'PAUSED' }, mockFetch);
  assert.equal(result.id, 'created-1');
  assert.equal(new Headers(requestedInit?.headers).get('authorization'), 'Bearer private-token');
  assert.equal(requestedUrl.includes('private-token'), false);
  assert.equal(String(requestedInit?.body).includes('private-token'), false);
});

test('materializer builds four PAUSED posts, checkpoints IDs, maps only Shopify, and never retries partial failure', async () => {
  const normalized = normalizeCampaignDraft(input);
  const calls: Array<{ path: string; body: Record<string, unknown> }> = [];
  const checkpoints: string[] = [];
  let mappingCampaign: string | null = null;
  const ids = ['campaign-1', 'adset-1', 'creative-1', 'ad-1'];
  const success = await materializePausedCampaign({ draft: normalized, accountId: '99',
    post: async (path, body) => { calls.push({ path, body }); return { id: ids[calls.length - 1] }; },
    checkpoint: async state => { checkpoints.push(state); }, saveShopifyMapping: async campaignId => { mappingCampaign = campaignId; } });
  assert.equal(success.status, 'CREATED_PAUSED');
  assert.equal(calls.length, 4);
  assert.equal(calls[0].body.status, 'PAUSED');
  assert.equal(calls[1].body.status, 'PAUSED');
  assert.equal(calls[3].body.status, 'PAUSED');
  assert.deepEqual(calls[1].body.promoted_object, { pixel_id: '456', custom_event_type: 'PURCHASE' });
  assert.equal(mappingCampaign, 'campaign-1');
  assert.deepEqual(checkpoints, ['CAMPAIGN_CREATED_PAUSED', 'ADSET_CREATED_PAUSED', 'CREATIVE_CREATED', 'AD_CREATED_PAUSED']);

  let partialCalls = 0;
  const partial = await materializePausedCampaign({ draft: normalized, accountId: '99', post: async () => {
    partialCalls++;
    if (partialCalls === 2) throw new Error('Meta rejected ad set');
    return { id: 'campaign-partial' };
  } });
  assert.equal(partial.status, 'PARTIAL_FAILURE');
  assert.equal(partial.ids.campaignId, 'campaign-partial');
  assert.equal(partial.ids.adSetId, null);
  assert.equal(partialCalls, 2);
});
