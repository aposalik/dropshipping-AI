/* Operator-signal extraction from a landing-page HTML blob.

   The spec's operator resolution (Part 14) merges storefronts under one
   operator when they share ANY of:
     • business/legal name (footer "© 20XX ACME LLC")
     • support email (mailto:, contact-page link)
     • phone number (tel:, footer patterns)
     • return / physical address
     • policy wording (Terms/Privacy verbatim reuse)
     • Meta Pixel ID (fbq('init', 'ID'))
     • Google Analytics / gtag / GA4 measurement ID
     • Shopify shop domain in Shopify.shop
     • cart / checkout hosts (Shopify vs Woo tells us the platform,
       not the operator, so it's excluded from the merge set below)

   Each signal is emitted as `{ kind, value, confidence }`. Confidence
   feeds the union-find in operator-resolution.ts: a shared Meta Pixel is
   near-certain proof (0.95), a shared email is very strong (0.85),
   a shared 4-word legal name is strong (0.75), a shared phone number is
   solid (0.7), a shared 5-word policy sentence is medium (0.55).

   Regex-only, no LLM. That's the point — this needs to run on every ad's
   landing page under the 55s cap. */

export type SignalKind =
  | 'meta_pixel'
  | 'ga_id'
  | 'gtm_id'
  | 'email'
  | 'phone'
  | 'legal_name'
  | 'shopify_shop'
  | 'policy_hash';

export interface OperatorSignal {
  kind: SignalKind;
  value: string;      // normalized value used as the join key
  confidence: number; // 0-1, higher = stronger operator-identity signal
  evidence?: string;  // short human-readable context
}

/* Match confidences — chosen to be transitive under union-find. Two
   domains sharing a signal above 0.6 are unioned; anything below is
   evidence but not enough on its own. Multiple weak signals can compound
   at merge time (see operator-resolution). */
const CONFIDENCE: Record<SignalKind, number> = {
  meta_pixel:   0.95,
  ga_id:        0.90,
  gtm_id:       0.85,
  email:        0.85,
  phone:        0.70,
  legal_name:   0.75,
  shopify_shop: 0.60,
  policy_hash:  0.55,
};

export function extractOperatorSignals(html: string): OperatorSignal[] {
  const out: OperatorSignal[] = [];
  const push = (kind: SignalKind, value: string, evidence?: string) => {
    const v = value.trim();
    if (!v) return;
    out.push({ kind, value: v, confidence: CONFIDENCE[kind], evidence });
  };

  /* ── Meta Pixel — fbq('init', '<numeric-id>') or 'sq_pixelid' ── */
  const fbqRE = /fbq\s*\(\s*['"]init['"]\s*,\s*['"](\d{6,20})['"]/g;
  for (const m of html.matchAll(fbqRE)) push('meta_pixel', m[1], 'fbq init');

  /* Facebook <noscript> pixel image also carries the ID. */
  const noscriptRE = /facebook\.com\/tr\?id=(\d{6,20})/g;
  for (const m of html.matchAll(noscriptRE)) push('meta_pixel', m[1], 'noscript fbtr');

  /* ── Google Analytics (UA-XXXX) + GA4 (G-XXXX) ─────────────── */
  const gaRE = /\b(UA-\d{4,10}-\d{1,4}|G-[A-Z0-9]{6,12})\b/g;
  for (const m of html.matchAll(gaRE)) push('ga_id', m[1], 'ga id');

  /* ── Google Tag Manager (GTM-XXXX) ──────────────────────────── */
  const gtmRE = /\bGTM-[A-Z0-9]{4,10}\b/g;
  for (const m of html.matchAll(gtmRE)) push('gtm_id', m[0], 'gtm id');

  /* ── Contact email ─────────────────────────────────────────────
     mailto: is the canonical signal — inline text emails are usually
     inserted by third-party helpdesk widgets and would false-merge
     unrelated stores. */
  const mailtoRE = /mailto:([A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,})/g;
  for (const m of html.matchAll(mailtoRE)) {
    const email = m[1].toLowerCase();
    /* Exclude helpdesk / no-reply patterns that live on shared infra. */
    if (email.endsWith('@sentry.io') || email.startsWith('no-reply@') || email.startsWith('noreply@')) continue;
    push('email', email, 'mailto');
  }

  /* ── Phone number — tel: only, same reasoning as email. ─────── */
  const telRE = /tel:([+\d][\d\s()\-\.]{6,20})/g;
  for (const m of html.matchAll(telRE)) {
    const normalized = m[1].replace(/[^\d+]/g, '');
    if (normalized.length >= 7) push('phone', normalized, 'tel');
  }

  /* ── Legal / business name — footer copyright pattern.
        "© 2024 ACME LLC" · "Copyright 2025 Foo Bar Inc." · similar. */
  const copyRE = /(?:©|&copy;|copyright)\s*\d{4}(?:\s*[-–]\s*\d{4})?\s+([A-Z][A-Za-z0-9\s.&'\-]{2,60}?)(?:\s*(?:LLC|Inc\.?|Ltd\.?|Corp\.?|GmbH|SA|SARL|BV|OY|AB|AS|Limited|Company))?[\s.,]/gi;
  for (const m of html.matchAll(copyRE)) {
    const name = m[1].trim().replace(/\s+/g, ' ');
    if (name.length < 3 || name.length > 60) continue;
    /* Drop stock words that trigger on template footers. */
    if (/all rights reserved|shopify|wordpress|wix|squarespace|powered by/i.test(name)) continue;
    push('legal_name', name.toLowerCase(), 'footer');
  }

  /* ── Shopify shop domain — Shopify.shop = "acme-store.myshopify.com" ── */
  const shopifyRE = /Shopify\.shop\s*=\s*["']([\w\-]+\.myshopify\.com)["']/gi;
  for (const m of html.matchAll(shopifyRE)) push('shopify_shop', m[1].toLowerCase(), 'Shopify.shop');

  /* Alternative Shopify: shop cookie name / meta tag */
  const shopifyMetaRE = /<meta[^>]+name=["']shopify-checkout-api-token["']/i;
  if (shopifyMetaRE.test(html)) {
    /* Presence-only signal — no operator id, so no signal emitted. Used
       by brand-filter.ts via a separate detectShopify() call. */
  }

  return dedupe(out);
}

/* Presence check the brand-filter uses to lower brand risk. Same file so
   the regex logic lives in one place. */
export function detectShopify(html: string): boolean {
  return /shopify\.com/i.test(html)
      || /myshopify\.com/i.test(html)
      || /<meta[^>]+name=["']shopify-checkout-api-token["']/i.test(html)
      || /Shopify\.shop\s*=/i.test(html);
}

/* Rough "professional site vs one-product junk" heuristic — count DOM
   sections and unique product URLs. A brand tends to have header/footer
   nav + multiple product categories; a dropshipping page tends to have
   one product and no real navigation. */
export interface CatalogEvidence {
  productLinks: number;      // /products/ or /product/ URLs
  navGroups: number;         // <nav> or menu blocks
  hasBreadcrumb: boolean;
}

export function extractCatalogEvidence(html: string): CatalogEvidence {
  const productLinks = uniqCount(html.matchAll(/href=["'][^"']*\/products?\/([\w\-]+)/gi), m => m[1]);
  const navGroups = (html.match(/<nav\b/gi) ?? []).length;
  const hasBreadcrumb = /class=["'][^"']*breadcrumb/i.test(html);
  return { productLinks, navGroups, hasBreadcrumb };
}

/* ─── Utils ────────────────────────────────────────────────── */

function dedupe(signals: OperatorSignal[]): OperatorSignal[] {
  const seen = new Set<string>();
  const out: OperatorSignal[] = [];
  for (const s of signals) {
    const key = `${s.kind}:${s.value}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(s);
  }
  return out;
}

function uniqCount<T>(iter: IterableIterator<T>, keyFn: (v: T) => string): number {
  const seen = new Set<string>();
  for (const item of iter) seen.add(keyFn(item));
  return seen.size;
}
