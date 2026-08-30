import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import path from 'path';
import fs from 'fs';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const jsonPath = path.join(process.cwd(), '..', 'viral-tracker', 'docs', 'products.json');
  if (!fs.existsSync(jsonPath)) {
    return NextResponse.json([]);
  }
  const raw = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));

  // Normalize scraped data into the Product shape the frontend expects
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const products = (Array.isArray(raw) ? raw : (raw.products ?? [])).map((p: any) => ({
    id: p.id ?? p.cj_product_id ?? p.asin ?? String(Math.random()),
    title: p.title ?? p.name ?? 'Unknown',
    platform: p.platform ?? (p.source ? p.source.split('_')[0] : 'unknown'),
    score: p.score ?? p.virality_score ?? 0,
    price: p.price ?? (p.cj_price != null ? `$${Number(p.cj_price).toFixed(2)}` : ''),
    orders: p.orders ?? p.trend_score ?? 0,
    trend: p.trend ?? (p.estimated_margin ? `Margin: ${p.estimated_margin}` : ''),
    image: p.image ?? p.cj_image_url ?? p.image_url ?? '',
    url: p.url ?? (p.cj_product_id ? `https://cjdropshipping.com/product/-p-${p.cj_product_id}.html` : ''),
    niche: p.niche ?? p.category ?? '',
    shipping: p.cj_shipping_days ?? '',
  }));

  return NextResponse.json(products);
}
