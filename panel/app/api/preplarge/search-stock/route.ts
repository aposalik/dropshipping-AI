import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import {
  createStockProviders,
  searchAllProviders,
  type StockResult,
  type StockSearchOptions,
} from '@/lib/providers/stock-provider';
import crypto from 'crypto';

// ── Cache helpers ────────────────────────────────────────────────────────────

const CACHE_TTL_MS = 24 * 60 * 60 * 1000; // 24 hours

function cacheKey(query: string, type: string, orientation: string): string {
  return crypto.createHash('sha256').update(`${query}|${type}|${orientation}`).digest('hex');
}

async function getCached(hash: string): Promise<StockResult[] | null> {
  const row = await execute(
    'SELECT payload FROM stock_cache WHERE cache_key = ? AND expires_at > datetime(\'now\')',
    [hash]
  );
  if (!row.rows.length) return null;
  try {
    return JSON.parse(row.rows[0]['payload'] as string);
  } catch {
    return null;
  }
}

async function setCache(hash: string, results: StockResult[]): Promise<void> {
  const expiresAt = new Date(Date.now() + CACHE_TTL_MS).toISOString();
  await execute(
    `INSERT OR REPLACE INTO stock_cache (cache_key, payload, expires_at)
     VALUES (?, ?, ?)`,
    [hash, JSON.stringify(results), expiresAt]
  );
}

// ── Relevance scoring ────────────────────────────────────────────────────────

function scoreResult(r: StockResult, preferVideo: boolean): number {
  let score = 0;

  if (r.type === 'video' && preferVideo) score += 10;
  if (r.type === 'image' && !preferVideo) score += 10;

  // Prefer HD+ resolution
  const pixels = r.width * r.height;
  if (pixels >= 1920 * 1080) score += 5;
  else if (pixels >= 1280 * 720) score += 3;
  else if (pixels >= 640 * 480) score += 1;

  // Prefer videos in the 3-15 second range for scenes
  if (r.type === 'video' && r.duration) {
    if (r.duration >= 3 && r.duration <= 15) score += 4;
    else if (r.duration >= 2 && r.duration <= 30) score += 2;
  }

  return score;
}

// ── GET /api/preplarge/search-stock ──────────────────────────────────────────

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const query = searchParams.get('query');
  const type = (searchParams.get('type') || 'video') as 'video' | 'image';
  const orientation = (searchParams.get('orientation') || 'landscape') as 'portrait' | 'landscape';
  const perPage = Math.min(parseInt(searchParams.get('per_page') || '12'), 30);
  const minDuration = searchParams.get('min_duration') ? parseInt(searchParams.get('min_duration')!) : undefined;
  const maxDuration = searchParams.get('max_duration') ? parseInt(searchParams.get('max_duration')!) : undefined;
  const noCache = searchParams.get('no_cache') === '1';

  if (!query?.trim()) {
    return NextResponse.json({ error: 'query required' }, { status: 400 });
  }

  const settings = await getSettings();
  const providers = createStockProviders(settings);

  if (providers.length === 0) {
    return NextResponse.json(
      { error: 'No stock provider API keys configured. Add Pexels or Pixabay key in Settings.' },
      { status: 400 }
    );
  }

  // Check cache first
  const hash = cacheKey(query, type, orientation);
  if (!noCache) {
    const cached = await getCached(hash);
    if (cached) {
      const filtered = applyFilters(cached, { minDuration, maxDuration });
      const scored = filtered.sort((a, b) => scoreResult(b, type === 'video') - scoreResult(a, type === 'video'));
      return NextResponse.json({
        results: scored.slice(0, perPage),
        total: scored.length,
        cached: true,
        providers: providers.map(p => p.id),
      });
    }
  }

  // Search all providers
  const searchOptions: StockSearchOptions = {
    orientation,
    perPage: perPage + 4, // fetch a few extra for filtering
    minDuration,
    maxDuration,
  };

  const results = await searchAllProviders(providers, query, type, searchOptions);

  // Cache the full result set (before per-request filtering)
  if (results.length > 0) {
    await setCache(hash, results).catch(() => {});
  }

  const scored = results.sort((a, b) => scoreResult(b, type === 'video') - scoreResult(a, type === 'video'));

  return NextResponse.json({
    results: scored.slice(0, perPage),
    total: scored.length,
    cached: false,
    providers: providers.map(p => p.id),
  });
}

// ── POST /api/preplarge/search-stock — multi-query batch search ──────────────

interface BatchQuery {
  query: string;
  type?: 'video' | 'image';
  orientation?: 'portrait' | 'landscape';
  minDuration?: number;
  maxDuration?: number;
  perPage?: number;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const queries: BatchQuery[] = body.queries;

  if (!Array.isArray(queries) || queries.length === 0) {
    return NextResponse.json({ error: 'queries[] required' }, { status: 400 });
  }
  if (queries.length > 10) {
    return NextResponse.json({ error: 'Max 10 queries per batch' }, { status: 400 });
  }

  const settings = await getSettings();
  const providers = createStockProviders(settings);

  if (providers.length === 0) {
    return NextResponse.json(
      { error: 'No stock provider API keys configured.' },
      { status: 400 }
    );
  }

  const results: Record<string, { results: StockResult[]; total: number; cached: boolean }> = {};

  // Run all queries in parallel
  await Promise.all(
    queries.map(async (q) => {
      const type = q.type || 'video';
      const orientation = q.orientation || 'landscape';
      const perPage = Math.min(q.perPage || 6, 20);

      const hash = cacheKey(q.query, type, orientation);
      const cached = await getCached(hash);

      let items: StockResult[];
      let fromCache = false;

      if (cached) {
        items = applyFilters(cached, { minDuration: q.minDuration, maxDuration: q.maxDuration });
        fromCache = true;
      } else {
        items = await searchAllProviders(providers, q.query, type, {
          orientation,
          perPage: perPage + 4,
          minDuration: q.minDuration,
          maxDuration: q.maxDuration,
        });
        if (items.length > 0) {
          await setCache(hash, items).catch(() => {});
        }
      }

      const scored = items.sort((a, b) => scoreResult(b, type === 'video') - scoreResult(a, type === 'video'));

      results[q.query] = {
        results: scored.slice(0, perPage),
        total: scored.length,
        cached: fromCache,
      };
    })
  );

  return NextResponse.json({ results, providers: providers.map(p => p.id) });
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function applyFilters(
  results: StockResult[],
  filters: { minDuration?: number; maxDuration?: number }
): StockResult[] {
  return results.filter(r => {
    if (filters.minDuration && r.duration && r.duration < filters.minDuration) return false;
    if (filters.maxDuration && r.duration && r.duration > filters.maxDuration) return false;
    return true;
  });
}
