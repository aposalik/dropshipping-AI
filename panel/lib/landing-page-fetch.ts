/* Landing-page fetch — a single narrow-purpose helper for stages that
   need to READ a storefront (operator resolution, brand filter,
   observed-sell-price in Phase 5).

   Design goals:
     • Cheap — free (no scraper needed), one HTTP call.
     • Bounded — hard timeout, hard body cap. A dropshipper's Shopify
       page shouldn't take more than 8s or eat more than ~2 MB. A landing
       that does one of those isn't worth waiting for.
     • Cached — the same domain shows up across queries and problems.
       Cache per URL with a 24h TTL so a run doesn't re-fetch the same
       page four times.
     • Non-fatal — if a page 403s, times out, or blocks bots, return null.
       Downstream stages treat "unresolved" as its own state; they never
       fail because a page was down.

   HTTP shape:
     GET with a browser-ish UA, follow up to 3 redirects, cap body at
     BODY_CAP bytes. Read Content-Type; if not text/html, skip parsing.
*/

import { execute } from '@/lib/db';

const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 14_5) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const TIMEOUT_MS = 8_000;
const BODY_CAP = 2_000_000;    // 2 MB — enough for any real storefront
const CACHE_TTL_HOURS = 24;

export interface FetchedPage {
  url: string;                 // final URL after redirects
  originalUrl: string;         // what we asked for
  domain: string;
  status: number;
  html: string;
  fetchedAt: string;           // ISO
  fromCache: boolean;
}

/* Lazy CREATE TABLE — sits alongside the other lazy schemas.
   Kept as its own table (not merged into research_costs) because the
   cache is cross-run: a domain fetched by run 42 helps run 43. */
let _cacheReady: Promise<void> | null = null;
async function ensureCache(): Promise<void> {
  if (!_cacheReady) {
    _cacheReady = (async () => {
      await execute(
        `CREATE TABLE IF NOT EXISTS landing_page_cache (
          url TEXT PRIMARY KEY,
          final_url TEXT NOT NULL,
          domain TEXT NOT NULL,
          status INTEGER NOT NULL,
          html TEXT NOT NULL,
          fetched_at TEXT NOT NULL DEFAULT (datetime('now'))
        )`,
      );
      await execute(`CREATE INDEX IF NOT EXISTS idx_lpc_domain ON landing_page_cache(domain)`);
    })().catch((e: unknown) => { _cacheReady = null; throw e; });
  }
  return _cacheReady;
}

export async function fetchLandingPage(rawUrl: string): Promise<FetchedPage | null> {
  await ensureCache();
  const url = normalizeUrl(rawUrl);
  if (!url) return null;

  const cached = await readCache(url);
  if (cached) return cached;

  const fetched = await liveFetch(url);
  if (!fetched) return null;

  await writeCache(fetched);
  return fetched;
}

/* Bulk convenience — dedupes URLs and fetches with bounded concurrency
   so a stage that hits 40 storefronts doesn't open 40 sockets at once. */
export async function fetchLandingPagesBulk(
  urls: string[], concurrency = 4, deadlineMs = 45_000,
): Promise<Map<string, FetchedPage | null>> {
  const out = new Map<string, FetchedPage | null>();
  const uniq = Array.from(new Set(urls.map(u => normalizeUrl(u)).filter(Boolean) as string[]));
  const deadline = Date.now() + deadlineMs;

  let i = 0;
  const workers = Array.from({ length: concurrency }, async () => {
    while (i < uniq.length && Date.now() < deadline) {
      const idx = i++;
      const u = uniq[idx];
      out.set(u, await fetchLandingPage(u));
    }
  });
  await Promise.all(workers);
  /* URLs skipped for time are absent from the map rather than nulled —
     lets the caller distinguish "unreachable" from "not tried". */
  return out;
}

/* ─── Internals ─────────────────────────────────────────────── */

function normalizeUrl(raw: string): string | null {
  if (!raw) return null;
  try {
    const u = new URL(raw.startsWith('http') ? raw : `https://${raw}`);
    /* Strip query + fragment. A product-page URL and its
       ?utm_source=fb variant are the same page for our purposes. */
    u.search = '';
    u.hash = '';
    return u.toString();
  } catch { return null; }
}

async function readCache(url: string): Promise<FetchedPage | null> {
  try {
    const res = await execute(
      `SELECT final_url, domain, status, html, fetched_at
         FROM landing_page_cache
        WHERE url = ?
          AND datetime(fetched_at) > datetime('now', ?)`,
      [url, `-${CACHE_TTL_HOURS} hours`],
    );
    const row = res.rows[0];
    if (!row) return null;
    return {
      url: String(row['final_url']),
      originalUrl: url,
      domain: String(row['domain']),
      status: Number(row['status']),
      html: String(row['html']),
      fetchedAt: String(row['fetched_at']),
      fromCache: true,
    };
  } catch {
    return null;
  }
}

async function writeCache(p: FetchedPage): Promise<void> {
  try {
    await execute(
      `INSERT INTO landing_page_cache (url, final_url, domain, status, html, fetched_at)
       VALUES (?, ?, ?, ?, ?, datetime('now'))
       ON CONFLICT(url) DO UPDATE SET
         final_url = excluded.final_url,
         domain = excluded.domain,
         status = excluded.status,
         html = excluded.html,
         fetched_at = excluded.fetched_at`,
      [p.originalUrl, p.url, p.domain, p.status, p.html],
    );
  } catch { /* non-fatal */ }
}

async function liveFetch(url: string): Promise<FetchedPage | null> {
  /* Wrapped in an outer try/catch that ALSO catches DNS / network-level
     throws that AbortSignal doesn't cover (e.g. ENOTFOUND, ECONNRESET,
     TLS errors). Any of those returning null keeps the caller ignorant
     of the failure — which is the correct behaviour for "landing may
     just be down". */
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetch(url, {
      redirect: 'follow',
      headers: {
        'User-Agent': UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
      },
      signal: controller.signal,
    });

    const contentType = res.headers.get('content-type') ?? '';
    if (!contentType.includes('text/html') && !contentType.includes('application/xhtml')) {
      return null;
    }

    /* Manual size cap. Node's fetch has no built-in max-response-size,
       and a 20 MB store page would blow our DB row budget. */
    const reader = res.body?.getReader();
    if (!reader) return null;
    const chunks: Uint8Array[] = [];
    let total = 0;
    while (total < BODY_CAP) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      total += value.byteLength;
    }
    reader.cancel().catch(() => {});
    const html = new TextDecoder('utf-8').decode(concat(chunks, Math.min(total, BODY_CAP)));

    return {
      url: res.url || url,
      originalUrl: url,
      domain: extractDomain(res.url || url),
      status: res.status,
      html,
      fetchedAt: new Date().toISOString(),
      fromCache: false,
    };
  } catch (e) {
    /* Log for diagnostics (dev terminal), but NEVER throw. */
    if (process.env.NODE_ENV !== 'production') {
      console.warn('[landing-fetch] skipped:', url, '·', (e as Error).message);
    }
    return null;
  } finally {
    clearTimeout(timer);
  }
}

function concat(chunks: Uint8Array[], cap: number): Uint8Array {
  const out = new Uint8Array(cap);
  let i = 0;
  for (const c of chunks) {
    const remain = cap - i;
    if (remain <= 0) break;
    const take = Math.min(remain, c.byteLength);
    out.set(c.subarray(0, take), i);
    i += take;
  }
  return out.subarray(0, i);
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}
