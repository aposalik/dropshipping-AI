import { execute } from '@/lib/db';
import { cjSearchProducts, getCjAccessToken, isCjConfigured } from '@/lib/cj';
import { aliexpressSearch, isAliexpressConfigured } from '@/lib/aliexpress';
import { zendropSearch, isZendropConfigured } from '@/lib/zendrop';
import { rawContentTokens, sharedTokenCountSet, sharesDistinctiveTokenSet } from '@/lib/product-text';
import { isSupplierEnabled } from './config';
import { SUPPLIER_ORDER, type SupplierAdapter, type SupplierHit, type SupplierName } from './types';

export * from './types';
export { getSupplierConfig, isSupplierEnabled } from './config';

/* ═══════════════════════════════════════════════════════════════
   SUPPLIER WATERFALL

   CJ → AliExpress → Zendrop → unsourceable.

   Order is by cost and by what each catalogue is actually good at:
   CJ is free and automated, AliExpress has the widest tail (and is the
   only one likely to carry a two-week-old viral item), Zendrop is the
   fulfilment layer you move a proven winner onto. See the vendor table
   in SKILLS-nich-product.md.

   FALL-THROUGH IS ON *ACCEPTED* MATCHES, NOT ON RAW HITS — see
   supplier-match.ts. CJ answers almost every query with twenty loosely
   related listings, so "CJ returned rows" is not evidence of sourcing.
   If it were the fall-through test, CJ would block the other two tiers
   on essentially every product and the waterfall would be decorative.
   ═══════════════════════════════════════════════════════════════ */

/* ─── Adapters ───────────────────────────────────────────────── */

function parseCjPriceLocal(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = String(raw).match(/\d+(\.\d+)?/);
  if (!m) return null;
  const n = parseFloat(m[0]);
  return isNaN(n) || n <= 0 ? null : n;
}

const cjAdapter: SupplierAdapter = {
  name: 'cj',
  isConfigured: () => isCjConfigured(),
  async search(query, limit) {
    try {
      const token = await getCjAccessToken();
      if (!token) return [];
      const rows = await cjSearchProducts(query, token, Math.max(limit, 20));
      return rows
        .filter(p => p.pid && p.productNameEn)
        .map(p => ({
          supplier: 'cj' as const,
          pid: p.pid,
          title: p.productNameEn,
          cogs: parseCjPriceLocal(p.sellPrice),
          image: p.productImage ?? null,
          url: `https://cjdropshipping.com/product/-p-${p.pid}.html`,
        }));
    } catch {
      return [];
    }
  },
};

const aliexpressAdapter: SupplierAdapter = {
  name: 'aliexpress',
  isConfigured: () => isAliexpressConfigured(),
  search: (query, limit) => aliexpressSearch(query, limit),
};

const zendropAdapter: SupplierAdapter = {
  name: 'zendrop',
  isConfigured: () => isZendropConfigured(),
  search: (query, limit) => zendropSearch(query, limit),
};

const ADAPTERS: Record<SupplierName, SupplierAdapter> = {
  cj: cjAdapter,
  aliexpress: aliexpressAdapter,
  zendrop: zendropAdapter,
};

/** Suppliers that are both toggled on and hold usable credentials, in
 *  waterfall order. An unconfigured supplier is absent from this list —
 *  there is no error path and nothing is logged, which is what makes an
 *  empty AliExpress key a silent skip rather than a failure. */
export async function activeAdapters(): Promise<SupplierAdapter[]> {
  const out: SupplierAdapter[] = [];
  for (const name of SUPPLIER_ORDER) {
    if (!await isSupplierEnabled(name)) continue;
    if (!await ADAPTERS[name].isConfigured()) continue;
    out.push(ADAPTERS[name]);
  }
  return out;
}

/* ─── Per-supplier candidate cache ───────────────────────────────
   Keyed `supplier:query`. The old rows were keyed on the bare query and
   were CJ-only; namespacing means CJ re-warms over the next 14 days
   rather than reading an AliExpress response as a CJ one. The stale
   rows age out on their own TTL.
   ─────────────────────────────────────────────────────────────── */

/* Two TTLs, because the two answers age very differently.

   A CONFIRMED listing does not disappear: CJ does not delist a product
   because two weeks passed, so re-asking is pure waste.

   An EMPTY result is a statement about a moment in time. The products
   this pipeline is built to find are 2-6 weeks old, and a supplier that
   does not carry a rising product today routinely lists it three to
   five days later. A 14-day negative cache means the pipeline stops
   asking for the entire window in which the answer changes — it would
   mark a product unsourceable on Monday and still be repeating that
   verdict two weeks after CJ started stocking it. */
const CACHE_DAYS_HIT = 14;
const CACHE_DAYS_EMPTY = 3;

/* SQLite datetime('now') writes 'YYYY-MM-DD HH:MM:SS' in UTC with no
   zone marker; Date.parse would read it as local time and skew the TTL
   by the offset (3h here, enough to matter on a 3-day window). */
function ageDays(createdAt: string): number | null {
  const ms = Date.parse(`${createdAt.trim().replace(' ', 'T')}Z`);
  if (Number.isNaN(ms)) return null;
  return (Date.now() - ms) / 86_400_000;
}

async function getCached(supplier: SupplierName, query: string): Promise<SupplierHit[] | null> {
  try {
    const result = await execute(
      'SELECT candidates, created_at FROM niche_supplier_queries WHERE query = ?',
      [`${supplier}:${query}`],
    );
    const row = (result.rows as unknown as Record<string, unknown>[])?.[0];
    if (!row?.candidates) return null;
    const parsed = JSON.parse(String(row.candidates)) as SupplierHit[];
    if (!Array.isArray(parsed)) return null;

    const age = ageDays(String(row.created_at ?? ''));
    /* Unparseable timestamp → treat as expired. Re-running one lookup is
       cheaper than trusting a row we cannot date. */
    if (age === null) return null;
    const ttl = parsed.length === 0 ? CACHE_DAYS_EMPTY : CACHE_DAYS_HIT;
    return age > ttl ? null : parsed;
  } catch {
    return null;
  }
}

async function setCached(supplier: SupplierName, query: string, hits: SupplierHit[]): Promise<void> {
  try {
    await execute(
      `INSERT INTO niche_supplier_queries (query, candidates, created_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(query) DO UPDATE SET candidates = excluded.candidates, created_at = excluded.created_at`,
      [`${supplier}:${query}`, JSON.stringify(hits)],
    );
  } catch {
    /* Non-fatal: a cache write failure costs a repeat lookup, nothing more. */
  }
}

/** Cached search against one supplier. */
export async function searchSupplier(
  adapter: SupplierAdapter, query: string, limit = 20,
): Promise<SupplierHit[]> {
  const cached = await getCached(adapter.name, query);
  if (cached) return cached;
  const fresh = await adapter.search(query, limit);
  /* Cache empties too. A supplier that genuinely does not carry an item
     will not start carrying it within the hour, and not caching the
     negative is what makes a 20-product batch spend its whole budget
     re-asking CJ the same dead query. */
  await setCached(adapter.name, query, fresh);
  return fresh;
}

/* ─── Sourceability probe (Pass 2 gate) ──────────────────────────
   Deliberately cheaper and looser than the full match in
   supplier-match.ts: no image hashing, no COGS plausibility, no
   confidence tiers. It answers one question — "does ANY enabled
   supplier plausibly carry this product class?" — because its only job
   is to stop the pipeline paying Apify to scrape a seed nothing can
   fulfil.

   Loose on purpose. A false negative here costs a real product; a false
   positive costs one Apify query. The asymmetry says: when in doubt,
   keep the seed.
   ─────────────────────────────────────────────────────────────── */

export interface SourceProbe {
  term: string;
  sourceable: boolean;
  /* First supplier that plausibly carries it, for the UI. */
  supplier: SupplierName | null;
  candidates: number;
  /* True when no supplier was configured at all. The caller MUST treat
     this as "gate unavailable" and keep every seed — an empty settings
     page is not evidence that nothing is sourceable. */
  unavailable: boolean;
}

function plausible(queryTokens: Set<string>, hits: SupplierHit[]): number {
  if (queryTokens.size === 0) return hits.length;
  return hits.filter(h => {
    const t = rawContentTokens(h.title);
    const shared = sharedTokenCountSet(queryTokens, t);
    if (shared === 0) return false;
    /* One shared token is only meaningful if it is a distinctive noun —
       "portable" matching "portable charger" is not a hit. */
    return sharesDistinctiveTokenSet(queryTokens, t);
  }).length;
}

/** Probe one seed term across the waterfall. Stops at the first
 *  supplier with a plausible hit. */
export async function probeSourceable(term: string, deadlineMs?: number): Promise<SourceProbe> {
  const adapters = await activeAdapters();
  if (adapters.length === 0) {
    return { term, sourceable: true, supplier: null, candidates: 0, unavailable: true };
  }

  const queryTokens = rawContentTokens(term);

  for (const a of adapters) {
    if (deadlineMs !== undefined && Date.now() > deadlineMs) {
      /* Out of budget mid-waterfall. Unresolved ≠ unsourceable. */
      return { term, sourceable: true, supplier: null, candidates: 0, unavailable: true };
    }
    const hits = await searchSupplier(a, term, 20);
    const n = plausible(queryTokens, hits);
    if (n > 0) return { term, sourceable: true, supplier: a.name, candidates: n, unavailable: false };
  }

  return { term, sourceable: false, supplier: null, candidates: 0, unavailable: false };
}

/* ─── Seed gate ──────────────────────────────────────────────────
   Runs the probe across Pass-1 seed terms and RANKS them, because the
   brief asks for two different things at once: "deprioritize OR drop".

   A hard drop on a single supplier's silence is the failure mode the
   AliExpress/Zendrop fallback exists to prevent, so a seed is only
   dropped when EVERY enabled supplier came back empty — and even then
   only if at least one sourceable seed survives. Gating Pass 2 down to
   zero URLs would turn a CJ outage into a scan that quietly finds
   nothing.
   ─────────────────────────────────────────────────────────────── */

export interface SeedGateResult {
  kept: string[];
  dropped: string[];
  probes: SourceProbe[];
  /* No supplier configured / budget exhausted — gate did not run. */
  bypassed: boolean;
}

export async function gateSeeds(terms: string[], deadlineMs: number): Promise<SeedGateResult> {
  const adapters = await activeAdapters();
  if (adapters.length === 0) {
    return { kept: terms, dropped: [], probes: [], bypassed: true };
  }

  const probes: SourceProbe[] = [];
  for (const t of terms) {
    if (Date.now() > deadlineMs) {
      /* Everything unprobed is kept — see the asymmetry note above. */
      probes.push({ term: t, sourceable: true, supplier: null, candidates: 0, unavailable: true });
      continue;
    }
    probes.push(await probeSourceable(t, deadlineMs));
  }

  const kept = probes.filter(p => p.sourceable);
  const dropped = probes.filter(p => !p.sourceable);

  /* Every seed failed. Far more likely a throttled or misconfigured
     supplier than a genuinely unsourceable niche, so keep them all and
     say the gate was bypassed. */
  if (kept.length === 0) {
    return { kept: terms, dropped: [], probes, bypassed: true };
  }

  /* Sourceable seeds first, strongest first — Pass 2 is capped at a
     handful of URLs, so ranking is what "deprioritize" actually means
     for the seeds that survive. */
  kept.sort((a, b) => b.candidates - a.candidates);

  return {
    kept: kept.map(p => p.term),
    dropped: dropped.map(p => p.term),
    probes,
    bypassed: false,
  };
}
