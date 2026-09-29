/* Shopify product JSON — the free, reliable way to get a real product
   name, category, and price for any Shopify store.

   Every Shopify store exposes /products/<handle>.json on the product
   page URL, and the response is:
     {
       "product": {
         "title": "No-Pull Dog Harness",
         "handle": "no-pull-dog-harness",
         "vendor": "AcmePets",
         "product_type": "Pet Accessories",
         "created_at": "2024-...",
         "images": [{ "src": "..." }],
         "variants": [{ "price": "39.99", "compare_at_price": "59.99", "weight": 340, "weight_unit": "g" }]
       }
     }

   That's the exact data Landing Observation is guessing at with regex.
   Direct hit. Costs $0. One HTTP per canonical.

   Non-Shopify pages hit /products/handle.json and return HTML/404 — we
   detect and fall through to the regex parser. */

const TIMEOUT_MS = 6_000;

export interface ShopifyProductJson {
  title: string;
  vendor: string | null;
  productType: string | null;
  handle: string;
  price: number | null;
  compareAtPrice: number | null;
  currency: string | null;
  imageUrl: string | null;
  weightGrams: number | null;
  createdAt: string | null;
}

/* Given a landing URL like https://store.com/products/foo, try the
   /products/foo.json variant. Returns null on any non-Shopify response,
   any error, or if the URL doesn't match the /products/<handle> shape. */
export async function fetchShopifyProduct(landingUrl: string): Promise<ShopifyProductJson | null> {
  const handle = extractShopifyHandle(landingUrl);
  if (!handle) return null;

  const jsonUrl = buildShopifyJsonUrl(landingUrl);
  if (!jsonUrl) return null;

  try {
    const res = await fetch(jsonUrl, {
      headers: { 'User-Agent': 'Mozilla/5.0 (SelloraResearch/1.0)' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return null;

    /* Guard against stores that intercept /products/<x>.json and return
       HTML (some non-Shopify sites do this). */
    const ct = res.headers.get('content-type') ?? '';
    if (!ct.includes('json')) return null;

    const body = await res.json() as { product?: Record<string, unknown> };
    if (!body.product) return null;

    return normalize(body.product);
  } catch {
    return null;
  }
}

/* Given a landing URL, return the .json variant if it's shaped like a
   product page. Otherwise null. */
export function buildShopifyJsonUrl(landingUrl: string): string | null {
  try {
    const u = new URL(landingUrl);
    /* Path must contain /products/<handle>. Strip trailing slash and
       any /variants/... segment. */
    const m = u.pathname.match(/^(.*\/products\/[a-z0-9][a-z0-9\-]{1,120})(?:\/.*)?$/i);
    if (!m) return null;
    return `${u.origin}${m[1]}.json`;
  } catch { return null; }
}

export function extractShopifyHandle(landingUrl: string): string | null {
  try {
    const u = new URL(landingUrl);
    const m = u.pathname.match(/\/products\/([a-z0-9][a-z0-9\-]{1,120})/i);
    return m ? m[1] : null;
  } catch { return null; }
}

/* ─── Response normaliser ─────────────────────────────────── */

function normalize(p: Record<string, unknown>): ShopifyProductJson | null {
  const title = String(p['title'] ?? '').trim();
  if (!title) return null;

  const handle = String(p['handle'] ?? '');
  const vendor = (p['vendor'] as string) || null;
  const productType = (p['product_type'] as string) || null;
  const createdAt = (p['created_at'] as string) || null;

  /* Variants — take the min price (real sale price, not compare-at) and
     compare_at_price of the first variant for context. */
  const variants = Array.isArray(p['variants']) ? p['variants'] as Array<Record<string, unknown>> : [];
  const prices = variants.map(v => parseFloat(String(v['price'] ?? ''))).filter(n => Number.isFinite(n) && n > 0);
  const compareAtPrices = variants.map(v => parseFloat(String(v['compare_at_price'] ?? ''))).filter(n => Number.isFinite(n) && n > 0);
  const price = prices.length > 0 ? Math.min(...prices) : null;
  const compareAtPrice = compareAtPrices.length > 0 ? Math.max(...compareAtPrices) : null;

  /* Weight — grams normalisation. Shopify stores it as {weight, weight_unit}. */
  const firstV = variants[0] ?? {};
  const rawWeight = parseFloat(String(firstV['weight'] ?? ''));
  const unit = String(firstV['weight_unit'] ?? '').toLowerCase();
  let weightGrams: number | null = null;
  if (Number.isFinite(rawWeight)) {
    if (unit === 'kg') weightGrams = rawWeight * 1000;
    else if (unit === 'lb') weightGrams = rawWeight * 453.592;
    else if (unit === 'oz') weightGrams = rawWeight * 28.3495;
    else weightGrams = rawWeight; // 'g' or unspecified
  }

  const images = Array.isArray(p['images']) ? p['images'] as Array<Record<string, unknown>> : [];
  const firstImage = images[0] as Record<string, unknown> | undefined;
  const imageUrl = firstImage ? String(firstImage['src'] ?? '') || null : null;

  return {
    title, vendor, productType, handle,
    price, compareAtPrice,
    currency: null,   // Shopify JSON doesn't include currency at the product level; we infer downstream
    imageUrl, weightGrams, createdAt,
  };
}
