import { getSetting } from '@/lib/db';
import type { SupplierHit } from '@/lib/suppliers/types';

/* ═══════════════════════════════════════════════════════════════
   ZENDROP CATALOGUE CLIENT

   Extracted so lib/ can call it. app/api/zendrop/products/route.ts had
   the only implementation, and a route file cannot be imported from
   lib — the supplier waterfall would otherwise have needed a second
   copy of the base-URL handling and the HTML-response guard.

   That route is deliberately left as-is: it owns its own scoring,
   caching and response shape, none of which the waterfall wants. Only
   the fetch primitive is shared.
   ═══════════════════════════════════════════════════════════════ */

const ZENDROP_BASE_DEFAULT = 'https://api.zendrop.com/v1';

export interface ZendropProduct {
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

export async function getZendropBase(): Promise<string> {
  return (await getSetting('zendrop_api_base')) || ZENDROP_BASE_DEFAULT;
}

export async function isZendropConfigured(): Promise<boolean> {
  const enabled = (await getSetting('zendrop_enabled')) !== '0';   // default ON
  if (!enabled) return false;
  return Boolean((await getSetting('zendrop_api_key'))?.trim());
}

/** Raw catalogue search. Never throws — returns [] on any failure so a
 *  Zendrop outage falls through the waterfall instead of killing a scan.
 *
 *  The content-type guard matters: a wrong `zendrop_api_base` returns a
 *  200 HTML login page, and `res.json()` on that throws a parse error
 *  that reads like a code bug rather than a misconfiguration. */
export async function zendropSearchRaw(query: string, limit = 30): Promise<ZendropProduct[]> {
  const token = (await getSetting('zendrop_api_key'))?.trim();
  if (!token || !query.trim()) return [];

  try {
    const params = new URLSearchParams({ limit: String(limit), page: '1', query: query.trim() });
    const base = await getZendropBase();
    const res = await fetch(`${base}/catalog?${params}`, {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      signal: AbortSignal.timeout(12_000),
    });

    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('application/json')) return [];
    if (!res.ok) return [];

    const data = await res.json();
    return (data?.data ?? data?.products ?? data?.items ?? []) as ZendropProduct[];
  } catch {
    return [];
  }
}

function parsePrice(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const m = String(raw).match(/\d+(\.\d+)?/);
  if (!m) return null;
  const n = parseFloat(m[0]);
  return isNaN(n) || n <= 0 ? null : n;
}

/** Waterfall-shaped search. */
export async function zendropSearch(query: string, limit = 20): Promise<SupplierHit[]> {
  const raw = await zendropSearchRaw(query, Math.max(limit, 20));

  return raw
    .map((p): SupplierHit | null => {
      const title = (p.title ?? p.name ?? '').trim();
      if (!p.id || !title) return null;
      return {
        supplier: 'zendrop',
        pid: String(p.id),
        title,
        cogs: parsePrice(p.price ?? p.variants?.[0]?.price),
        image: p.images?.[0]?.src ?? p.images?.[0]?.url ?? p.image ?? null,
        url: `https://app.zendrop.com/products/${p.id}`,
      };
    })
    .filter((h): h is SupplierHit => h !== null)
    .slice(0, limit);
}
