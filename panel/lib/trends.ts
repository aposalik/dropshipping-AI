import { execute } from '@/lib/db';

/* ═══════════════════════════════════════════════════════════════
   GOOGLE TRENDS — THE DEMAND AXIS

   The Ad Library answers "who is SELLING this here". It cannot answer
   "who WANTS this here". Those come apart in exactly the case this
   whole feature exists to detect:

     0 ads + real demand  →  virgin market. The opportunity.
     0 ads + no demand    →  dead market. A trap that looks identical
                             if you only have ad data.

   Hence PLAN §0 decision #1 (`GAP_REQUIRES_DEMAND`).

   ── Reliability ────────────────────────────────────────────────
   There is no official Trends API. This uses the same undocumented
   endpoints the trends.google.com UI calls, which Google may change
   or rate-limit without notice. That is why every caller goes through
   `TrendsProvider` and why failure returns null rather than zero:

       null  → "we could not measure demand"   → verdict 'unknown'
       0     → "we measured, there is none"    → verdict 'skip'

   Collapsing those is what would turn an outage into a night of
   false SKIPs. Swapping to SerpApi later is a new implementation of
   this interface and nothing else.
   ═══════════════════════════════════════════════════════════════ */

export type TrendDirection = 'rising' | 'flat' | 'declining';

export interface TrendResult {
  /* Mean interest over the window, 0-100 as Google scales it. */
  index: number;
  direction: TrendDirection;
  /* Raw weekly points, kept for the UI sparkline. */
  points: number[];
  source: 'google-free' | 'cache';
}

export interface TrendsProvider {
  name: string;
  /** null on ANY failure — never a zero. */
  getTrend(keyword: string, country: string): Promise<TrendResult | null>;
}

/* Below this mean index a market counts as having no real demand.
   Google's scale is relative to the keyword's own peak, so a low but
   non-zero value is mostly noise. */
export const TREND_FLOOR = 15;

const CACHE_TTL_HOURS = 72;
const REQUEST_SPACING_MS = 1_500;   // Trends 429s aggressively

let lastRequestAt = 0;

async function spaced<T>(fn: () => Promise<T>): Promise<T> {
  const wait = Math.max(0, lastRequestAt + REQUEST_SPACING_MS - Date.now());
  if (wait > 0) await new Promise(r => setTimeout(r, wait));
  lastRequestAt = Date.now();
  return fn();
}

/* Trends responses are prefixed with an anti-JSON-hijacking guard —
   `)]}',\n` — which must be stripped before parsing. */
function stripGuard(text: string): string {
  const brace = text.indexOf('{');
  const bracket = text.indexOf('[');
  const start = brace === -1 ? bracket
    : bracket === -1 ? brace
    : Math.min(brace, bracket);
  return start === -1 ? text : text.slice(start);
}

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 '
  + '(KHTML, like Gecko) Chrome/124.0 Safari/537.36';

interface TimelinePoint { value?: number[] }

/* ─── Free provider ──────────────────────────────────────────── */

export const googleTrendsFree: TrendsProvider = {
  name: 'google-free',

  async getTrend(keyword: string, country: string): Promise<TrendResult | null> {
    try {
      /* Step 1 — explore, to obtain the timeseries widget token. */
      const exploreReq = {
        comparisonItem: [{ keyword, geo: country, time: 'today 3-m' }],
        category: 0,
        property: '',
      };
      const exploreUrl = 'https://trends.google.com/trends/api/explore'
        + `?hl=en-US&tz=-180&req=${encodeURIComponent(JSON.stringify(exploreReq))}`;

      const exploreRes = await spaced(() => fetch(exploreUrl, {
        headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
      }));
      if (!exploreRes.ok) return null;

      const explore = JSON.parse(stripGuard(await exploreRes.text())) as {
        widgets?: { id?: string; token?: string; request?: unknown }[];
      };
      const widget = explore.widgets?.find(w => w.id === 'TIMESERIES');
      if (!widget?.token || !widget.request) return null;

      /* Step 2 — the actual series. */
      const dataUrl = 'https://trends.google.com/trends/api/widgetdata/multiline'
        + `?hl=en-US&tz=-180&req=${encodeURIComponent(JSON.stringify(widget.request))}`
        + `&token=${encodeURIComponent(widget.token)}`;

      const dataRes = await spaced(() => fetch(dataUrl, {
        headers: { 'User-Agent': UA, 'Accept-Language': 'en-US,en;q=0.9' },
      }));
      if (!dataRes.ok) return null;

      const parsed = JSON.parse(stripGuard(await dataRes.text())) as {
        default?: { timelineData?: TimelinePoint[] };
      };
      const timeline = parsed.default?.timelineData;
      if (!timeline?.length) return null;

      const points = timeline
        .map(p => Number(p.value?.[0] ?? 0))
        .filter(n => Number.isFinite(n));
      if (points.length < 4) return null;

      return {
        index: Math.round(points.reduce((a, b) => a + b, 0) / points.length),
        direction: deriveDirection(points),
        points,
        source: 'google-free',
      };
    } catch {
      return null;
    }
  },
};

/** Last quarter vs the one before it. ±10% is the same threshold the
 *  existing scoring in SKILLS-nich-product.md uses, kept identical so
 *  per-country trend reads the same way as the USA-only score it
 *  extends. */
function deriveDirection(points: number[]): TrendDirection {
  const q = Math.max(2, Math.floor(points.length / 4));
  const recent = points.slice(-q);
  const prior = points.slice(-2 * q, -q);
  if (!prior.length) return 'flat';

  const avg = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;
  const r = avg(recent);
  const p = avg(prior);
  if (p === 0) return r > 0 ? 'rising' : 'flat';

  const delta = (r - p) / p;
  if (delta > 0.10) return 'rising';
  if (delta < -0.10) return 'declining';
  return 'flat';
}

/* ─── Cached entry point — use this, not the provider directly ── */

export async function getTrendCached(
  keyword: string, country: string,
  provider: TrendsProvider = googleTrendsFree,
): Promise<TrendResult | null> {
  const key = keyword.toLowerCase().trim();

  try {
    const hit = await execute(
      `SELECT result_json FROM niche_trend_cache
       WHERE keyword = ? AND country = ?
         AND datetime(created_at) > datetime('now', ?)`,
      [key, country, `-${CACHE_TTL_HOURS} hours`],
    );
    const row = (hit.rows as unknown as Record<string, unknown>[])?.[0];
    if (row?.result_json) {
      return { ...JSON.parse(String(row.result_json)), source: 'cache' } as TrendResult;
    }
  } catch { /* cache miss is never fatal */ }

  const fresh = await provider.getTrend(key, country);

  /* Only successes are cached. Caching a null would freeze a transient
     outage into 72h of false 'unknown' verdicts. */
  if (fresh) {
    try {
      await execute(
        `INSERT INTO niche_trend_cache (keyword, country, result_json)
         VALUES (?, ?, ?)
         ON CONFLICT(keyword, country) DO UPDATE SET
           result_json = excluded.result_json,
           created_at  = datetime('now')`,
        [key, country, JSON.stringify(fresh)],
      );
    } catch { /* non-fatal */ }
  }

  return fresh;
}

/** Does this market have enough demand to treat an empty ad field as
 *  opportunity rather than as a dead market? `null` propagates as
 *  "unknown" so callers can distinguish it from a measured no. */
export function hasRealDemand(t: TrendResult | null): boolean | null {
  if (!t) return null;
  return t.index >= TREND_FLOOR;
}
