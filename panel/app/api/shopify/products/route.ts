import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

interface ShopifyStore {
  id: number;
  name: string;
  shop_domain: string;
  access_token: string;
}

interface ShopifyVariant {
  id: number;
  title: string;
  price: string;
  compare_at_price: string | null;
  inventory_quantity: number;
  sku: string;
}

interface ShopifyImage {
  src: string;
  alt: string | null;
}

interface ShopifyProduct {
  id: number;
  title: string;
  body_html: string;
  vendor: string;
  product_type: string;
  status: string;
  tags: string;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  variants: ShopifyVariant[];
  images: ShopifyImage[];
}

async function fetchStoreProducts(store: ShopifyStore): Promise<ShopifyProduct[]> {
  const all: ShopifyProduct[] = [];
  let url: string | null =
    `https://${store.shop_domain}/admin/api/2024-01/products.json?limit=250&fields=id,title,body_html,vendor,product_type,status,tags,created_at,updated_at,published_at,variants,images`;

  while (url) {
    const res: Response = await fetch(url, {
      headers: {
        'X-Shopify-Access-Token': store.access_token,
        'Content-Type': 'application/json',
      },
    });
    if (!res.ok) throw new Error(`Shopify API ${res.status} for ${store.shop_domain}`);
    const data = await res.json() as { products: ShopifyProduct[] };
    all.push(...(data.products || []));

    // Shopify cursor pagination via Link header
    const link: string = res.headers.get('Link') ?? '';
    const next: string | null = link.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
    url = next;
  }

  return all;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const storeId = searchParams.get('store_id'); // optional filter by store
  const statusFilter = searchParams.get('status') || 'any';
  const search = (searchParams.get('q') || '').toLowerCase();

  const query = storeId
    ? 'SELECT id, name, shop_domain, access_token FROM shopify_stores WHERE active = 1 AND id = ?'
    : 'SELECT id, name, shop_domain, access_token FROM shopify_stores WHERE active = 1';

  const stores = storeId
    ? (await execute(query, [storeId])).rows as unknown as ShopifyStore[]
    : (await execute(query)).rows as unknown as ShopifyStore[];

  if (stores.length === 0) {
    return NextResponse.json({ products: [], stores: [], total: 0 });
  }

  const results: Array<{
    id: number;
    shopifyId: number;
    title: string;
    vendor: string;
    productType: string;
    status: string;
    tags: string[];
    price: string;
    compareAtPrice: string | null;
    inventory: number;
    variantCount: number;
    image: string | null;
    bodyHtml: string | null;
    createdAt: string;
    updatedAt: string;
    publishedAt: string | null;
    storeName: string;
    storeDomain: string;
    storeId: number;
  }> = [];

  await Promise.all(
    stores.map(async store => {
      try {
        const products = await fetchStoreProducts(store);
        products.forEach(p => {
          const firstVariant = p.variants?.[0];
          results.push({
            id: p.id,
            shopifyId: p.id,
            title: p.title,
            vendor: p.vendor,
            productType: p.product_type,
            status: p.status,
            tags: p.tags ? p.tags.split(',').map(t => t.trim()).filter(Boolean) : [],
            price: firstVariant?.price ?? '0',
            compareAtPrice: firstVariant?.compare_at_price ?? null,
            inventory: p.variants.reduce((s, v) => s + (v.inventory_quantity || 0), 0),
            variantCount: p.variants.length,
            image: p.images?.[0]?.src ?? null,
            bodyHtml: p.body_html ?? null,
            createdAt: p.created_at,
            updatedAt: p.updated_at,
            publishedAt: p.published_at,
            storeName: store.name,
            storeDomain: store.shop_domain,
            storeId: store.id,
          });
        });
      } catch {
        // skip unreachable store
      }
    })
  );

  let filtered = results;

  if (statusFilter !== 'any') {
    filtered = filtered.filter(p => p.status === statusFilter);
  }

  if (search) {
    filtered = filtered.filter(p =>
      p.title.toLowerCase().includes(search) ||
      p.vendor.toLowerCase().includes(search) ||
      p.productType.toLowerCase().includes(search) ||
      p.tags.some(t => t.toLowerCase().includes(search))
    );
  }

  filtered.sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime());

  const storeList = stores.map(s => ({ id: s.id, name: s.name, domain: s.shop_domain }));

  return NextResponse.json({ products: filtered, stores: storeList, total: filtered.length });
}
