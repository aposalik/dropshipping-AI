/* Landing-page structured-data parser.

   Everything here is regex + JSON parsing over an already-fetched HTML
   blob. No network, no LLM.

   Extraction priority for observed sell price:
     1. JSON-LD @type Product > offers.price (highest confidence)
     2. og:price:amount meta tag
     3. Shopify meta window.ShopifyAnalytics or product JSON blob
     4. CSS-class regex fallback (.price, .product-price)  — lowest confidence

   The intent is a value + provenance pair. Downstream (economics stage)
   decides how much to trust based on provenance. */

export interface LandingObservation {
  sellPrice: number | null;
  currency: string | null;
  priceProvenance: 'json-ld' | 'og-meta' | 'shopify-json' | 'regex' | 'none';
  title: string | null;
  description: string | null;
  weightGrams: number | null;
  dimensions: { l: number; w: number; h: number; unit: 'cm' | 'in' } | null;
  signals: LandingSignals;
}

/* Low-cost signals the risk-analysis stage reads. Regex-based; a Haiku
   classifier can override or extend from title+description. */
export interface LandingSignals {
  mentionsBattery: boolean;
  mentionsLiquid: boolean;
  mentionsMedical: boolean;
  mentionsElectrical: boolean;
  mentionsEdibleConsumable: boolean;
  mentionsCounterfeitTrademark: boolean;
}

const BATTERY_RE   = /\b(lithium|li-ion|li-po|rechargeable\s+battery|batteries?|mah|watt-?hour)\b/i;
const LIQUID_RE    = /\b(serum|oil|liquid|shampoo|lotion|essence|toner|cream|gel|ml\b|fl\.?\s*oz)\b/i;
const MEDICAL_RE   = /\b(treat|cure|relief|therapy|clinical(ly)?|FDA|prescription|arthritis|diabet|cancer|infection|antibacterial|surgical)\b/i;
const ELECTRICAL_RE = /\b(120\s*V|220\s*V|240\s*V|plug\s+(?:type|adapter)|CE\s+mark|CE\s+certified|UL\s+listed|FCC)\b/i;
const EDIBLE_RE    = /\b(supplement|capsule|tablet|gummies|vitamin|protein powder|edible|drink|beverage|snack)\b/i;
const TRADEMARK_RE = /\b(replica|dupe|inspired\s+by|clone|copy\s+of|first-?copy|1:1\s+quality|OEM|counterfeit)\b/i;

export function parseLanding(html: string): LandingObservation {
  const jsonLd = extractProductJsonLd(html);
  const shopify = extractShopifyProductJson(html);

  /* Price — cascade through providers. */
  let sellPrice: number | null = null;
  let currency: string | null = null;
  let priceProvenance: LandingObservation['priceProvenance'] = 'none';

  if (jsonLd?.offers) {
    const offer = Array.isArray(jsonLd.offers) ? jsonLd.offers[0] : jsonLd.offers;
    const raw = offer.price ?? offer.lowPrice ?? null;
    const p = parsePriceString(raw);
    if (p !== null) {
      sellPrice = p;
      currency = String(offer.priceCurrency ?? offer.currency ?? '') || null;
      priceProvenance = 'json-ld';
    }
  }
  if (sellPrice === null) {
    const og = firstMatch(html, /<meta[^>]+property=["']og:price:amount["'][^>]+content=["']([^"']+)/i);
    const ogCur = firstMatch(html, /<meta[^>]+property=["']og:price:currency["'][^>]+content=["']([^"']+)/i);
    const p = og ? parsePriceString(og) : null;
    if (p !== null) { sellPrice = p; currency = ogCur; priceProvenance = 'og-meta'; }
  }
  if (sellPrice === null && shopify?.price !== undefined) {
    /* Shopify stores price in cents. */
    const cents = Number(shopify.price);
    if (Number.isFinite(cents)) {
      sellPrice = cents / 100;
      currency = String(shopify.currency ?? '') || null;
      priceProvenance = 'shopify-json';
    }
  }
  if (sellPrice === null) {
    /* Last-resort regex — much tighter than before. The prior version
       ("last currency-looking number wins") consistently grabbed promo
       banners ("Save $2.66!"), strike-through compare-at values, or
       shipping-threshold copy ("Free ship over $50"), producing a fake
       sell_price that broke downstream markup math.

       Requirements now:
         • The number must appear INSIDE a price-y class name
           (class="…price…", data-price, itemprop=price) OR a schema.org
           "@price": "19.99" JSON snippet
         • Value clamped to a realistic dropship range
         • Prefer the smallest qualifying value (a stock sale price is
           usually less than a compare-at). Falls back to first match
           otherwise. */
    const candidates: number[] = [];

    /* class="price"/data-price/itemprop=price contexts. */
    const contextRE = /(?:class=["'][^"']*price[^"']*["']|data-price(?:-value)?=["']?|itemprop=["']price["'][^>]*content=["']?)[^0-9]{0,40}([\d.,]{2,10})/gi;
    for (const m of html.matchAll(contextRE)) {
      const p = parsePriceString(m[1]);
      if (p !== null && p >= 5 && p <= 500) candidates.push(p);
    }

    /* Meta / JSON-LD-ish "price": "19.99" snippets in inline JSON. */
    const jsonPriceRE = /["']price["']\s*:\s*["']?(\d+(?:[.,]\d{1,2})?)["']?/g;
    for (const m of html.matchAll(jsonPriceRE)) {
      const p = parsePriceString(m[1]);
      if (p !== null && p >= 5 && p <= 500) candidates.push(p);
    }

    if (candidates.length > 0) {
      /* Take the MEDIAN of collected candidates — resistant to both a
         low outlier (promo discount) and a high outlier (compare-at). */
      candidates.sort((a, b) => a - b);
      sellPrice = candidates[Math.floor(candidates.length / 2)];
      priceProvenance = 'regex';
    }
  }

  /* Title + description. Prefer JSON-LD, then og:*, then <title>. */
  const title = (jsonLd?.name as string | undefined)
    ?? firstMatch(html, /<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i)
    ?? firstMatch(html, /<title[^>]*>([^<]+)</i)
    ?? null;

  let description = (jsonLd?.description as string | undefined)
    ?? firstMatch(html, /<meta[^>]+property=["']og:description["'][^>]+content=["']([^"']+)/i)
    ?? firstMatch(html, /<meta[^>]+name=["']description["'][^>]+content=["']([^"']+)/i)
    ?? null;
  if (description) description = description.slice(0, 1200);

  /* Weight + dimensions from JSON-LD (product schema). */
  let weightGrams: number | null = null;
  const w = jsonLd?.weight;
  if (w && typeof w === 'object') {
    const v = parseFloat(String((w as Record<string, unknown>).value ?? ''));
    const unit = String((w as Record<string, unknown>).unitCode ?? '').toLowerCase();
    if (Number.isFinite(v)) {
      weightGrams = unit === 'kgm' || unit === 'kg' ? v * 1000
                  : unit === 'lbr' || unit === 'lb' ? v * 453.592
                  : v; // assume grams
    }
  }

  /* Text-signal detection — cheap and universal. Haiku overrides in the
     risk stage. */
  const textCorpus = `${title ?? ''} ${description ?? ''}`;
  const signals: LandingSignals = {
    mentionsBattery:              BATTERY_RE.test(textCorpus),
    mentionsLiquid:               LIQUID_RE.test(textCorpus),
    mentionsMedical:              MEDICAL_RE.test(textCorpus),
    mentionsElectrical:           ELECTRICAL_RE.test(textCorpus),
    mentionsEdibleConsumable:     EDIBLE_RE.test(textCorpus),
    mentionsCounterfeitTrademark: TRADEMARK_RE.test(textCorpus),
  };

  return {
    sellPrice, currency, priceProvenance,
    title: title?.trim() || null,
    description: description?.trim() || null,
    weightGrams,
    dimensions: null,   // Phase 5 leaves dimensions unfilled; JSON-LD rarely has them
    signals,
  };
}

/* ─── JSON-LD ───────────────────────────────────────────────
   Every <script type="application/ld+json"> block is candidate.
   The Product one has @type === "Product" (or an array containing it). */

function extractProductJsonLd(html: string): Record<string, unknown> | null {
  const scriptRE = /<script[^>]+type=["']application\/ld\+json["'][^>]*>([\s\S]*?)<\/script>/gi;
  for (const match of html.matchAll(scriptRE)) {
    const raw = match[1].trim();
    if (!raw) continue;
    try {
      const parsed = JSON.parse(raw);
      const candidates = Array.isArray(parsed) ? parsed : [parsed];
      for (const c of candidates) {
        if (!c || typeof c !== 'object') continue;
        const type = (c as Record<string, unknown>)['@type'];
        const types = Array.isArray(type) ? type : [type];
        if (types.includes('Product')) return c as Record<string, unknown>;
        /* Some sites nest the Product inside a @graph. */
        const graph = (c as Record<string, unknown>)['@graph'];
        if (Array.isArray(graph)) {
          for (const g of graph) {
            const gType = (g as Record<string, unknown> | null)?.['@type'];
            const gTypes = Array.isArray(gType) ? gType : [gType];
            if (gTypes.includes('Product')) return g as Record<string, unknown>;
          }
        }
      }
    } catch { /* malformed JSON-LD — skip and try next block */ }
  }
  return null;
}

/* Shopify's product JSON lives at /products/<handle>.json but Shopify
   themes also embed a `product` object in the page. Cheap to try. */
function extractShopifyProductJson(html: string): Record<string, unknown> | null {
  const m = html.match(/"price":\s*(\d+)[\s,]*"currency":\s*"([A-Z]{3})"/);
  if (m) return { price: Number(m[1]), currency: m[2] };
  return null;
}

/* ─── Helpers ────────────────────────────────────────────── */

function parsePriceString(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const s = String(raw).trim();
  if (!s) return null;
  /* Handles "19.99", "19,99", "$19.99", "€ 1.234,56" (EU thousand-sep). */
  const cleaned = s.replace(/[^\d.,]/g, '');
  if (!cleaned) return null;
  /* If both . and , appear, treat the LAST as decimal sep. */
  const lastDot = cleaned.lastIndexOf('.');
  const lastComma = cleaned.lastIndexOf(',');
  let normalized: string;
  if (lastDot === -1 && lastComma === -1) normalized = cleaned;
  else if (lastDot > lastComma) normalized = cleaned.replace(/,/g, '');
  else normalized = cleaned.replace(/\./g, '').replace(',', '.');
  const n = parseFloat(normalized);
  return Number.isFinite(n) && n > 0 ? n : null;
}

function firstMatch(text: string, re: RegExp): string | null {
  const m = text.match(re);
  return m ? m[1].trim() : null;
}
