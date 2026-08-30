import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { cacheGet, cacheSet, cacheInvalidate } from '@/lib/buffer-cache';

const CJ_BASE = 'https://developers.cjdropshipping.com/api2.0';

const NICHE_KEYWORDS: Record<string, string> = {
  all: 'trending gadget',
  pet: 'pet',
  home: 'home decor',
  cosmetics: 'beauty skincare',
  gym: 'fitness workout',
  tech: 'phone gadget wireless',
  kids: 'baby toy kids',
  outdoor: 'outdoor camping',
};

interface CJProduct {
  pid: string;
  productNameEn: string;
  categoryId: string;
  categoryName: string;
  sellPrice: string;
  productWeight: string;
  productImage: string;
  weeklyOrderAmount?: number;
  productReviewCount?: number;
  productReviewStar?: number;
}

interface CJProductDetail {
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

  // Option 1: apiKey field (format: CJxxxxxxx@api@xxx)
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

  // Option 2: email + password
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

const FRAGILE = ['glass', 'ceramic', 'fragile', 'porcelain'];
const BATTERY = ['battery', 'lithium', 'li-ion', 'lipo'];
const BRANDED = ['nike', 'adidas', 'apple', 'samsung', 'gucci', 'louis vuitton', 'rolex', 'chanel', 'prada', 'versace'];
const LIQUID = ['liquid', 'gel', 'serum', 'aerosol', 'spray'];

function scoreProduct(p: CJProduct): { score: number; redFlags: string[]; margin: number; sellPrice: number } {
  let score = 50;
  const redFlags: string[] = [];

  const cost = parseFloat(p.sellPrice ?? '0');
  if (isNaN(cost) || cost <= 0) return { score: 20, redFlags: ['Invalid price'], margin: 0, sellPrice: 0 };

  const sellPrice = parseFloat((cost * 3).toFixed(2));
  const margin = Math.round(((sellPrice - cost) / sellPrice) * 100);

  if (margin >= 65) score += 20;
  else if (margin >= 50) score += 10;
  else if (margin < 35) { score -= 15; redFlags.push('Low margin'); }

  if (sellPrice >= 10 && sellPrice <= 50) score += 10;
  else if (sellPrice >= 5 && sellPrice < 10) score += 3;
  else if (sellPrice > 80) score -= 5;
  else if (sellPrice < 5) { score -= 10; redFlags.push('Too cheap'); }

  const weight = parseFloat(p.productWeight ?? '0');
  if (weight > 2) { score -= 10; redFlags.push('Heavy (>2kg)'); }
  else if (weight > 1) score -= 5;
  else if (weight < 0.3) score += 5;

  // Weekly orders: real demand signal from CJ
  const weekly = p.weeklyOrderAmount ?? 0;
  if (weekly >= 100) score += 10;
  else if (weekly >= 20) score += 5;

  // Reviews
  const reviewStar = p.productReviewStar ?? 0;
  if (reviewStar >= 4.5) score += 5;
  else if (reviewStar > 0 && reviewStar < 3.5) score -= 5;

  const title = (p.productNameEn ?? '').toLowerCase();
  if (FRAGILE.some(f => title.includes(f))) { score -= 10; redFlags.push('Fragile material'); }
  if (BATTERY.some(b => title.includes(b))) { score -= 10; redFlags.push('Battery (customs risk)'); }
  if (BRANDED.some(b => title.includes(b))) { score -= 30; redFlags.push('Trademark risk'); }
  if (LIQUID.some(l => title.includes(l))) { score -= 5; redFlags.push('Liquid (shipping risk)'); }

  score = Math.max(0, Math.min(100, Math.round(score)));
  return { score, redFlags, margin, sellPrice };
}

async function fetchDetail(pid: string, token: string): Promise<CJProductDetail> {
  try {
    const res = await fetch(`${CJ_BASE}/v1/product/query?pid=${pid}`, {
      headers: { 'CJ-Access-Token': token },
      signal: AbortSignal.timeout(8000),
    });
    if (!res.ok) {
      console.error(`[CJ detail] HTTP ${res.status} for pid=${pid}`);
      return {};
    }
    const data = await res.json();
    if (data.code !== 200 && String(data.code) !== '200') {
      console.error(`[CJ detail] code=${data.code} msg=${data.message} pid=${pid}`);
      return {};
    }
    // CJ query wraps product in data.data; log keys on first call for debugging
    const d = data.data ?? {};
    if (pid && typeof d === 'object') {
      console.log(`[CJ detail] pid=${pid} keys=${Object.keys(d).join(',')}`);
      console.log(`[CJ detail] weekly=${d.weeklyOrderAmount} reviews=${d.productReviewCount} star=${d.productReviewStar}`);
    }
    return {
      weeklyOrderAmount: typeof d.weeklyOrderAmount === 'number' ? d.weeklyOrderAmount : (parseInt(d.weeklyOrderAmount) || undefined),
      productReviewCount: typeof d.productReviewCount === 'number' ? d.productReviewCount : (parseInt(d.productReviewCount) || undefined),
      productReviewStar: typeof d.productReviewStar === 'number' ? d.productReviewStar : (parseFloat(d.productReviewStar) || undefined),
    };
  } catch (e) {
    console.error(`[CJ detail] fetch threw for pid=${pid}:`, e);
    return {};
  }
}

// Run up to `concurrency` promises at a time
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

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const niche = searchParams.get('niche') ?? 'all';
  const q = searchParams.get('q') ?? NICHE_KEYWORDS[niche] ?? 'trending';
  const page = parseInt(searchParams.get('page') ?? '1');
  const refresh = searchParams.get('refresh') === '1';

  const cacheKey = `cj:products:${niche}:${q}:${page}`;
  if (refresh) cacheInvalidate(`cj:products:${niche}:%`);
  const cached = cacheGet<unknown[]>(cacheKey);
  if (cached && !refresh) return NextResponse.json({ products: cached, _cached: true });

  const noConfig = !getSetting('cj_api_key') && (!getSetting('cj_email') || !getSetting('cj_password'));
  if (noConfig) {
    return NextResponse.json({
      error: 'CJ API not configured. Add your CJ API Key in Settings.',
      products: [],
    });
  }

  try {
    const token = await getAccessToken();
    if (!token) return NextResponse.json({ error: 'CJ authentication failed. Check your API key in Settings.', products: [] });

    const PAGE_SIZE = 50;
    const params = new URLSearchParams({ productName: q, pageNum: String(page), pageSize: String(PAGE_SIZE) });
    const res = await fetch(`${CJ_BASE}/v1/product/list?${params}`, {
      headers: { 'CJ-Access-Token': token },
    });

    if (!res.ok) throw new Error(`CJ API ${res.status}`);
    const data = await res.json();
    if (data.code !== 200 && String(data.code) !== '200') throw new Error(data.message ?? `CJ error code ${data.code}`);

    const rawList: CJProduct[] = data.data?.list ?? [];
    const total: number = data.data?.total ?? rawList.length;
    const hasMore = (page * PAGE_SIZE) < total;

    // Initial score from list data only (no sales data yet)
    const mapped = rawList.map(p => {
      const rawWeight = parseFloat(p.productWeight ?? '0');
      const weightKg = rawWeight > 20 ? rawWeight / 1000 : rawWeight;
      const { score, redFlags, margin, sellPrice } = scoreProduct(p);
      return {
        id: p.pid,
        title: p.productNameEn,
        category: p.categoryName ?? '',
        cjPrice: parseFloat(p.sellPrice ?? '0'),
        sellPrice,
        margin,
        weight: weightKg,
        image: p.productImage ?? '',
        url: `https://cjdropshipping.com/product/-p-${p.pid}.html`,
        score,
        redFlags,
        niche,
        weeklyOrders: 0,
        reviewCount: 0,
        reviewStar: 0,
        _raw: p, // keep for re-scoring
      };
    }).sort((a, b) => b.score - a.score);

    // Fetch details for the top 20 in parallel (5 at a time) to get real sales data
    const TOP = 20;
    const topSlice = mapped.slice(0, TOP);
    const details = await pLimit(
      topSlice.map(prod => () => fetchDetail(prod.id, token)),
      5
    );

    // Merge detail data and re-score where we got real numbers
    const enriched = topSlice.map((prod, i) => {
      const d = details[i];
      const enrichedRaw: CJProduct = {
        ...prod._raw,
        weeklyOrderAmount: d.weeklyOrderAmount ?? prod._raw.weeklyOrderAmount,
        productReviewCount: d.productReviewCount ?? prod._raw.productReviewCount,
        productReviewStar: d.productReviewStar ?? prod._raw.productReviewStar,
      };
      const { score, redFlags } = scoreProduct(enrichedRaw);
      return {
        ...prod,
        score,
        redFlags,
        weeklyOrders: d.weeklyOrderAmount ?? 0,
        reviewCount: d.productReviewCount ?? 0,
        reviewStar: d.productReviewStar ?? 0,
        _raw: undefined,
      };
    });

    // Append the rest (no detail data, fine)
    const rest = mapped.slice(TOP).map(p => ({ ...p, _raw: undefined }));
    const products = [...enriched, ...rest].sort((a, b) => b.score - a.score);

    cacheSet(cacheKey, products);
    return NextResponse.json({ products, hasMore, total });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'CJ fetch failed', products: [] });
  }
}
