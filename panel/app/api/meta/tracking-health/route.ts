import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSetting } from '@/lib/db';
import { enrichCampaign, getCampaigns, getTrackingConfiguration, parseDatePreset } from '@/lib/meta-ads';
import { fetchShopifyOrders, type ShopifyStoreCredential } from '@/lib/shopify-admin';
import { saveShopifyOrders } from '@/lib/economics-store';
import { evaluateAccountTracking, loadCurrentTrackingSnapshot, loadTrackingHistory, saveTrackingSnapshot } from '@/lib/tracking-health-store';

export const maxDuration = 55;

async function credentials() {
  return {
    accountId: ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim(),
    token: ((await getSetting('meta_system_user_token')) ?? '').trim(),
  };
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId } = await credentials();
  if (!accountId) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  const datePreset = parseDatePreset(req.nextUrl.searchParams.get('date_preset'));
  const limit = Number.parseInt(req.nextUrl.searchParams.get('limit') ?? '30', 10) || 30;
  const [current, history] = await Promise.all([
    loadCurrentTrackingSnapshot(accountId, datePreset),
    loadTrackingHistory(accountId, datePreset, limit),
  ]);
  return NextResponse.json({ current, history, date_preset: datePreset });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId, token } = await credentials();
  if (!accountId || !token) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  const datePreset = parseDatePreset(req.nextUrl.searchParams.get('date_preset'));
  const days = datePreset === 'today' ? 1 : datePreset === 'last_7d' ? 7 : 30;
  const since = new Date(Date.now() - (days - 1) * 86_400_000).toISOString().slice(0, 10) + 'T00:00:00Z';

  const stores = (await execute(
    'SELECT id, name, shop_domain, access_token FROM shopify_stores WHERE active = 1 ORDER BY id',
  )).rows as unknown as ShopifyStoreCredential[];
  const storeResults = await Promise.all(stores.map(async store => {
    try {
      const orders = await fetchShopifyOrders(store, since);
      await saveShopifyOrders(store, orders);
      return { store_id: store.id, ok: true, orders: orders.length };
    } catch (error: unknown) {
      return { store_id: store.id, ok: false, orders: 0, error: error instanceof Error ? error.message : 'Shopify read failed' };
    }
  }));

  let campaigns: ReturnType<typeof enrichCampaign>[] = [];
  let metaReachable = false;
  let metaCurrency: string | null = null;
  let pixelConfigured: boolean | null = null;
  let pixelCount: number | null = null;
  let pixelConfigurationExplanation = 'Pixel/dataset configuration was not evaluated.';
  let metaError: string | null = null;
  try {
    campaigns = (await getCampaigns(accountId, token, datePreset)).map(enrichCampaign);
    metaReachable = true;
    const configuration = await getTrackingConfiguration(accountId, token);
    metaCurrency = configuration.currency;
    pixelConfigured = configuration.pixelConfigured;
    pixelCount = configuration.pixelCount;
    pixelConfigurationExplanation = configuration.configurationExplanation;
  } catch (error: unknown) {
    metaError = error instanceof Error ? error.message : 'Meta read failed';
  }

  const snapshot = await evaluateAccountTracking({
    accountId, datePreset, campaigns, metaReachable, metaCurrency, pixelConfigured, pixelCount,
    pixelConfigurationExplanation,
    shopifySourceComplete: stores.length > 0 && storeResults.every(result => result.ok),
  });
  await saveTrackingSnapshot(accountId, datePreset, snapshot);
  return NextResponse.json({
    ok: snapshot.status === 'HEALTHY', snapshot,
    reads: { campaigns: campaigns.length, stores: storeResults, meta_error: metaError },
    write_policy: 'read_only_external_apis',
  });
}
