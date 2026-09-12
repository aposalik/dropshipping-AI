/* Ad-analysis machinery for the Meta Ad Library niche scraper.

   Lives in lib/ rather than in the route because Next.js route files may
   only export HTTP method handlers and route config, so the nightly cron
   cannot import these helpers from the route. */

import {
  dHash, hammingDistance, getCachedHash, setCachedHash, promisePool,
  SAME_CREATIVE_DISTANCE,
} from '@/lib/image-hash';
import {
  contentTokens, sharedTokenCountSet, sharesDistinctiveTokenSet, tokenOverlapSet,
  GENERIC_MODIFIERS,
} from '@/lib/product-text';
import {
  buildSupplierQuery,
  type SupplierMatch,
} from '@/lib/supplier-match';
import { domainAgeBatch, registrableDomain } from '@/lib/domain-age';

/* ═══════════════════════════════════════════════════════════════
   CONSTANTS
   ═══════════════════════════════════════════════════════════════ */

/* ─── Apify hard caps ────────────────────────────────────────────
   The actor (curious_coder/facebook-ads-library-scraper) is billed
   PRICE_PER_DATASET_ITEM at $0.00075/ad. Its input schema has NO
   `max_ads` field — the real keys are `count` (total) and
   `limitPerSource` (per URL). Leaving both blank means "scrape ALL
   available ads", which bills until the account balance runs out.
   We fence it three ways: `count`, `limitPerSource`, and the
   platform-level `maxItems` query param on the run endpoint.
   ─────────────────────────────────────────────────────────────── */
export const MAX_ADS_PASS1 = 1000;
export const MAX_ADS_PASS2 = 1000;

/* Must be >= the scrape caps above, or we pay to collect ads that are
   never read back — the reason this was previously buying 2000 ads per
   pass and analysing the first 500. Keep these numbers in step. */
export const DATASET_READ_LIMIT = Math.max(MAX_ADS_PASS1, MAX_ADS_PASS2);

/* Wall-clock budget for the supplier pass, leaving ~10s of the 55s cap
   for the dataset read, JSON round-trip and persistence. At CJ's ~1.1s
   spacing that covers roughly 30 uncached lookups; anything past the
   deadline is returned unenriched and can be picked up on a re-call,
   since candidates are cached per query. */
export const SUPPLIER_BUDGET_MS = 45_000;

/* RDAP budget for the domain-age brand filter. Sized to leave the bulk
   of the 55s `results` cap for hashing and the O(n²) clusterer; domains
   not resolved in time are treated as unknown and kept. */
export const DOMAIN_AGE_BUDGET_MS = 8_000;

/* Signal severity, for one-way downgrades — the supplier gate may lower
   a product's signal but must never raise it. */
export const SIGNAL_RANK: Record<'test' | 'investigate' | 'watch' | 'skip', number> = {
  test: 3, investigate: 2, watch: 1, skip: 0,
};

/* NL and BR were removed from the product-research workflow. Kept as a
   whitelist rather than a passthrough on purpose: an unknown code falls
   back to US instead of being forwarded to the Ad Library, so a stale
   bookmark or an old cron row asking for `BR` degrades to a valid
   search rather than an empty one. */
export const MARKETPLACE_CODES: Record<string, string> = {
  US: 'US', GB: 'GB', DE: 'DE', FR: 'FR', AU: 'AU', CA: 'CA',
  IT: 'IT', ES: 'ES', IN: 'IN', JP: 'JP',
};

/* ─── Hook phrase categories ─────────────────────────────────────
   Six semantic buckets rather than one flat list. Every dropshipping
   ad leans on at least one of these registers, and querying one phrase
   per CATEGORY covers all six angles for the same six Apify URLs the
   flat list already cost — where querying one phrase per PHRASE would
   be 24 URLs and 4x the bill for heavily overlapping results.

   Which phrase represents a category rotates per run (see
   `hookQueries`), so the nightly cron sweeps all 24 phrases over four
   nights while any single run stays at six queries.
   ─────────────────────────────────────────────────────────────── */
export const HOOK_CATEGORIES: Record<string, string[]> = {
  /* Problem-aware buyer. The strongest dropshipping register: the ad
     names the irritation before it names the product. */
  pain: ['tired of', 'sick of', 'stop struggling with', 'never deal with again'],
  /* Late-discovery framing — reliably indicates an unbranded item the
     viewer is not expected to recognise. */
  discovery: [
    'I wish I found this sooner', 'where has this been',
    'why didn\'t I know about this', 'how did I live without this',
  ],
  /* Infrastructure tells rather than copy tells. `myshopify.com` in
     particular surfaces stores that never bothered with a custom
     domain, which is close to a dropshipper fingerprint. */
  store: ['myshopify.com', 'free shipping worldwide', 'only 3 left', 'flash sale'],
  proof: [
    'over 10,000 sold', 'thousands of happy customers',
    '5-star reviews', 'going viral',
  ],
  /* Risk reversal is what a seller adds once the product converts and
     returns are the bottleneck — a mid-lifecycle marker. */
  risk: ['30-day money back', 'risk free', 'satisfaction guaranteed', 'money back guarantee'],
  urgency: ['selling fast', 'selling out', 'almost gone', 'today only'],
};

/* One query per category. `rotation` selects which phrase represents
   each category; the cron passes a day index so coverage accumulates
   across nights instead of re-buying the same six searches. */
export function hookQueries(rotation = 0): string[] {
  const r = Math.abs(Math.floor(rotation));
  return Object.values(HOOK_CATEGORIES).map(
    phrases => phrases[r % phrases.length],
  );
}

/* ─── Rotation index ─────────────────────────────────────────────
   The single definition of "which day is it" for every source in the
   system — Ad Library hooks and TikTok hooks alike. Both surfaces call
   this so a manual run and that night's cron run pick the SAME phrase
   set; two inline `Date.now()/86_400_000` expressions would drift the
   moment one of them rounded differently.

   Days since the Unix epoch in UTC. UTC deliberately, not local time:
   the cron stores a `run_date` string and a browser sits in whatever
   timezone the user is in, and only a UTC day boundary makes those two
   agree on the same integer.
   ─────────────────────────────────────────────────────────────── */
export function dayIndex(when?: string | number | Date): number {
  const ms = when === undefined
    ? Date.now()
    : typeof when === 'string'
      /* `run_date` is a bare YYYY-MM-DD; pinning it to midnight UTC
         keeps it on the same grid as Date.now(). */
      ? Date.parse(when.length === 10 ? `${when}T00:00:00Z` : when)
      : Number(when instanceof Date ? when.getTime() : when);
  if (!Number.isFinite(ms)) return 0;
  return Math.floor(ms / 86_400_000);
}

export const META_AD_SEARCH_TERMS: Record<string, string[]> = {
  /* Kept as a key so existing callers resolve; the route now prefers
     hookQueries() for the 'all' niche. */
  all: hookQueries(0),
  'pet care': [
    'pet hair remover', 'dog grooming tool', 'pet mess finally solved',
    'pet stain remover', 'cat litter solution',
  ],
  'baby & new parents': [
    'baby monitor smart', 'newborn must have', 'baby sleep solution',
    'diaper bag organizer',
  ],
  'home gadgets': [
    'never clean again', 'home hack you need', 'smart home gadget',
    'home organizer game changer',
  ],
  kitchen: [
    'kitchen gadget shop now', 'cooking hack you need',
    'kitchen tool free shipping', 'meal prep easier',
  ],
  'beauty & wellness': [
    'led face mask', 'skincare routine game changer',
    'gua sha facial tool', 'beauty tool you need',
  ],
  fitness: [
    'home gym equipment', 'resistance band set',
    'posture corrector', 'workout from home',
  ],
  'car accessories': [
    'car organizer shop now', 'dash cam free shipping',
    'car gadget you need', 'tired of messy car',
  ],
  travel: [
    'travel organizer shop now', 'packing cube set',
    'carry on bag', 'travel hack you need',
  ],
  'cleaning & organization': [
    'cleaning hack you need', 'organization solution',
    'declutter game changer', 'never scrub again',
  ],
  'garden & outdoor': [
    'garden tool shop now', 'outdoor gadget you need',
    'lawn care solution', 'plant care easy',
  ],
  'pain relief & comfort': [
    'back pain relief device', 'posture corrector shop now',
    'neck pain solution', 'pain relief finally',
  ],
  'kids & education': [
    'kids learning toy', 'educational toy free shipping',
    'stem toy you need', 'children activity set',
  ],
  'personal safety': [
    'personal alarm shop now', 'safety gadget',
    'gps tracker free shipping', 'security camera home',
  ],
};

/* ─── Task 1a: Domain blocklist ──────────────────────────────── */
const BLOCKED_DOMAINS = new Set([
  'play.google.com', 'itunes.apple.com', 'apps.apple.com', 'apps.facebook.com',
  'linktr.ee', 'facebook.com', 'instagram.com', 'm.me',
  'clickfunnels.com', 'gohighlevel.com', 'systeme.io', 'kajabi.com', 'teachable.com',
  'typeform.com', 'jotform.com', 'calendly.com', 'hubspot.com',
]);

function isDomainBlocked(domain: string): boolean {
  const d = domain.toLowerCase().replace(/^www\./, '');
  if (BLOCKED_DOMAINS.has(d)) return true;
  if (d.startsWith('amazon.') || d.includes('.amazon.')) return true;
  for (const blocked of BLOCKED_DOMAINS) {
    if (d.endsWith('.' + blocked)) return true;
  }
  return false;
}

/* ─── Task 1b: Offer-type classifier ─────────────────────────── */
type OfferType = 'physical' | 'app' | 'supplement' | 'telehealth' | 'subscription' | 'leadgen' | 'info';

const OFFER_PATTERNS: [OfferType, string[]][] = [
  ['app', ['download the app', 'install now', 'get the app', 'app store', 'google play', 'free trial', 'play now', 'download free']],
  ['supplement', ['capsules', 'gummies', 'supplement', 'doctor formulated', 'clinically studied', 'clinically proven', 'dietary', 'mg per serving', 'probiotic', 'ashwagandha', 'mushroom blend', 'nootropic']],
  ['telehealth', ['prescription', 'licensed provider', 'consultation', 'telehealth', 'prescribed', 'doctor visit', 'treatment plan']],
  ['subscription', ['subscribe & save', 'subscribe and save', 'cancel anytime', 'monthly plan', 'per month', 'membership', 'auto-refill', 'first month free']],
  ['leadgen', ['book a call', 'free quote', 'schedule a demo', 'apply now', 'get a quote', 'sign up free']],
  ['info', ['free ebook', 'masterclass', 'webinar', 'free training', 'course', 'coaching']],
];

function classifyOfferType(adCopy: string, ctaText: string, linkTitle: string): OfferType {
  const text = `${adCopy} ${ctaText} ${linkTitle}`.toLowerCase();
  for (const [type, patterns] of OFFER_PATTERNS) {
    for (const p of patterns) {
      if (text.includes(p)) return type;
    }
  }
  return 'physical';
}

/* ═══════════════════════════════════════════════════════════════
   HELPERS
   ═══════════════════════════════════════════════════════════════ */

function extractImage(snapshot: Record<string, unknown>): string {
  const images = snapshot.images as { original_image_url?: string; resized_image_url?: string }[] | undefined;
  if (images?.[0]) return images[0].resized_image_url || images[0].original_image_url || '';
  const videos = snapshot.videos as { video_preview_image_url?: string }[] | undefined;
  if (videos?.[0]?.video_preview_image_url) return videos[0].video_preview_image_url;
  return '';
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '').replace(/\?.*/,'');
  } catch {
    return '';
  }
}

export function normalizeProductUrl(raw: string): string {
  try {
    const u = new URL(raw);
    const host = u.hostname.replace(/^www\./, '').replace(/\?.*/, '');
    const path = u.pathname.replace(/\/+$/, '').split('?')[0];
    return `${host}${path}`.toLowerCase();
  } catch {
    return '';
  }
}

function parseStartMs(raw: unknown): number | null {
  if (!raw) return null;
  const ms = typeof raw === 'number' ? raw * 1000 : new Date(String(raw)).getTime();
  return isNaN(ms) ? null : ms;
}

/* ─── Task 3c: Union-Find for clustering ─────────────────────── */
class UnionFind {
  parent: number[];
  rank: number[];

  constructor(n: number) {
    this.parent = Array.from({ length: n }, (_, i) => i);
    this.rank = new Array(n).fill(0);
  }

  find(x: number): number {
    if (this.parent[x] !== x) this.parent[x] = this.find(this.parent[x]);
    return this.parent[x];
  }

  union(x: number, y: number): void {
    const px = this.find(x);
    const py = this.find(y);
    if (px === py) return;
    if (this.rank[px] < this.rank[py]) this.parent[px] = py;
    else if (this.rank[px] > this.rank[py]) this.parent[py] = px;
    else { this.parent[py] = px; this.rank[px]++; }
  }
}

/* ─── Text similarity fallback ───────────────────────────────── */

/* Match thresholds. Titles are already brand- and marketing-stripped so
   a high bar is safe there; ad copy is noisy, so it gets a lower bar
   plus a minimum-length guard. */
/* 0.5, not higher: real listings pad the product noun with different
   filler ("Portable Neck Fan Cooling" vs "Wearable Neck Fan Rechargeable"
   overlap at exactly 0.50). Safety comes from sharesDistinctiveToken,
   not from a high threshold. */
const TITLE_MATCH_THRESHOLD = 0.5;
const COPY_MATCH_THRESHOLD = 0.45;
const MIN_COPY_TOKENS = 8;

/* ═══════════════════════════════════════════════════════════════
   TYPES
   ═══════════════════════════════════════════════════════════════ */

export interface MetaProduct {
  id: string;
  name: string;
  image: string;
  score: number;
  why: string;
  signal: 'test' | 'investigate' | 'watch' | 'skip';
  adVariants: number;
  adCount: number;
  daysRunning: number;
  storeLink: string;
  storeDomain: string;
  currentMarketplace: string;
  recommendedMarketplace: string;
  pageName: string;
  pageLikes: number;
  hasVideo: boolean;
  adCopy: string;
  adLibraryUrl: string;
  ctaText: string;
  distinctDomains: number;
  domains: string[];
  euReach: number | null;
  collationDelta: number | null;
  /* Short, brand-stripped query used for supplier lookup. Carried on the
     product so `?action=supplier` can run against a persisted session
     without re-deriving it from the raw ads. */
  productQuery: string;
  /* Representative creative's dHash, for ad-vs-supplier-photo comparison. */
  imageHash: string | null;
  /* Filled by `?action=supplier`; null until that pass runs. */
  supplier: SupplierMatch | null;
  /* True when RDAP could not date any store in the cluster. Optional so
     TikTok-origin rows, which have no domain at all, can omit it. */
  domainAgeUnknown?: boolean;
}

interface RejectionStats {
  domain: number;
  offerType: Record<string, number>;
  /* Hard brand exclusions, counted separately so a scan that returns
     little can be read: "filtered 40 brand listings" is a working
     filter, "filtered 0" with no results is a broken scraper. */
  brand: {
    domainAge: number;
    establishedPage: number;
    multiProductPage: number;
    awarenessAd: number;
    nameInDomain: number;
  };
}

/* ═══════════════════════════════════════════════════════════════
   BRAND EXCLUSIONS (hard filters, not score penalties)

   The score already penalises brand-shaped signals (page likes > 250K
   is −25, runtime > 270d is −20). That was not enough: a brand with a
   genuinely strong product still clears the threshold on domain count
   and variant volume, and lands in the results as a "winner" nobody
   can source or undercut.

   These five remove the listing outright. Each one fails OPEN on a
   MISSING signal — see the domain-age note below for the one place
   where "missing" is no longer free.
   ═══════════════════════════════════════════════════════════════ */

const BRAND = {
  /* Two years. A dropshipper testing a product this quarter is not on a
     domain registered before it existed. */
  MAX_DOMAIN_AGE_DAYS: 730,
  /* Charged when RDAP could not date the domain at all.

     The old behaviour was silent: unknown → keep, no mark, no cost. That
     is what let JIYU, Ganic, INIA, Dr.Pen and SkinPop through a test
     scan — every one of them an established brand, every one of them on
     a registrar or TLD RDAP would not answer for, so the single filter
     built to catch them never fired and nothing in the output said so.

     Still not a hard exclusion, because an RDAP outage would then empty
     the scan. A penalty is the honest middle: an unknown-age store can
     still surface, it just has to earn its place on domain count,
     runtime and variants instead of being waved through. */
  UNKNOWN_AGE_PENALTY: 10,
  /* Both must be true: a big page alone can be a scaled dropshipper,
     and a long run alone can be an evergreen product. Together they
     describe an established advertiser. */
  ESTABLISHED_LIKES: 75_000,
  ESTABLISHED_DAYS: 180,
  /* The strongest of the four. Dropshippers run 1–3 hero products;
     a page pushing four unrelated products in one scan is a catalogue. */
  MAX_CLUSTERS_PER_PAGE: 4,
} as const;

/* Direct-response markers. An ad with neither a price nor a
   buy-now-shaped CTA is brand awareness, not a product test. */
const CTA_PATTERNS = [
  'shop now', 'get yours', 'order now', 'buy now', 'shop the', 'get it now',
  'order yours', 'add to cart', 'claim yours', 'grab yours', 'buy it now',
  'get 50%', 'shop sale',
];
const PRICE_RE = /(?:[$£€₺]\s?\d|\d+\s?(?:usd|eur|gbp)\b|\b\d+% off\b|\bonly \d+\b)/i;

function isDirectResponse(bodyText: string, ctaText: string): boolean {
  const body = bodyText.toLowerCase();
  const cta = ctaText.toLowerCase().replace(/_/g, ' ');
  if (PRICE_RE.test(bodyText)) return true;
  /* Meta's own CTA enum ("SHOP_NOW", "ORDER_NOW") counts — it is set by
     the advertiser and is exactly the intent signal we want. */
  return CTA_PATTERNS.some(p => cta.includes(p) || body.includes(p));
}

/* ─── Level 1 store group (one product listing on one store) ── */
interface StoreGroup {
  key: string;
  domain: string;
  ads: Record<string, unknown>[];
  topAd: Record<string, unknown>;
  imageUrl: string;
  imageHash: string | null;
  adCopyNormalized: string;
  /* Product title with brand + marketing tokens stripped. Two stores
     dropshipping the same item converge here far more reliably than in
     ad copy, which every seller rewrites. */
  titleNormalized: string;
  /* Title as the advertiser wrote it. Kept alongside the normalized form
     because brand exclusion 5 needs precisely the tokens normalization
     throws away — the brand name is the evidence there, not noise. */
  titleRaw: string;
  /* True when RDAP could not date this store's domain. Costs
     BRAND.UNKNOWN_AGE_PENALTY at scoring time. */
  domainAgeUnknown: boolean;
  adVariants: number;
  earliestMs: number;
  pageLikes: number;
  hasVideo: boolean;
  pageName: string;
  linkUrl: string;
  bodyText: string;
  ctaText: string;
  adArchiveId: string;
  pageId: string;
}

/* ═══════════════════════════════════════════════════════════════
   Task 2: SCORING (brand-aware)
   ═══════════════════════════════════════════════════════════════ */

function scoreAndClassify(
  adVariants: number,
  daysRunning: number,
  adCount: number,
  pageLikes: number,
  hasVideo: boolean,
  distinctDomains: number,
  euReach: number | null,
  collationDelta: number | null,
  domainAgeUnknown: boolean,
): { score: number; signal: MetaProduct['signal']; why: string } {
  let score = 0;
  const reasons: string[] = [];

  // EU reach (DSA transparency)
  if (euReach !== null && euReach > 0) {
    if (euReach >= 500_000) { score += 35; reasons.push(`${Math.round(euReach / 1000)}K EU reach (massive)`); }
    else if (euReach >= 100_000) { score += 25; reasons.push(`${Math.round(euReach / 1000)}K EU reach`); }
    else if (euReach >= 10_000) { score += 15; reasons.push(`${Math.round(euReach / 1000)}K EU reach`); }
    else { score += 5; }
  }

  // Task 3d: distinctDomains — the key signal
  if (distinctDomains === 1) { reasons.push('single seller (unproven)'); }
  else if (distinctDomains === 2) { score += 15; reasons.push('2 stores selling this'); }
  else if (distinctDomains >= 3 && distinctDomains <= 12) { score += 45; reasons.push(`${distinctDomains} independent stores (validated)`); }
  else if (distinctDomains >= 13 && distinctDomains <= 20) { score += 20; reasons.push(`${distinctDomains} stores (getting crowded)`); }
  else if (distinctDomains > 20) { score -= 15; reasons.push(`${distinctDomains} stores (saturated — you're late)`); }

  // Task 2d: ad variants (formerly replication) — reduced to *1, capped at 15
  const variantsCapped = Math.min(adVariants, 15);
  score += variantsCapped;
  if (adVariants >= 10) reasons.push(`${adVariants} ad variants`);

  // Task 2b: banded runtime
  if (daysRunning >= 7 && daysRunning <= 13) { score += 10; reasons.push(`${daysRunning} days active`); }
  else if (daysRunning >= 14 && daysRunning <= 120) { score += 25; reasons.push(`Running ${daysRunning} days (proven)`); }
  else if (daysRunning >= 121 && daysRunning <= 270) { score += 10; reasons.push(`Running ${daysRunning} days`); }
  else if (daysRunning > 270) { score -= 20; reasons.push(`Running ${daysRunning} days (window closed / brand)`); }

  // Ad count
  score += Math.min(adCount, 10) * 2;
  if (adCount >= 10) reasons.push(`${adCount} ads (high confidence)`);

  // Task 3e: acceleration on distinctDomains
  if (collationDelta !== null && collationDelta > 0) {
    if (collationDelta >= 10) { score += 20; reasons.push(`+${collationDelta} new stores since last scan (accelerating)`); }
    else if (collationDelta >= 3) { score += 10; reasons.push(`+${collationDelta} new stores since last scan`); }
  }

  // Task 2a: inverted page likes
  if (pageLikes < 5_000) { score += 10; reasons.push('small page (fresh store)'); }
  else if (pageLikes <= 50_000) { score += 5; reasons.push('scaling store'); }
  else if (pageLikes <= 250_000) { /* 0 — established DTC */ }
  else { score -= 25; reasons.push(`${Math.round(pageLikes / 1000)}K page likes (brand)`); }

  if (hasVideo) { score += 5; }

  /* Unverifiable store age. Charged here, and reserved a slot in `why`
     below — a silent penalty is indistinguishable from a weak product,
     and this one is the difference between "we checked" and "we
     couldn't". */
  if (domainAgeUnknown) score -= BRAND.UNKNOWN_AGE_PENALTY;

  let signal: MetaProduct['signal'];
  if (score >= 50 && daysRunning >= 14 && distinctDomains >= 2) signal = 'test';
  else if (score >= 30 && daysRunning >= 7) signal = 'investigate';
  else if (score >= 15) signal = 'watch';
  else signal = 'skip';

  /* The flag takes one of the four slots rather than competing for one,
     so it cannot be pushed off the end by a product with many signals. */
  const shown = reasons.slice(0, domainAgeUnknown ? 3 : 4);
  if (domainAgeUnknown) shown.push('domain age unknown (unverified store)');

  const why = shown.join(' · ') || 'Early signal';
  return { score, signal, why };
}

/* ═══════════════════════════════════════════════════════════════
   PIPELINE: Filter → Group → Hash → Cluster → Score
   ═══════════════════════════════════════════════════════════════ */

function filterAndBuildStoreGroups(
  ads: Record<string, unknown>[],
): { groups: StoreGroup[]; rejected: RejectionStats } {
  const rejected: RejectionStats = {
    domain: 0,
    offerType: {},
    brand: {
      domainAge: 0, establishedPage: 0, multiProductPage: 0,
      awarenessAd: 0, nameInDomain: 0,
    },
  };

  // Dedup by ad_archive_id
  const seen = new Set<string>();
  const deduped: Record<string, unknown>[] = [];
  for (const ad of ads) {
    const archiveId = String(ad.ad_archive_id ?? '');
    if (archiveId && seen.has(archiveId)) continue;
    if (archiveId) seen.add(archiveId);
    deduped.push(ad);
  }

  // Filter: domain blocklist + offer type
  const filtered: Record<string, unknown>[] = [];
  for (const ad of deduped) {
    const snapshot = (ad.snapshot ?? {}) as Record<string, unknown>;
    const linkUrl = String(snapshot.link_url ?? snapshot.caption ?? '');
    const domain = extractDomain(linkUrl);

    if (domain && isDomainBlocked(domain)) {
      rejected.domain++;
      continue;
    }

    const bodyObj = snapshot.body as Record<string, string> | string | undefined;
    const bodyText = typeof bodyObj === 'string' ? bodyObj : (bodyObj?.text ?? '');
    const ctaText = String(snapshot.cta_text ?? '');
    const linkTitle = String(snapshot.link_title ?? snapshot.title ?? '');
    const offerType = classifyOfferType(bodyText, ctaText, linkTitle);

    if (offerType !== 'physical') {
      rejected.offerType[offerType] = (rejected.offerType[offerType] ?? 0) + 1;
      continue;
    }

    filtered.push(ad);
  }

  // Level 1: group by normalized URL
  const byUrl = new Map<string, Record<string, unknown>[]>();
  for (const ad of filtered) {
    const snapshot = (ad.snapshot ?? {}) as Record<string, unknown>;
    const linkUrl = String(snapshot.link_url ?? snapshot.caption ?? '');
    const key = normalizeProductUrl(linkUrl) || String(ad.page_id || ad.page_name || 'unknown');
    if (!byUrl.has(key)) byUrl.set(key, []);
    byUrl.get(key)!.push(ad);
  }

  // Build StoreGroup per URL group
  const groups: StoreGroup[] = [];
  for (const [key, groupAds] of byUrl) {
    const topAd = groupAds.reduce((best, ad) => {
      const c = Number(ad.collation_count ?? 0);
      return c > Number(best.collation_count ?? 0) ? ad : best;
    }, groupAds[0]);

    const snapshot = (topAd.snapshot ?? {}) as Record<string, unknown>;
    const bodyObj = snapshot.body as Record<string, string> | string | undefined;
    const bodyText = typeof bodyObj === 'string' ? bodyObj : (bodyObj?.text ?? '');
    const linkUrl = String(snapshot.link_url ?? snapshot.caption ?? '');
    const imageUrl = extractImage(snapshot);
    const domain = extractDomain(linkUrl);

    let earliestMs = Infinity;
    for (const ad of groupAds) {
      const ms = parseStartMs(ad.start_date);
      if (ms !== null && ms < earliestMs) earliestMs = ms;
    }

    const adVariants = groupAds.reduce((sum, ad) => sum + Number(ad.collation_count ?? 1), 0);

    groups.push({
      key,
      domain,
      ads: groupAds,
      topAd,
      imageUrl,
      imageHash: null,
      adCopyNormalized: bodyText.toLowerCase().replace(/[^a-z0-9\s]/g, '').trim(),
      titleNormalized: normalizeProductTitle(
        String(snapshot.link_title ?? snapshot.title ?? ''),
        String(topAd.page_name ?? ''),
        domain,
      ),
      titleRaw: String(snapshot.link_title ?? snapshot.title ?? ''),
      domainAgeUnknown: false,
      adVariants,
      earliestMs,
      pageLikes: Math.max(...groupAds.map(ad => Number(((ad.snapshot ?? {}) as Record<string, unknown>).page_like_count ?? 0))),
      hasVideo: groupAds.some(ad => ((ad.snapshot ?? {}) as Record<string, unknown>).display_format === 'VIDEO'),
      pageName: String(topAd.page_name ?? ''),
      linkUrl,
      bodyText,
      ctaText: String(snapshot.cta_text ?? ''),
      adArchiveId: String(topAd.ad_archive_id ?? ''),
      pageId: String(topAd.page_id ?? ''),
    });
  }

  /* ── Brand exclusions 2, 4 and 5 (synchronous, per store group) ──
     Run after grouping, not per ad: all three questions are about the
     LISTING. A single awareness ad inside an otherwise direct-response
     group is normal creative mix, so a group survives if ANY of its ads
     sells.

     Exclusion 5 needs every group present before it can run — its
     uniqueness guard is a statement about the whole scan — which is why
     the token index is built here rather than inside the loop. */
  const titleTokens = titleTokenDomains(groups);

  const kept: StoreGroup[] = [];
  for (const g of groups) {
    const daysRunning = g.earliestMs === Infinity
      ? null
      : Math.floor((Date.now() - g.earliestMs) / 86_400_000);

    if (
      g.pageLikes > BRAND.ESTABLISHED_LIKES &&
      daysRunning !== null && daysRunning > BRAND.ESTABLISHED_DAYS
    ) {
      rejected.brand.establishedPage++;
      continue;
    }

    const sells = g.ads.some(ad => {
      const s = (ad.snapshot ?? {}) as Record<string, unknown>;
      const b = s.body as Record<string, string> | string | undefined;
      return isDirectResponse(
        typeof b === 'string' ? b : (b?.text ?? ''),
        String(s.cta_text ?? ''),
      );
    });
    if (!sells) {
      rejected.brand.awarenessAd++;
      continue;
    }

    if (isSelfBrandedStore(g, titleTokens)) {
      rejected.brand.nameInDomain++;
      continue;
    }

    kept.push(g);
  }

  return { groups: kept, rejected };
}

/* ─── Brand exclusion 1: domain age (async, network) ─────────────
   Separate pass because RDAP is a network call per domain and the
   filter above is free.

   Absence from the age map still means "unknown", and unknown still
   KEEPS the product — dropping on absence of evidence would turn an
   RDAP outage into an empty scan. What changed is that unknown is no
   longer free: the group is marked, and `scoreAndClassify` charges
   BRAND.UNKNOWN_AGE_PENALTY for it. See the constant for why. */
async function filterByDomainAge(
  groups: StoreGroup[], rejected: RejectionStats, deadlineMs: number,
): Promise<StoreGroup[]> {
  const domains = groups.map(g => g.domain).filter(Boolean);
  if (domains.length === 0) return groups;

  const ages = await domainAgeBatch(domains, deadlineMs);
  /* Nothing resolved at all: the lookup itself is down, not the domains.
     Penalising every product for an outage would just shift the whole
     table down by 10 and change no ranking, so mark nothing. */
  if (ages.size === 0) return groups;

  return groups.filter(g => {
    if (!g.domain) return true;
    const age = ages.get(registrableDomain(g.domain));
    if (age === undefined) {
      g.domainAgeUnknown = true;
      return true;
    }
    if (age > BRAND.MAX_DOMAIN_AGE_DAYS) {
      rejected.brand.domainAge++;
      return false;
    }
    return true;
  });
}

/* ─── Brand exclusion 3: catalogue pages ─────────────────────────
   The most discriminating of the four, and the only one that needs the
   clustering result: it counts how many DISTINCT products one page
   advertises in this scan. Dropshippers concentrate on 1–3 heroes;
   a page with four unrelated clusters is running a catalogue.

   Counted on clusters rather than ads or listings on purpose — ten ads
   for one product is a scaling dropshipper, which this must not touch. */
function dropCataloguePages(
  clusters: StoreGroup[][], rejected: RejectionStats,
): StoreGroup[][] {
  const clustersPerPage = new Map<string, number>();
  for (const cluster of clusters) {
    for (const page of new Set(cluster.map(g => g.pageId || g.pageName).filter(Boolean))) {
      clustersPerPage.set(page, (clustersPerPage.get(page) ?? 0) + 1);
    }
  }

  const catalogue = new Set(
    [...clustersPerPage.entries()]
      .filter(([, n]) => n >= BRAND.MAX_CLUSTERS_PER_PAGE)
      .map(([page]) => page),
  );
  if (catalogue.size === 0) return clusters;

  const out: StoreGroup[][] = [];
  for (const cluster of clusters) {
    /* Drop only the catalogue page's own listings. A cluster that other
       independent stores also sell stays alive with those stores — the
       multi-domain evidence is the whole thesis and must survive one
       brand joining in. */
    const survivors = cluster.filter(g => !catalogue.has(g.pageId || g.pageName));
    const removed = cluster.length - survivors.length;
    if (removed > 0) rejected.brand.multiProductPage += removed;
    if (survivors.length > 0) out.push(survivors);
  }
  return out;
}

/* ─── Hash images for store groups ───────────────────────────── */
async function hashStoreGroups(groups: StoreGroup[]): Promise<void> {
  // Sort by adVariants desc, cap at 150
  const toHash = groups
    .filter(g => g.imageUrl)
    .sort((a, b) => b.adVariants - a.adVariants)
    .slice(0, 100);

  await promisePool(toHash, 10, async (group) => {
    const cached = await getCachedHash(group.imageUrl);
    if (cached) {
      group.imageHash = cached;
      return;
    }
    const hash = await dHash(group.imageUrl);
    if (hash) {
      group.imageHash = hash;
      await setCachedHash(group.imageUrl, hash);
    }
  });
}

/* ─── Level 2: Cluster store groups by creative similarity ──── */
function clusterStoreGroups(groups: StoreGroup[]): StoreGroup[][] {
  const n = groups.length;
  if (n === 0) return [];

  const uf = new UnionFind(n);

  // Tokenize once per group, not once per pair. With ~600 groups the pair
  // loop runs ~180k times; rebuilding these Sets inside it was the dominant
  // cost at full-dataset volumes.
  const titleTokens = groups.map(g => contentTokens(g.titleNormalized));
  const copyTokens = groups.map(g => contentTokens(g.adCopyNormalized));

  for (let i = 0; i < n; i++) {
    for (let j = i + 1; j < n; j++) {
      // Same domain → same cluster (same store, different products is fine)
      if (groups[i].domain && groups[i].domain === groups[j].domain) {
        // Don't auto-merge same domain — we WANT different domains to merge
        // Same domain with same product already grouped at Level 1
        continue;
      }

      // Signal 1: near-identical creative
      if (groups[i].imageHash && groups[j].imageHash) {
        if (hammingDistance(groups[i].imageHash!, groups[j].imageHash!) <= SAME_CREATIVE_DISTANCE) {
          uf.union(i, j);
          continue;
        }
      }

      // Signal 2: product title. Independent of the creative, so it runs
      // even when both images hashed and failed to match — same product,
      // different footage is the common dropshipping case.
      // Requires >= 2 shared content words so a single generic token
      // ("pet", "portable") can't merge unrelated products.
      const ti = titleTokens[i];
      const tj = titleTokens[j];
      if (
        ti.size > 0 && tj.size > 0 &&
        sharedTokenCountSet(ti, tj) >= 2 &&
        sharesDistinctiveTokenSet(ti, tj) &&
        tokenOverlapSet(ti, tj) >= TITLE_MATCH_THRESHOLD
      ) {
        uf.union(i, j);
        continue;
      }

      // Signal 3: ad-copy fallback when at least one image hash is missing.
      // Threshold lowered from 0.70 — sellers rewrite hooks, so 0.70 almost
      // never fired. The token-count floor guards against short generic copy
      // trivially clearing the lower bar.
      if (!groups[i].imageHash || !groups[j].imageHash) {
        if (
          copyTokens[i].size >= MIN_COPY_TOKENS &&
          copyTokens[j].size >= MIN_COPY_TOKENS &&
          tokenOverlapSet(copyTokens[i], copyTokens[j]) >= COPY_MATCH_THRESHOLD
        ) {
          uf.union(i, j);
        }
      }
    }
  }

  // Collect clusters
  const clusterMap = new Map<number, StoreGroup[]>();
  for (let i = 0; i < n; i++) {
    const root = uf.find(i);
    if (!clusterMap.has(root)) clusterMap.set(root, []);
    clusterMap.get(root)!.push(groups[i]);
  }

  return [...clusterMap.values()];
}

/* ─── Build MetaProducts from clusters ───────────────────────── */
function buildProducts(
  clusters: StoreGroup[][],
  market: string,
  prevDomainsByKey?: Map<string, number>,
): MetaProduct[] {
  const products: MetaProduct[] = [];

  for (const cluster of clusters) {
    // Aggregate cluster stats
    const allAds = cluster.flatMap(g => g.ads);
    const domains = [...new Set(cluster.map(g => g.domain).filter(Boolean))];
    const distinctDomains = domains.length || 1;
    const distinctPageIds = new Set(allAds.map(ad => String(ad.page_id || ''))).size;
    const adVariants = cluster.reduce((sum, g) => sum + g.adVariants, 0);
    const adCount = allAds.length;
    const pageLikes = Math.max(...cluster.map(g => g.pageLikes));
    const hasVideo = cluster.some(g => g.hasVideo);

    let earliestMs = Infinity;
    for (const g of cluster) {
      if (g.earliestMs < earliestMs) earliestMs = g.earliestMs;
    }
    const daysRunning = earliestMs === Infinity ? 0 : Math.max(0, Math.floor((Date.now() - earliestMs) / 86400000));

    // Pick the store group with highest adVariants as representative
    const rep = cluster.reduce((best, g) => g.adVariants > best.adVariants ? g : best, cluster[0]);
    const snapshot = (rep.topAd.snapshot ?? {}) as Record<string, unknown>;
    const image = extractImage(snapshot);

    // EU reach
    let euReach: number | null = null;
    for (const ad of allAds) {
      const r = Number(ad.eu_total_reach ?? (ad as Record<string, unknown>).reach_estimate ?? 0);
      if (r > 0) euReach = Math.max(euReach ?? 0, r);
    }

    // History diff on distinctDomains
    const clusterKey = rep.key;
    const prevDomains = prevDomainsByKey?.get(clusterKey);
    const collationDelta = prevDomains !== undefined ? distinctDomains - prevDomains : null;

    /* Only when EVERY store in the cluster is unverifiable. One dated
       domain among them is positive evidence about the product — the
       cluster is the unit being scored, not the individual store. */
    const domainAgeUnknown = cluster.every(g => g.domainAgeUnknown);

    const { score, signal, why } = scoreAndClassify(
      adVariants, daysRunning, adCount, pageLikes, hasVideo,
      distinctDomains, euReach, collationDelta, domainAgeUnknown,
    );

    if (score < 5) continue;
    if (!rep.linkUrl && !rep.pageName) continue;

    let productName = rep.pageName;
    if (rep.bodyText) {
      const firstLine = rep.bodyText.split(/[.!?\n]/).filter(Boolean)[0]?.trim();
      if (firstLine && firstLine.length > 10 && firstLine.length < 60) {
        productName = firstLine;
      }
    }

    products.push({
      id: `meta_${rep.adArchiveId || Math.random().toString(36).slice(2)}`,
      name: productName || 'Unknown Product',
      image,
      score,
      why,
      signal,
      adVariants,
      adCount,
      daysRunning,
      storeLink: rep.linkUrl,
      storeDomain: rep.domain,
      currentMarketplace: market,
      recommendedMarketplace: '',
      pageName: rep.pageName,
      pageLikes,
      hasVideo,
      adCopy: String(rep.bodyText).slice(0, 300),
      adLibraryUrl: rep.adArchiveId ? `https://www.facebook.com/ads/library/?id=${rep.adArchiveId}` : '',
      ctaText: rep.ctaText,
      distinctDomains,
      domains,
      euReach,
      collationDelta,
      /* Built from the brand-stripped title, not the display name: the
         display name falls back to the page name or a line of ad copy,
         neither of which is searchable in a supplier catalogue. */
      productQuery: buildSupplierQuery(rep.titleNormalized, productName),
      imageHash: rep.imageHash,
      supplier: null,
      domainAgeUnknown,
    });
  }

  products.sort((a, b) => b.score - a.score);
  return products.slice(0, 20);
}

/* ─── Extract product nouns for two-pass search ──────────────── */

/* Marketing filler that appears in every ad and carries no product
   signal. Kept separate from grammatical stopwords because these are
   exactly the phrases Pass 1 already searches on — seeding Pass 2
   with them would just re-run Pass 1. */
export const MARKETING_WORDS = new Set([
  'shop', 'buy', 'order', 'sale', 'discount', 'off', 'today', 'limited',
  'free', 'shipping', 'deal', 'deals', 'best', 'new', 'official', 'store',
  'now', 'save', 'price', 'cheap', 'quality', 'premium', 'original',
  'exclusive', 'sold', 'stock', 'guarantee', 'guaranteed', 'money', 'back',
  'love', 'amazing', 'perfect', 'ultimate', 'must', 'have', 'need',
  'game', 'changer', 'viral', 'trending', 'tiktok', 'instagram', 'facebook',
  'usa', 'shipping', 'delivery', 'returns', 'warranty', 'bundle', 'pack',
  'collection', 'shopify', 'myshopify', 'com', 'www', 'http', 'https',
]);

export const TITLE_STOPWORDS = new Set([
  'the', 'a', 'an', 'and', 'or', 'for', 'of', 'with', 'to', 'in', 'on', 'at',
  'by', 'from', 'your', 'our', 'my', 'you', 'it', 'is', 'are', 'that', 'this',
]);

/* Split a product-page title into its descriptive segment.
   "Uproot Cleaner Pro | Pet Hair Remover — Free Shipping"
     → ["uproot cleaner pro", "pet hair remover"]  (brand stripped later) */
function titleSegments(raw: string): string[] {
  return raw
    .toLowerCase()
    .split(/[|•·—–\-:;,()\[\]/]+/)
    .map(s => s.replace(/[^a-z0-9\s]/g, ' ').replace(/\s+/g, ' ').trim())
    .filter(s => s.length >= 5);
}

/* Brand tokens must be removed or Pass 2 just re-finds the same store.
   Sourced from page_name and the domain label, both split on
   camelCase and on concatenation-friendly boundaries. */
function brandTokens(pageName: string, domain: string): Set<string> {
  const out = new Set<string>();
  for (const w of pageName.toLowerCase().match(/[a-z]{3,}/g) ?? []) out.add(w);
  const label = domain.replace(/^(www|shop|order|go|get|m|plus|try)\./, '').split('.')[0];
  for (const w of label.match(/[a-z]{3,}/g) ?? []) out.add(w);
  if (label.length >= 4) out.add(label);
  return out;
}

/* Strip brand, marketing filler and stopwords from a product-page title,
   leaving only the words that describe the item itself. Used both as a
   clustering signal (Level 2) and as Pass 2 seed material.
   Note: hoisted — called from filterAndBuildStoreGroups above. */
function normalizeProductTitle(raw: string, pageName: string, domain: string): string {
  if (!raw) return '';
  const brand = brandTokens(pageName, domain);
  const words: string[] = [];
  for (const segment of titleSegments(raw)) {
    for (const w of segment.split(' ')) {
      if (w.length < 3) continue;
      if (TITLE_STOPWORDS.has(w) || MARKETING_WORDS.has(w) || brand.has(w)) continue;
      if (/^\d+$/.test(w)) continue;
      words.push(w);
    }
  }
  return [...new Set(words)].join(' ');
}

/* ─── Brand exclusion 5: the product IS the store ────────────────
   A dropshipper sells someone else's product under a generic name; a
   brand sells its OWN product, and it names the store after it. So when
   the leading token of the product title also spells the domain — JIYU
   on jiyuskin.com, Ganic on tryganic.com, INIA on iniabeauty.com — the
   listing is the manufacturer's, not a reseller's, and nothing about it
   is reproducible.

   This is the filter that catches what domain age misses. Domain age
   needs RDAP to answer; this needs only the two strings we already have,
   so it works on exactly the brands that hid behind an RDAP timeout.

   TWO GUARDS, because it is a hard exclusion and a false positive costs
   a real product:

   1. AFFIX SHAPE. Bare substring containment would kill "Hair Remover"
      on hairremover.com — a perfectly ordinary dropshipping domain named
      after the category. A brand domain is `<brand>` plus a corporate
      affix (jiyu+SKIN, try+GANIC, inia+BEAUTY, skinpop+OFFICIAL); a
      category domain leaves a content word behind (hair+REMOVER). Only
      the affix shape counts.
   2. UNIQUENESS. If two or more independent domains in this scan use the
      token in their titles, it is a category word by demonstration, not
      one store's name — and multi-seller convergence is the entire
      thesis of the pipeline, so it must never be filtered away.
   ─────────────────────────────────────────────────────────────── */

/* What is left over when a brand name is removed from its own domain.
   Deliberately not a "common word" list — these are the corporate
   suffixes and prefixes a brand bolts onto its name, and nothing else. */
const BRAND_AFFIXES = new Set([
  'shop', 'store', 'official', 'brand', 'company', 'co', 'inc', 'ltd', 'llc',
  'hq', 'group', 'house', 'studio', 'studios', 'lab', 'labs', 'club',
  'try', 'get', 'buy', 'go', 'my', 'the', 'we', 'us', 'usa', 'uk', 'eu',
  'online', 'direct', 'global', 'world', 'life', 'live', 'love', 'luxe',
  'beauty', 'skin', 'care', 'cosmetics', 'health', 'home', 'style',
  'products', 'product', 'goods', 'gear', 'supply', 'supplies', 'collective',
]);

function domainLabel(domain: string): string {
  return domain
    .toLowerCase()
    .replace(/^(www|shop|order|go|get|m|plus|try)\./, '')
    .split('.')[0]
    .replace(/[^a-z]/g, '');
}

/** True when `container` is `token` plus at most one corporate affix. */
function isBrandShaped(container: string, token: string): boolean {
  if (container.length < 4 || !container.includes(token)) return false;
  const leftover = container.split(token).join('');
  return leftover.length === 0 || BRAND_AFFIXES.has(leftover);
}

/* Brands lead with their name ("INIA GLOW 4D…", "Dr.Pen M8S…"), so only
   the first two words are candidates — a token from the middle of a
   title is describing the product, not naming the seller.
   The concatenation is included because punctuation splits a name that
   the domain writes solid: "Dr.Pen" → drpen ⊂ drpen.com. */
function leadingTitleTokens(rawTitle: string): string[] {
  const words = (rawTitle.toLowerCase().match(/[a-z]+/g) ?? []).slice(0, 2);
  const out = words.filter(w =>
    w.length >= 4 &&
    !TITLE_STOPWORDS.has(w) &&
    !MARKETING_WORDS.has(w) &&
    !GENERIC_MODIFIERS.has(w),
  );
  if (words.length === 2) {
    const joined = words.join('');
    if (joined.length >= 4) out.push(joined);
  }
  return [...new Set(out)];
}

function isSelfBrandedStore(g: StoreGroup, domainsByToken: Map<string, Set<string>>): boolean {
  const label = domainLabel(g.domain);
  const page = g.pageName.toLowerCase().replace(/[^a-z]/g, '');
  if (!label && !page) return false;

  for (const token of leadingTitleTokens(g.titleRaw)) {
    /* Guard 2: used by more than one store → category word, not a name. */
    if ((domainsByToken.get(token)?.size ?? 0) > 1) continue;
    if (isBrandShaped(label, token) || isBrandShaped(page, token)) return true;
  }
  return false;
}

/** token → the distinct registrable domains whose titles contain it. */
function titleTokenDomains(groups: StoreGroup[]): Map<string, Set<string>> {
  const out = new Map<string, Set<string>>();
  for (const g of groups) {
    const domain = registrableDomain(g.domain) || g.domain || g.pageId;
    if (!domain) continue;
    for (const w of new Set(g.titleRaw.toLowerCase().match(/[a-z]{4,}/g) ?? [])) {
      if (!out.has(w)) out.set(w, new Set());
      out.get(w)!.add(domain);
    }
  }
  return out;
}

/* Seed terms for Pass 2.
   Ranked by DISTINCT DOMAIN count, not raw frequency: a phrase used by
   three different stores is a multi-seller product by definition, which
   is precisely what the clustering step is trying to find. Raw frequency
   would just rank whichever single advertiser bought the most ads. */
export function extractProductTerms(ads: Record<string, unknown>[]): string[] {
  const domainsByPhrase = new Map<string, Set<string>>();

  for (const ad of ads) {
    const snapshot = (ad.snapshot ?? {}) as Record<string, unknown>;
    const title = String(snapshot.link_title ?? snapshot.title ?? '');
    if (!title) continue;

    const linkUrl = String(snapshot.link_url ?? snapshot.caption ?? '');
    const domain = extractDomain(linkUrl) || String(ad.page_id ?? '');
    if (!domain) continue;

    const brand = brandTokens(String(ad.page_name ?? ''), extractDomain(linkUrl));

    for (const segment of titleSegments(title)) {
      const words = segment
        .split(' ')
        .filter(w =>
          w.length >= 3 &&
          !TITLE_STOPWORDS.has(w) &&
          !MARKETING_WORDS.has(w) &&
          !brand.has(w) &&
          !/^\d+$/.test(w),
        );

      // 2- and 3-word windows: "pet hair remover", "hair remover"
      for (let n = 2; n <= 3; n++) {
        for (let i = 0; i + n <= words.length; i++) {
          const phrase = words.slice(i, i + n).join(' ');
          if (phrase.length < 8) continue;
          if (!domainsByPhrase.has(phrase)) domainsByPhrase.set(phrase, new Set());
          domainsByPhrase.get(phrase)!.add(domain);
        }
      }
    }
  }

  const ranked = [...domainsByPhrase.entries()]
    .map(([phrase, domains]) => ({ phrase, domains: domains.size }))
    .sort((a, b) =>
      b.domains - a.domains ||
      b.phrase.split(' ').length - a.phrase.split(' ').length,
    );

  // Collapse near-duplicate seeds. Substring containment is not enough:
  // "pet hair remover" and "hair remover tool" subsume neither way yet
  // return the same ads. Two shared content words means same search, so
  // keep only the higher-ranked one — each dropped seed is a whole URL's
  // worth of paid scraping saved.
  const picked: string[] = [];
  for (const { phrase } of ranked) {
    const tokens = new Set(phrase.split(' '));
    const dupe = picked.some(p => {
      let shared = 0;
      for (const t of p.split(' ')) if (tokens.has(t)) shared++;
      return shared >= 2;
    });
    if (dupe) continue;
    picked.push(phrase);
    if (picked.length >= 6) break;
  }
  return picked;
}

/* Fallback: body-copy bigrams, used only when no usable product titles
   exist in the Pass 1 dataset. */
export function extractProductNouns(ads: Record<string, unknown>[]): string[] {
  const nounCounts = new Map<string, number>();
  const stopWords = new Set([
    'the', 'a', 'an', 'and', 'or', 'but', 'in', 'on', 'at', 'to', 'for', 'of', 'with',
    'is', 'are', 'was', 'were', 'be', 'been', 'being', 'have', 'has', 'had', 'do', 'does',
    'did', 'will', 'would', 'could', 'should', 'may', 'might', 'can', 'shall', 'must',
    'this', 'that', 'these', 'those', 'it', 'its', 'my', 'your', 'our', 'their', 'his', 'her',
    'i', 'you', 'we', 'they', 'he', 'she', 'me', 'us', 'them', 'who', 'what', 'which',
    'not', 'no', 'nor', 'so', 'if', 'then', 'than', 'too', 'very', 'just', 'now', 'here',
    'there', 'when', 'where', 'how', 'all', 'each', 'every', 'both', 'few', 'more', 'most',
    'other', 'some', 'such', 'only', 'own', 'same', 'also', 'get', 'got', 'from', 'by',
    'up', 'out', 'off', 'about', 'over', 'after', 'before', 'between', 'under', 'again',
    'free', 'shipping', 'shop', 'buy', 'order', 'sale', 'discount', 'off', 'today', 'limited',
    'link', 'bio', 'click', 'check', 'www', 'com', 'http', 'https',
  ]);

  for (const ad of ads) {
    const snapshot = (ad.snapshot ?? {}) as Record<string, unknown>;
    const bodyObj = snapshot.body as Record<string, string> | string | undefined;
    const text = typeof bodyObj === 'string' ? bodyObj : (bodyObj?.text ?? '');
    const title = String(snapshot.link_title ?? snapshot.title ?? '');
    const combined = `${title} ${text}`.toLowerCase();
    const words = combined.match(/[a-z]{3,}/g) ?? [];
    for (let i = 0; i < words.length - 1; i++) {
      if (stopWords.has(words[i]) || stopWords.has(words[i + 1])) continue;
      const bigram = `${words[i]} ${words[i + 1]}`;
      nounCounts.set(bigram, (nounCounts.get(bigram) ?? 0) + 1);
    }
  }

  return [...nounCounts.entries()]
    .filter(([, count]) => count >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 6)
    .map(([term]) => term);
}

/* ═══════════════════════════════════════════════════════════════
   PUBLIC ENTRY POINT
   ═══════════════════════════════════════════════════════════════ */

export interface AnalyzeResult {
  products: MetaProduct[];
  rejected: { domain: number; offerType: Record<string, number> };
  totalAds: number;
  distinctAdvertisers: number;
}

/* Pure computation: filter → hash → cluster → score. No database access,
   no NextResponse — callers own persistence and HTTP shaping. */
export async function analyzeAds(
  allAds: Record<string, unknown>[],
  market: string,
  prevDomainsByKey?: Map<string, number>,
): Promise<AnalyzeResult> {
  // Filter + Level 1 grouping (includes brand exclusions 2 and 4)
  const { groups, rejected } = filterAndBuildStoreGroups(allAds);

  /* Brand exclusion 1 before hashing: RDAP is cheaper than downloading
     and hashing an image, so paying for it first means we never hash a
     listing we are about to discard. Budgeted, because it is the only
     network call in this path that scales with domain count. */
  const aged = await filterByDomainAge(groups, rejected, Date.now() + DOMAIN_AGE_BUDGET_MS);

  // Hash images (concurrency 10, cap 100)
  await hashStoreGroups(aged);

  // Level 2: cluster by creative similarity, then drop catalogue pages
  const clusters = dropCataloguePages(clusterStoreGroups(aged), rejected);

  const products = buildProducts(clusters, market, prevDomainsByKey);

  return {
    products,
    rejected,
    totalAds: allAds.length,
    distinctAdvertisers: new Set(allAds.map(a => String(a.page_id || a.page_name))).size,
  };
}
