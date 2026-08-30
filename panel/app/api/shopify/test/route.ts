import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { shop_domain, access_token } = await req.json();
  const domain = shop_domain.replace(/^https?:\/\//, '');

  try {
    const res = await fetch(`https://${domain}/admin/api/2024-01/shop.json`, {
      headers: { 'X-Shopify-Access-Token': access_token },
    });
    if (!res.ok) return NextResponse.json({ ok: false, error: `Status ${res.status}` });
    const data = await res.json() as { shop: { name: string; email: string } };
    return NextResponse.json({ ok: true, shop: data.shop });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : String(e) });
  }
}
