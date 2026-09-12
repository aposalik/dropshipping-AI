import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { saveShopifyOrders } from '@/lib/economics-store';
import { fetchShopifyOrders, type ShopifyStoreCredential } from '@/lib/shopify-admin';

export const maxDuration = 55;

function parseDays(value: string | null): number {
  const parsed = Number.parseInt(value ?? '30', 10);
  return Number.isInteger(parsed) ? Math.min(60, Math.max(1, parsed)) : 30;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const days = parseDays(req.nextUrl.searchParams.get('days'));
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const stores = (await execute(
    'SELECT id, name, shop_domain, access_token FROM shopify_stores WHERE active = 1 ORDER BY id',
  )).rows as unknown as ShopifyStoreCredential[];

  if (stores.length === 0) {
    return NextResponse.json({ error: 'No active Shopify store is connected' }, { status: 400 });
  }

  const results = await Promise.all(stores.map(async store => {
    try {
      const orders = await fetchShopifyOrders(store, since);
      const saved = await saveShopifyOrders(store, orders);
      return { store_id: store.id, store: store.name, ok: true, orders: saved };
    } catch (error: unknown) {
      return {
        store_id: store.id,
        store: store.name,
        ok: false,
        orders: 0,
        error: error instanceof Error ? error.message : 'Shopify order sync failed',
      };
    }
  }));

  const failed = results.filter(result => !result.ok);
  return NextResponse.json({
    ok: failed.length === 0,
    days,
    orders: results.reduce((sum, result) => sum + result.orders, 0),
    stores: results,
    warning: failed.length > 0
      ? 'One or more stores could not be read. Reconnect the Shopify app if read_orders is missing.'
      : null,
  }, { status: failed.length === stores.length ? 502 : 200 });
}
