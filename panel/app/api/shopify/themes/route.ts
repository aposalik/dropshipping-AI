import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { listThemes } from '@/lib/shopify-graphql';

interface StoreRow {
  id: number; name: string; shop_domain: string; access_token: string;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const storeId = searchParams.get('store_id');
  if (!storeId) return NextResponse.json({ error: 'store_id required' }, { status: 400 });

  const store = (await execute('SELECT * FROM shopify_stores WHERE id = ?', [storeId])).rows[0] as unknown as StoreRow | undefined;
  if (!store) return NextResponse.json({ error: 'Store not found' }, { status: 404 });

  try {
    const themes = await listThemes(store.shop_domain, store.access_token);
    const sorted = themes.sort((a, b) => {
      // main first, then by updated_at desc
      if (a.role === 'main') return -1;
      if (b.role === 'main') return 1;
      return new Date(b.updated_at).getTime() - new Date(a.updated_at).getTime();
    });
    return NextResponse.json({ themes: sorted });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
