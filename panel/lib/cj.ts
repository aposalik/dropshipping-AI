import { getSetting } from '@/lib/db';
import { cacheGet, cacheSet } from '@/lib/buffer-cache';

/* ═══════════════════════════════════════════════════════════════
   CJ Dropshipping API client

   Auth was duplicated verbatim in app/api/cj/products and
   app/api/cj/recommended; the supplier matcher would have made it a
   third copy. The access token is shared through the same cache key
   all three used, so extracting it does not invalidate live tokens.
   ═══════════════════════════════════════════════════════════════ */

export const CJ_BASE = 'https://developers.cjdropshipping.com/api2.0';

const TOKEN_CACHE_KEY = 'cj_access_token';

interface CJTokenCache {
  token: string;
  expiry: number;
}

export interface CJProduct {
  pid: string;
  productNameEn: string;
  categoryId?: string;
  categoryName?: string;
  sellPrice: string;
  productWeight?: string;
  productImage?: string;
  weeklyOrderAmount?: number;
  productReviewCount?: number;
  productReviewStar?: number;
}

export async function getCjAccessToken(): Promise<string | null> {
  const cached = await cacheGet<CJTokenCache>(TOKEN_CACHE_KEY);
  if (cached && cached.expiry > Date.now() + 60_000) return cached.token;

  // Option 1: apiKey field (format: CJxxxxxxx@api@xxx)
  const apiKey = await getSetting('cj_api_key');
  if (apiKey) {
    const token = await requestToken({ apiKey });
    if (token) return token;
    // Fall through to email/password if the key was rejected
  }

  // Option 2: email + password
  const email = await getSetting('cj_email');
  const password = await getSetting('cj_password');
  if (!email || !password) return null;
  return requestToken({ email, password });
}

async function requestToken(body: Record<string, string>): Promise<string | null> {
  try {
    const res = await fetch(`${CJ_BASE}/v1/authentication/getAccessToken`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return null;
    const data = await res.json();
    if (String(data.code) !== '200') return null;
    const token: string | undefined = data.data?.accessToken;
    if (!token) return null;
    const expiry = new Date(
      data.data?.accessTokenExpiryDate ?? data.data?.tokenExpiryDate ?? 0,
    ).getTime();
    await cacheSet(TOKEN_CACHE_KEY, { token, expiry });
    return token;
  } catch {
    return null;
  }
}

export async function isCjConfigured(): Promise<boolean> {
  if (await getSetting('cj_api_key')) return true;
  return Boolean(await getSetting('cj_email')) && Boolean(await getSetting('cj_password'));
}

/* ─── Rate-limited product search ────────────────────────────────
   CJ throttles /product/list to roughly one call per second. Over the
   limit it still answers HTTP 200 with code 200 but an EMPTY body —
   no `data.list`, no `data.total` — which is indistinguishable from a
   genuine zero-result search unless you space the calls out. Four
   back-to-back searches during development returned two such phantom
   empties. Every caller goes through this queue.
   ─────────────────────────────────────────────────────────────── */

const MIN_CALL_SPACING_MS = 1_100;
let lastCallAt = 0;
let queue: Promise<unknown> = Promise.resolve();

function schedule<T>(fn: () => Promise<T>): Promise<T> {
  const run = queue.then(async () => {
    const wait = MIN_CALL_SPACING_MS - (Date.now() - lastCallAt);
    if (wait > 0) await new Promise(r => setTimeout(r, wait));
    try {
      return await fn();
    } finally {
      lastCallAt = Date.now();
    }
  });
  // Keep the chain alive even if this call rejects
  queue = run.catch(() => undefined);
  return run;
}

export async function cjSearchProducts(
  query: string,
  token: string,
  pageSize = 20,
): Promise<CJProduct[]> {
  return schedule(async () => {
    const params = new URLSearchParams({
      productName: query,
      pageNum: '1',
      pageSize: String(pageSize),
    });
    try {
      const res = await fetch(`${CJ_BASE}/v1/product/list?${params}`, {
        headers: { 'CJ-Access-Token': token },
        signal: AbortSignal.timeout(12_000),
      });
      if (!res.ok) return [];
      const data = await res.json();
      if (String(data.code) !== '200') return [];
      return (data.data?.list ?? []) as CJProduct[];
    } catch {
      return [];
    }
  });
}
