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

  // Normalize: strip protocol, trailing slash, lowercase, ensure .myshopify.com
  let normDomain = shop_domain.trim().toLowerCase()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '')
    .replace(/\/.+$/, '');
  if (!normDomain.includes('.')) normDomain = `${normDomain}.myshopify.com`;

  try {
    // Upsert by domain — friendlier than a raw UNIQUE constraint error
    const existing = (await execute(
      'SELECT id FROM shopify_stores WHERE shop_domain = ?',
      [normDomain],
    )).rows[0] as unknown as { id: number } | undefined;
    if (existing) {
      await execute(
        'UPDATE shopify_stores SET name = ?, access_token = ?, api_key = ?, api_secret = ?, active = 1 WHERE id = ?',
        [name, access_token, api_key || '', api_secret || '', existing.id],
      );
      return NextResponse.json({ id: existing.id, updated: true });
    }
    const result = await execute(
      'INSERT INTO shopify_stores (name, shop_domain, access_token, api_key, api_secret) VALUES (?, ?, ?, ?, ?)',
      [name, normDomain, access_token, api_key || '', api_secret || '']
    );
    return NextResponse.json({ id: result.lastInsertRowid });
  } catch (e: unknown) {
    const msg = e instanceof Error ? e.message : String(e);
    return NextResponse.json({ error: msg }, { status: 400 });
  }
}

export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

  await execute('DELETE FROM shopify_stores WHERE id = ?', [id]);
  return NextResponse.json({ ok: true });
}
