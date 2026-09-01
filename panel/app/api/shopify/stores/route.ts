import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const stores = (await execute('SELECT id, name, shop_domain, active, created_at FROM shopify_stores ORDER BY id')).rows;
  return NextResponse.json(stores);
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { name, shop_domain, access_token, api_key, api_secret } = await req.json();
  if (!name || !shop_domain || !access_token) {
    return NextResponse.json({ error: 'name, shop_domain, access_token required' }, { status: 400 });
  }

  try {
    const result = await execute(
      'INSERT INTO shopify_stores (name, shop_domain, access_token, api_key, api_secret) VALUES (?, ?, ?, ?, ?)',
      [name, shop_domain.replace(/^https?:\/\//, ''), access_token, api_key || '', api_secret || '']
    );
    return NextResponse.json({ id: result.lastInsertRowid });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}
