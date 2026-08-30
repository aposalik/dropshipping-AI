import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { cacheGet, cacheSet } from '@/lib/buffer-cache';

const CJ_BASE = 'https://developers.cjdropshipping.com/api2.0';

// Rotate through several keyword groups to get diverse recommended products
const RECOMMENDED_QUERIES = [
  'hot sale',
  'bestseller',
  'trending',
  'new arrival',
  'popular',
];

interface CJProduct {
  pid: string;
  productNameEn: string;
  categoryName: string;
  sellPrice: string;
  productWeight: string;
  productImage: string;
  weeklyOrderAmount?: number;
  productReviewCount?: number;
  productReviewStar?: number;
}

interface CJTokenCache {
  token: string;
  expiry: number;
}

function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value?.trim() || null;
}

async function getAccessToken(): Promise<string | null> {
  const cacheKey = 'cj_access_token';
  const cached = cacheGet<CJTokenCache>(cacheKey);
  if (cached && cached.expiry > Date.now() + 60_000) return cached.token;

  const apiKey = getSetting('cj_api_key');
  if (apiKey) {
    const res = await fetch(`${CJ_BASE}/v1/authentication/getAccessToken`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ apiKey }),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (data.code !== 200 && String(data.code) !== '200') return null;
    const token: string = data.data?.accessToken;
    const expiry = new Date(data.data?.accessTokenExpiryDate ?? 0).getTime();
    if (token) cacheSet(cacheKey, { token, expiry });
    return token ?? null;
  }

  const email = getSetting('cj_email');
  const password = getSetting('cj_password');
  if (!email || !password) return null;

  const res = await fetch(`${CJ_BASE}/v1/authentication/getAccessToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email, password }),
  });
  if (!res.ok) return null;
  const data = await res.json();
  if (data.code !== 200 && String(data.code) !== '200') return null;
  const token: string = data.data?.accessToken;
  const expiry = new Date(data.data?.accessTokenExpiryDate ?? data.data?.tokenExpiryDate ?? 0).getTime();
  if (token) cacheSet(cacheKey, { token, expiry });
  return token ?? null;
}

async function fetchDetail(pid: string, token: string): Promise<Partial<CJProduct>> {
  try {
    const res = await fetch(`${CJ_BASE}/v1/product/query?pid=${pid}`, {
      headers: { 'CJ-Access-Token': token },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) return {};
    const data = await res.json();
    if (data.code !== 200 && String(data.code) !== '200') return {};
    const d = data.data ?? {};
    return {
      weeklyOrderAmount: typeof d.weeklyOrderAmount === 'number' ? d.weeklyOrderAmount : (parseInt(d.weeklyOrderAmount) || 0),
      productReviewCount: typeof d.productReviewCount === 'number' ? d.productReviewCount : (parseInt(d.productReviewCount) || 0),
      productReviewStar: typeof d.productReviewStar === 'number' ? d.productReviewStar : (parseFloat(d.productReviewStar) || 0),
    };
  } catch {
    return {};
  }
}

async function pLimit<T>(tasks: (() => Promise<T>)[], concurrency: number): Promise<T[]> {
  const results: T[] = new Array(tasks.length);
  let idx = 0;
  async function worker() {
    while (idx < tasks.length) {
      const i = idx++;
      results[i] = await tasks[i]();
    }
  }
  await Promise.all(Array.from({ length: Math.min(concurrency, tasks.length) }, worker));
  return results;
}

const FRAGILE = ['glass', 'ceramic', 'fragile', 'porcelain'];
const BATTERY = ['battery', 'lithium', 'li-ion', 'lipo'];
const BRANDED = ['nike', 'adidas', 'apple', 'samsung', 'gucci', 'louis vuitton', 'rolex', 'chanel', 'prada', 'versace'];
const LIQUID = ['liquid', 'gel', 'serum', 'aerosol', 'spray'];

function scoreProduct(p: CJProduct): { score: number; redFlags: string[] } {
  let score = 50;
  const redFlags: string[] = [];
  const cost = parseFloat(p.sellPrice ?? '0');
  if (isNaN(cost) || cost <= 0) return { score: 10, redFlags: ['Invalid price'] };
  const sellPrice = cost * 3;
  const margin = ((sellPrice - cost) / sellPrice) * 100;
  if (margin >= 65) score += 20;
  else if (margin >= 50) score += 10;
  else if (margin < 35) { score -= 15; redFlags.push('Low margin'); }
  if (sellPrice >= 10 && sellPrice <= 50) score += 10;
  else if (sellPrice < 5) { score -= 10; redFlags.push('Too cheap'); }
  const rawWeight = parseFloat(p.productWeight ?? '0');
  const weight = rawWeight > 20 ? rawWeight / 1000 : rawWeight;
  if (weight > 2) { score -= 10; redFlags.push('Heavy (>2kg)'); }
  else if (weight < 0.3) score += 5;
  const weekly = p.weeklyOrderAmount ?? 0;
  if (weekly >= 100) score += 15;
  else if (weekly >= 50) score += 10;
  else if (weekly >= 20) score += 5;
  const star = p.productReviewStar ?? 0;
  if (star >= 4.5) score += 5;
  else if (star > 0 && star < 3.5) score -= 5;
  const title = (p.productNameEn ?? '').toLowerCase();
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
  const refresh = searchParams.get('refresh') === '1';

  const cacheKey = 'cj:recommended:v1';
  const cached = cacheGet<unknown[]>(cacheKey);
  if (cached && !refresh) return NextResponse.json({ products: cached, _cached: true });

  const noConfig = !getSetting('cj_api_key') && (!getSetting('cj_email') || !getSetting('cj_password'));
  if (noConfig) return NextResponse.json({ products: [] });

  try {
    const token = await getAccessToken();
    if (!token) return NextResponse.json({ products: [] });

    // Fetch from two different queries in parallel, then merge + dedupe
    const queries = RECOMMENDED_QUERIES.slice(0, 2);
    const fetchPage = async (q: string) => {
      const params = new URLSearchParams({ productName: q, pageNum: '1', pageSize: '25' });
      const res = await fetch(`${CJ_BASE}/v1/product/list?${params}`, {
        headers: { 'CJ-Access-Token': token },
        signal: AbortSignal.timeout(12000),
      });
      if (!res.ok) return [];
      const data = await res.json();
      if (data.code !== 200 && String(data.code) !== '200') return [];
      return (data.data?.list ?? []) as CJProduct[];
    };

    const pages = await Promise.all(queries.map(q => fetchPage(q)));
    const seen = new Set<string>();
    const raw: CJProduct[] = [];
    for (const list of pages) {
      for (const p of list) {
        if (!seen.has(p.pid)) { seen.add(p.pid); raw.push(p); }
      }
    }

    // Score with list data first, take top 24, enrich with detail API
    const preScored = raw
      .map(p => ({ p, score: scoreProduct(p).score }))
      .sort((a, b) => b.score - a.score)
      .slice(0, 24)
      .map(x => x.p);

    const details = await pLimit(
      preScored.map(p => () => fetchDetail(p.pid, token)),
      5
    );

    const products = preScored.map((p, i) => {
      const d = details[i];
      const enriched: CJProduct = {
        ...p,
        weeklyOrderAmount: (d.weeklyOrderAmount as number | undefined) ?? p.weeklyOrderAmount ?? 0,
        productReviewCount: (d.productReviewCount as number | undefined) ?? p.productReviewCount ?? 0,
        productReviewStar: (d.productReviewStar as number | undefined) ?? p.productReviewStar ?? 0,
      };
      const rawWeight = parseFloat(p.productWeight ?? '0');
      const weightKg = rawWeight > 20 ? rawWeight / 1000 : rawWeight;
      const cost = parseFloat(p.sellPrice ?? '0');
      const sellPrice = parseFloat((cost * 3).toFixed(2));
      const margin = Math.round(((sellPrice - cost) / sellPrice) * 100);
      const { score, redFlags } = scoreProduct(enriched);
      return {
        id: p.pid,
        title: p.productNameEn,
        category: p.categoryName ?? '',
        cjPrice: cost,
        sellPrice,
        margin,
        weight: weightKg,
        image: p.productImage ?? '',
        url: `https://cjdropshipping.com/product/-p-${p.pid}.html`,
        score,
        redFlags,
        weeklyOrders: enriched.weeklyOrderAmount ?? 0,
        reviewCount: enriched.productReviewCount ?? 0,
        reviewStar: enriched.productReviewStar ?? 0,
      };
    }).sort((a, b) => b.score - a.score);

    cacheSet(cacheKey, products);
    return NextResponse.json({ products });
  } catch (e: unknown) {
    console.error('[CJ recommended]', e);
    return NextResponse.json({ products: [] });
  }
}
