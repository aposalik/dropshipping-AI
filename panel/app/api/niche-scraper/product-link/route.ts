import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { rankShopifyCandidates, type ShopifyCandidate, type LinkStatus } from '@/lib/niche-product-link';

interface Store { id: number; name: string; shop_domain: string; access_token: string }

async function candidatesFor(store: Store): Promise<ShopifyCandidate[]> {
  const candidates: ShopifyCandidate[] = [];
  let url: string | null = `https://${store.shop_domain}/admin/api/2026-07/products.json?limit=250&fields=id,title,images`;
  while (url) {
    const response: Response = await fetch(url, { headers: { 'X-Shopify-Access-Token': store.access_token }, cache: 'no-store' });
    if (!response.ok) return candidates;
    const body = await response.json() as { products?: Array<{ id: string | number; title: string; images?: Array<{ src: string }> }> };
    candidates.push(...(body.products ?? []).map(product => ({ id: String(product.id), title: product.title, image: product.images?.[0]?.src ?? null, storeId: store.id, storeName: store.name })));
    url = response.headers.get('link')?.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
  }
  return candidates;
}

export async function GET(req: NextRequest) {
  if (!await getSession()) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const productKey = req.nextUrl.searchParams.get('productKey')?.trim();
  const productName = req.nextUrl.searchParams.get('productName')?.trim();
  if (!productKey || !productName) return NextResponse.json({ error: 'productKey and productName are required' }, { status: 400 });
  const links = await execute('SELECT * FROM niche_product_shopify_links WHERE niche_product_key = ? ORDER BY updated_at DESC', [productKey]);
  const confirmed = links.rows.find(row => row['status'] === 'confirmed') ?? null;
  const rejected = new Set(links.rows.filter(row => row['status'] === 'rejected').map(row => `${row['store_id']}:${row['shopify_product_id']}`));
  const stores = (await execute('SELECT id, name, shop_domain, access_token FROM shopify_stores WHERE active = 1 ORDER BY id')).rows as unknown as Store[];
  const products = (await Promise.all(stores.map(candidatesFor))).flat().filter(candidate => !rejected.has(`${candidate.storeId}:${candidate.id}`));
  return NextResponse.json({ link: confirmed, suggestions: confirmed ? [] : rankShopifyCandidates(productName, products).slice(0, 8), stores: stores.map(({ id, name }) => ({ id, name })) });
}

export async function POST(req: NextRequest) {
  if (!await getSession()) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const body = await req.json().catch(() => null) as null | { productKey?: string; productName?: string; storeId?: number; shopifyProductId?: string; shopifyProductTitle?: string; confidence?: number; status?: LinkStatus };
  if (!body || !body.productKey || !body.productName || !body.storeId || !body.shopifyProductId || !body.shopifyProductTitle || !['confirmed', 'rejected'].includes(body.status ?? '')) {
    return NextResponse.json({ error: 'Malformed product link' }, { status: 400 });
  }
  await execute(
    `INSERT INTO niche_product_shopify_links
      (niche_product_key, niche_product_name, store_id, shopify_product_id, shopify_product_title, match_confidence, match_method, status)
     VALUES (?, ?, ?, ?, ?, ?, 'title', ?)
     ON CONFLICT(niche_product_key, store_id) DO UPDATE SET
      niche_product_name = excluded.niche_product_name,
      shopify_product_id = excluded.shopify_product_id,
      shopify_product_title = excluded.shopify_product_title,
      match_confidence = excluded.match_confidence,
      match_method = excluded.match_method,
      status = excluded.status,
      updated_at = datetime('now')`,
    [body.productKey, body.productName, body.storeId, body.shopifyProductId, body.shopifyProductTitle, Number(body.confidence ?? 0), body.status!]
  );
  if (body.status === 'confirmed') {
    await execute(`UPDATE niche_product_shopify_links SET status = 'rejected', updated_at = datetime('now') WHERE niche_product_key = ? AND store_id <> ? AND status = 'confirmed'`, [body.productKey, body.storeId]);
  }
  return NextResponse.json({ ok: true, status: body.status });
}
