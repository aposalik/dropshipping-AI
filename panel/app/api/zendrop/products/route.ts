import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { cacheGet, cacheSet, cacheInvalidate } from '@/lib/buffer-cache';

const ZENDROP_BASE_DEFAULT = 'https://api.zendrop.com/v1';

function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value?.trim() || null;
}

function getZendropBase(): string {
  return getSetting('zendrop_api_base') || ZENDROP_BASE_DEFAULT;
}

interface ZendropProduct {
  id: string;
  title?: string;
  name?: string;
  images?: { src?: string; url?: string }[];
  image?: string;
  variants?: { price?: string; weight?: number; weight_unit?: string }[];
  price?: string | number;
  weight?: number;
  weight_unit?: string;
  category?: string;
  reviews_average?: number;
  reviews_count?: number;
  weekly_orders?: number;
}

const FRAGILE = ['glass', 'ceramic', 'fragile', 'porcelain'];
const BATTERY = ['battery', 'lithium', 'li-ion', 'lipo'];
const BRANDED = ['nike', 'adidas', 'apple', 'samsung', 'gucci', 'louis vuitton', 'rolex', 'chanel', 'prada', 'versace'];
const LIQUID = ['liquid', 'gel', 'serum', 'aerosol', 'spray'];

function scoreProduct(p: ZendropProduct): { score: number; redFlags: string[] } {
  let score = 50;
  const redFlags: string[] = [];

  const cost = parseFloat(String(p.price ?? p.variants?.[0]?.price ?? '0'));
  if (isNaN(cost) || cost <= 0) return { score: 20, redFlags: ['Invalid price'] };

  const sellPrice = cost * 3;
  const margin = ((sellPrice - cost) / sellPrice) * 100;
  if (margin >= 65) score += 20;
  else if (margin >= 50) score += 10;
  else if (margin < 35) { score -= 15; redFlags.push('Low margin'); }

  if (sellPrice >= 10 && sellPrice <= 50) score += 10;
  else if (sellPrice < 5) { score -= 10; redFlags.push('Too cheap'); }

  // Normalize weight to kg
  const rawWeight = p.weight ?? p.variants?.[0]?.weight ?? 0;
  const unit = (p.weight_unit ?? p.variants?.[0]?.weight_unit ?? 'kg').toLowerCase();
  const weightKg = unit === 'g' || unit === 'gram' || unit === 'grams' ? rawWeight / 1000
    : rawWeight > 20 ? rawWeight / 1000 : rawWeight;

  if (weightKg > 2) { score -= 10; redFlags.push('Heavy (>2kg)'); }
  else if (weightKg < 0.3 && weightKg > 0) score += 5;

  const star = p.reviews_average ?? 0;
  if (star >= 4.5) score += 5;
  else if (star > 0 && star < 3.5) score -= 5;

  const title = (p.title ?? p.name ?? '').toLowerCase();
  if (FRAGILE.some(f => title.includes(f))) { score -= 10; redFlags.push('Fragile material'); }
  if (BATTERY.some(b => title.includes(b))) { score -= 10; redFlags.push('Battery (customs risk)'); }
  if (BRANDED.some(b => title.includes(b))) { score -= 30; redFlags.push('Trademark risk'); }
  if (LIQUID.some(l => title.includes(l))) { score -= 5; redFlags.push('Liquid (shipping risk)'); }

  return { score: Math.max(0, Math.min(100, Math.round(score))), redFlags };
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const q = (searchParams.get('q') ?? '').trim();
  const page = parseInt(searchParams.get('page') ?? '1');
  const refresh = searchParams.get('refresh') === '1';

  const token = getSetting('zendrop_api_key');
  if (!token) return NextResponse.json({ error: 'Zendrop API token not configured', products: [] });

  const cacheKey = `zendrop:products:${q}:${page}`;
  if (refresh) cacheInvalidate('zendrop:products:%');
  const cached = cacheGet<unknown[]>(cacheKey);
  if (cached && !refresh) return NextResponse.json({ products: cached, _cached: true });

  try {
    const params = new URLSearchParams({ limit: '30', page: String(page) });
    if (q) params.set('query', q);

    const ZENDROP_BASE = getZendropBase();
    const res = await fetch(`${ZENDROP_BASE}/catalog?${params}`, {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      signal: AbortSignal.timeout(12000),
    });

    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) {
      const snippet = (await res.text()).slice(0, 80).replace(/\s+/g, ' ');
      throw new Error(
        `Zendrop endpoint returned HTML (status ${res.status}). ` +
        `Set the correct API base URL in Settings → Zendrop. Snippet: ${snippet}`
      );
    }

    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body?.message ?? `Zendrop API ${res.status}`);
    }

    const data = await res.json();
    const rawList: ZendropProduct[] = data?.data ?? data?.products ?? data?.items ?? [];
    const total: number = data?.meta?.total ?? data?.total ?? rawList.length;
    const hasMore = page * 30 < total;

    const products = rawList.map(p => {
      const cost = parseFloat(String(p.price ?? p.variants?.[0]?.price ?? '0'));
      const sellPrice = parseFloat((cost * 3).toFixed(2));
      const margin = cost > 0 ? Math.round(((sellPrice - cost) / sellPrice) * 100) : 0;
      const rawWeight = p.weight ?? p.variants?.[0]?.weight ?? 0;
      const unit = (p.weight_unit ?? p.variants?.[0]?.weight_unit ?? 'kg').toLowerCase();
      const weightKg = unit === 'g' || unit === 'gram' || unit === 'grams' ? rawWeight / 1000
        : rawWeight > 20 ? rawWeight / 1000 : rawWeight;
      const image = p.images?.[0]?.src ?? p.images?.[0]?.url ?? p.image ?? '';
      const { score, redFlags } = scoreProduct(p);

      return {
        id: String(p.id),
        title: p.title ?? p.name ?? 'Untitled',
        category: p.category ?? '',
        cjPrice: cost,
        sellPrice,
        margin,
        weight: weightKg,
        image,
        url: `https://app.zendrop.com/products/${p.id}`,
        score,
        redFlags,
        niche: 'zendrop',
        weeklyOrders: p.weekly_orders ?? 0,
        reviewCount: p.reviews_count ?? 0,
        reviewStar: p.reviews_average ?? 0,
        source: 'zendrop',
      };
    }).sort((a, b) => b.score - a.score);

    cacheSet(cacheKey, products);
    return NextResponse.json({ products, hasMore, total, source: 'zendrop' });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Zendrop fetch failed', products: [] });
  }
}
