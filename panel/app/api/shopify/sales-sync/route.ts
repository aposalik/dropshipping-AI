import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { syncShopifyStore, type ShopifyStoreForSync } from '@/lib/shopify-sales-sync';

export const maxDuration = 60;

async function run(storeId: number | null) {
  const result = storeId
    ? await execute('SELECT id, shop_domain, access_token, granted_scopes FROM shopify_stores WHERE active = 1 AND id = ?', [storeId])
    : await execute('SELECT id, shop_domain, access_token, granted_scopes FROM shopify_stores WHERE active = 1 ORDER BY id');
  if (storeId && result.rows.length === 0) return NextResponse.json({ error: 'Store not found' }, { status: 404 });
  const progress = [];
  for (const row of result.rows) progress.push(await syncShopifyStore(row as unknown as ShopifyStoreForSync));
  return NextResponse.json({ progress });
}

export async function POST(req: NextRequest) {
  if (!await getSession()) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await req.json().catch(() => ({})) as { storeId?: unknown };
    const storeId = body.storeId == null ? null : Number(body.storeId);
    if (storeId != null && (!Number.isInteger(storeId) || storeId <= 0)) return NextResponse.json({ error: 'Invalid storeId' }, { status: 400 });
    return await run(storeId);
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Sync failed' }, { status: 500 });
  }
}

/* Vercel Cron invokes GET hourly. Session cookies are inappropriate for a
   scheduler, so this path requires the platform-provided bearer secret. */
export async function GET(req: NextRequest) {
  const secret = process.env.CRON_SECRET;
  if (!secret || req.headers.get('authorization') !== `Bearer ${secret}`) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try { return await run(null); }
  catch (error) { return NextResponse.json({ error: error instanceof Error ? error.message : 'Sync failed' }, { status: 500 }); }
}
