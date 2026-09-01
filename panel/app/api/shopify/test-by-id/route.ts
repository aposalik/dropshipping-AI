import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

interface ShopifyStore {
  shop_domain: string;
  access_token: string;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { storeId } = await req.json();
  const store = (await execute('SELECT shop_domain, access_token FROM shopify_stores WHERE id = ?', [storeId])).rows[0] as unknown as ShopifyStore | undefined;
  if (!store) return NextResponse.json({ ok: false, error: 'Store not found' });

  try {
    const res = await fetch(`https://${store.shop_domain}/admin/api/2024-01/shop.json`, {
      headers: { 'X-Shopify-Access-Token': store.access_token },
    });
    if (!res.ok) return NextResponse.json({ ok: false, error: `Status ${res.status}` });
    const data = await res.json() as { shop: { name: string; email: string } };
    return NextResponse.json({ ok: true, shop: data.shop });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
}
