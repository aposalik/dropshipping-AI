import { NextRequest, NextResponse } from 'next/server';
import { cacheGet, cacheSet } from '@/lib/buffer-cache';
import db from '@/lib/db';

interface TrendResult {
  score: number;
  direction: 'rising' | 'stable' | 'declining' | 'unknown';
  data: number[];
  peak: number;
  failed?: boolean;
  source?: string;
}

function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value?.trim() || null;
}

// ── SerpAPI: real Google Trends, 250 req/month free ──────────────────────────
async function fetchViaSerpApi(keyword: string, apiKey: string): Promise<TrendResult | null> {
  try {
    const params = new URLSearchParams({
      engine: 'google_trends',
      q: keyword,
      date: 'today 3-m',
      geo: 'US',
      api_key: apiKey,
    });

    const res = await fetch(`https://serpapi.com/search.json?${params}`, {
      signal: AbortSignal.timeout(10000),
    });

    if (!res.ok) return null;
    const data = await res.json();

    const timeline = data?.interest_over_time?.timeline_data ?? [];
    if (timeline.length < 4) return null;

    const values: number[] = timeline.map((t: { values: { value: string }[] }) =>
      parseInt(t.values?.[0]?.value ?? '0', 10)
    );

    const peak = Math.max(...values);
    const latest = values.slice(-4);
    const earlier = values.slice(-8, -4);
    const latestAvg = latest.reduce((s, v) => s + v, 0) / latest.length;
    const earlierAvg = earlier.length ? earlier.reduce((s, v) => s + v, 0) / earlier.length : latestAvg;

    const direction: TrendResult['direction'] =
      latestAvg > earlierAvg * 1.1 ? 'rising' :
      latestAvg < earlierAvg * 0.9 ? 'declining' :
      'stable';

    return { score: Math.round(latestAvg), direction, data: values, peak, source: 'google_trends' };
  } catch {
    return null;
  }
}

// ── eBay Browse API: listing count as demand proxy, free ─────────────────────
async function fetchViaEbay(keyword: string, appId: string): Promise<TrendResult | null> {
  try {
    // Get OAuth token via client credentials
    const tokenRes = await fetch('https://api.ebay.com/identity/v1/oauth2/token', {
      method: 'POST',
      headers: {
        'Authorization': `Basic ${Buffer.from(`${appId}:`).toString('base64')}`,
        'Content-Type': 'application/x-www-form-urlencoded',
      },
      body: 'grant_type=client_credentials&scope=https%3A%2F%2Fapi.ebay.com%2Foauth%2Fapi_scope',
      signal: AbortSignal.timeout(8000),
    });

    if (!tokenRes.ok) return null;
    const tokenData = await tokenRes.json();
    const token: string = tokenData.access_token;
    if (!token) return null;

    // Search active listings
    const searchRes = await fetch(
      `https://api.ebay.com/buy/browse/v1/item_summary/search?q=${encodeURIComponent(keyword)}&limit=1`,
      {
        headers: { 'Authorization': `Bearer ${token}`, 'X-EBAY-C-MARKETPLACE-ID': 'EBAY_US' },
        signal: AbortSignal.timeout(8000),
      }
    );

    if (!searchRes.ok) return null;
    const searchData = await searchRes.json();
    const total: number = searchData.total ?? 0;

    // Map listing count to a 0–100 score and direction
    const score = Math.min(100, Math.round(Math.log10(Math.max(1, total)) * 20));
    const direction: TrendResult['direction'] =
      total >= 5000 ? 'rising' :
      total >= 500 ? 'stable' :
      total >= 50 ? 'declining' :
      'unknown';

    // No time-series data from this source, return empty array
    return { score, direction, data: [], peak: score, source: `ebay_listings:${total}` };
  } catch {
    return null;
  }
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const keyword = (searchParams.get('q') ?? '').trim();
  if (!keyword) return NextResponse.json({ score: 0, direction: 'unknown', data: [], peak: 0, failed: true } satisfies TrendResult);

  const cacheKey = `trends:${keyword.toLowerCase().slice(0, 80)}`;
  const cached = cacheGet<TrendResult>(cacheKey);
  if (cached) return NextResponse.json({ ...cached, _cached: true });

  const serpApiKey = getSetting('serpapi_key');
  const ebayAppId = getSetting('ebay_app_id');

  // Try SerpAPI first (best data, 250 free/month)
  if (serpApiKey) {
    const result = await fetchViaSerpApi(keyword, serpApiKey);
    if (result) {
      cacheSet(cacheKey, result);
      return NextResponse.json(result);
    }
  }

  // Fallback: eBay Browse listing count
  if (ebayAppId) {
    const result = await fetchViaEbay(keyword, ebayAppId);
    if (result) {
      cacheSet(cacheKey, result);
      return NextResponse.json(result);
    }
  }

  // No API configured
  return NextResponse.json({ score: 0, direction: 'unknown', data: [], peak: 0, failed: true } satisfies TrendResult);
}
