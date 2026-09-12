import { createHmac } from 'crypto';
import { getSetting } from '@/lib/db';
import type { SupplierHit } from '@/lib/suppliers/types';

/* ═══════════════════════════════════════════════════════════════
   ALIEXPRESS DS CENTER CLIENT

   OPTIONAL BY DESIGN. Unconfigured is the normal state, not a fault:
   `isAliexpressConfigured()` returns false and the waterfall moves on
   without an error, a log line or a UI warning.

   The brief calls this "an API key", but the DS Center / Open Platform
   is a signed API — a key alone cannot authenticate a request. It needs
   an app key AND an app secret, and every call carries an HMAC-SHA256
   signature over the sorted parameter list. So the settings panel takes
   both, and the "is it configured" test requires both. Entering only a
   key leaves AliExpress disabled rather than producing 100% auth
   failures at scan time.

   Response parsing is deliberately paranoid. AliExpress has shipped at
   least three different envelopes for the DS search endpoints
   (`aliexpress_ds_text_search_response`, `result.products.product[]`,
   bare `products[]`) and the fields are inconsistently camel/snake
   cased. Anything unrecognised yields [] — a supplier that answers in
   an unexpected shape must degrade to "no match", never to a crash or
   to fabricated COGS.
   ═══════════════════════════════════════════════════════════════ */

const AE_GATEWAY = 'https://api-sg.aliexpress.com/sync';

/* The DS text search method. `aliexpress.ds.text.search` is the
   discovery endpoint; the older `aliexpress.affiliate.product.query`
   needs an affiliate account this pipeline does not assume. */
const AE_METHOD = 'aliexpress.ds.text.search';

async function creds(): Promise<{ key: string; secret: string; tracking: string } | null> {
  const enabled = (await getSetting('aliexpress_enabled')) === '1';
  if (!enabled) return null;

  const key = (await getSetting('aliexpress_app_key')) ?? '';
  const secret = (await getSetting('aliexpress_app_secret')) ?? '';
  /* Both halves or nothing. A key without a secret cannot sign, so
     treating it as "configured" would turn every lookup into an auth
     error the user never asked for. */
  if (!key.trim() || !secret.trim()) return null;

  return {
    key: key.trim(),
    secret: secret.trim(),
    tracking: ((await getSetting('aliexpress_tracking_id')) ?? '').trim(),
  };
}

export async function isAliexpressConfigured(): Promise<boolean> {
  return (await creds()) !== null;
}

/* ─── TOP/IOP signing ────────────────────────────────────────────
   Sort params by key, concatenate `k+v` with no separators, HMAC-SHA256
   with the app secret, uppercase hex. The signature parameter itself is
   excluded from the digest. This is the documented scheme for the
   `/sync` gateway; getting the sort or the case wrong returns a generic
   "IncompleteSignature" rather than anything diagnostic.
   ─────────────────────────────────────────────────────────────── */
function sign(params: Record<string, string>, secret: string): string {
  const base = Object.keys(params)
    .sort()
    .map(k => `${k}${params[k]}`)
    .join('');
  return createHmac('sha256', secret).update(base, 'utf8').digest('hex').toUpperCase();
}

function parsePrice(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const m = String(raw).match(/\d+(\.\d+)?/);
  if (!m) return null;
  const n = parseFloat(m[0]);
  return isNaN(n) || n <= 0 ? null : n;
}

/* AliExpress nests the useful array behind a different key per method
   version. Walk the known shapes rather than committing to one. */
function extractList(payload: unknown): Record<string, unknown>[] {
  if (!payload || typeof payload !== 'object') return [];
  const root = payload as Record<string, unknown>;

  const candidates: unknown[] = [
    root['aliexpress_ds_text_search_response'],
    root['result'],
    root['data'],
    root,
  ];

  for (const c of candidates) {
    if (!c || typeof c !== 'object') continue;
    const node = c as Record<string, unknown>;

    /* `{ result: { products: { product: [...] } } }` */
    const nested = node['result'] ?? node['data'];
    if (nested && typeof nested === 'object') {
      const inner = extractList(nested);
      if (inner.length) return inner;
    }

    const products = node['products'] ?? node['items'] ?? node['product_list'];
    if (Array.isArray(products)) return products as Record<string, unknown>[];
    if (products && typeof products === 'object') {
      const arr = (products as Record<string, unknown>)['product']
        ?? (products as Record<string, unknown>)['item'];
      if (Array.isArray(arr)) return arr as Record<string, unknown>[];
    }
  }
  return [];
}

function pick(o: Record<string, unknown>, ...keys: string[]): string | null {
  for (const k of keys) {
    const v = o[k];
    if (v !== null && v !== undefined && String(v).trim()) return String(v).trim();
  }
  return null;
}

function toHit(raw: Record<string, unknown>): SupplierHit | null {
  const pid = pick(raw, 'product_id', 'productId', 'itemId', 'item_id', 'id');
  const title = pick(raw, 'product_title', 'productTitle', 'subject', 'title', 'product_name');
  if (!pid || !title) return null;

  /* Prefer the discounted/app price: it is what a dropshipper actually
     pays. `original_price` overstates COGS and would wrongly trip the
     high-COGS penalty in applySupplierGate. */
  const cogs = parsePrice(
    raw['target_sale_price'] ?? raw['targetSalePrice']
    ?? raw['sale_price'] ?? raw['salePrice']
    ?? raw['app_sale_price'] ?? raw['min_price'] ?? raw['original_price'],
  );

  let image = pick(raw, 'product_main_image_url', 'productMainImageUrl', 'image_url', 'imageUrl', 'main_image');
  if (image && image.startsWith('//')) image = `https:${image}`;

  return {
    supplier: 'aliexpress',
    pid,
    title,
    cogs,
    image,
    url: pick(raw, 'product_detail_url', 'productDetailUrl', 'promotion_link')
      ?? `https://www.aliexpress.com/item/${pid}.html`,
  };
}

/** Search the DS catalogue. Returns [] silently when unconfigured,
 *  disabled, throttled, or answering in an unrecognised shape. */
export async function aliexpressSearch(query: string, limit = 20): Promise<SupplierHit[]> {
  const c = await creds();
  if (!c || !query.trim()) return [];

  /* Gateway wants UTC in this exact format, not ISO-8601. */
  const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);

  const params: Record<string, string> = {
    app_key: c.key,
    method: AE_METHOD,
    sign_method: 'sha256',
    timestamp,
    format: 'json',
    v: '2.0',
    keyWord: query.trim(),
    local: 'en_US',
    countryCode: 'US',
    currency: 'USD',
    pageSize: String(Math.min(Math.max(limit, 1), 50)),
    pageIndex: '1',
  };
  if (c.tracking) params.tracking_id = c.tracking;

  params.sign = sign(params, c.secret);

  try {
    const res = await fetch(AE_GATEWAY, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(params).toString(),
      signal: AbortSignal.timeout(12_000),
    });
    if (!res.ok) return [];

    /* The gateway answers HTML on some error paths. Parsing that as
       JSON throws; treat it as an empty result. */
    const text = await res.text();
    if (!text.trim().startsWith('{')) return [];

    const data = JSON.parse(text) as Record<string, unknown>;
    /* An auth or quota failure comes back 200 with an `error_response`
       body. Silent [] — the waterfall falls through to Zendrop. */
    if (data['error_response']) return [];

    return extractList(data)
      .map(toHit)
      .filter((h): h is SupplierHit => h !== null)
      .slice(0, limit);
  } catch {
    return [];
  }
}
