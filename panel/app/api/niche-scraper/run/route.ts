import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSetting } from '@/lib/db';
import {
  dHash, hammingDistance, getCachedHash, setCachedHash, promisePool,
  SAME_CREATIVE_DISTANCE,
} from '@/lib/image-hash';
import {
  contentTokens, sharedTokenCountSet, sharesDistinctiveTokenSet, tokenOverlapSet,
} from '@/lib/product-text';
import {
  buildSupplierQuery, matchProducts, applySupplierGate,
  type SupplierMatch, type MatchTarget,
} from '@/lib/supplier-match';

export const maxDuration = 55;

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
const MAX_ADS_PASS1 = 1000;
const MAX_ADS_PASS2 = 1000;

/* Must be >= the scrape caps above, or we pay to collect ads that are
   never read back — the reason this was previously buying 2000 ads per
   pass and analysing the first 500. Keep these numbers in step. */
const DATASET_READ_LIMIT = Math.max(MAX_ADS_PASS1, MAX_ADS_PASS2);

/* Wall-clock budget for the supplier pass, leaving ~10s of the 55s cap
   for the dataset read, JSON round-trip and persistence. At CJ's ~1.1s
   spacing that covers roughly 30 uncached lookups; anything past the
   deadline is returned unenriched and can be picked up on a re-call,
   since candidates are cached per query. */
const SUPPLIER_BUDGET_MS = 45_000;

/* Signal severity, for one-way downgrades — the supplier gate may lower
   a product's signal but must never raise it. */
const SIGNAL_RANK: Record<'test' | 'investigate' | 'watch' | 'skip', number> = {
  test: 3, investigate: 2, watch: 1, skip: 0,
};

const MARKETPLACE_CODES: Record<string, string> = {
  US: 'US', GB: 'GB', DE: 'DE', FR: 'FR', AU: 'AU', CA: 'CA',
  NL: 'NL', IT: 'IT', ES: 'ES', BR: 'BR', IN: 'IN', JP: 'JP',
};

const META_AD_SEARCH_TERMS: Record<string, string[]> = {
  all: [
    'shop now free shipping', 'finally solved', 'game changer you need',
    '50% off today only', 'you need this', 'never clean again',
    'in 30 seconds', 'myshopify.com',
  ],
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

function buildAdLibraryUrl(term: string, country: string): string {
  return `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=${country}&media_type=all&q=${encodeURIComponent(term)}&search_type=keyword_unordered`;
}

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

function normalizeProductUrl(raw: string): string {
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

interface MetaProduct {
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
}

interface RejectionStats {
  domain: number;
  offerType: Record<string, number>;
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

  let signal: MetaProduct['signal'];
  if (score >= 50 && daysRunning >= 14 && distinctDomains >= 2) signal = 'test';
  else if (score >= 30 && daysRunning >= 7) signal = 'investigate';
  else if (score >= 15) signal = 'watch';
  else signal = 'skip';

  const why = reasons.slice(0, 4).join(' · ') || 'Early signal';
  return { score, signal, why };
}

/* ═══════════════════════════════════════════════════════════════
   PIPELINE: Filter → Group → Hash → Cluster → Score
   ═══════════════════════════════════════════════════════════════ */

function filterAndBuildStoreGroups(
  ads: Record<string, unknown>[],
): { groups: StoreGroup[]; rejected: RejectionStats } {
  const rejected: RejectionStats = { domain: 0, offerType: {} };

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

  return { groups, rejected };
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

    const { score, signal, why } = scoreAndClassify(
      adVariants, daysRunning, adCount, pageLikes, hasVideo,
      distinctDomains, euReach, collationDelta,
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
const MARKETING_WORDS = new Set([
  'shop', 'buy', 'order', 'sale', 'discount', 'off', 'today', 'limited',
  'free', 'shipping', 'deal', 'deals', 'best', 'new', 'official', 'store',
  'now', 'save', 'price', 'cheap', 'quality', 'premium', 'original',
  'exclusive', 'sold', 'stock', 'guarantee', 'guaranteed', 'money', 'back',
  'love', 'amazing', 'perfect', 'ultimate', 'must', 'have', 'need',
  'game', 'changer', 'viral', 'trending', 'tiktok', 'instagram', 'facebook',
  'usa', 'shipping', 'delivery', 'returns', 'warranty', 'bundle', 'pack',
  'collection', 'shopify', 'myshopify', 'com', 'www', 'http', 'https',
]);

const TITLE_STOPWORDS = new Set([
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

/* Seed terms for Pass 2.
   Ranked by DISTINCT DOMAIN count, not raw frequency: a phrase used by
   three different stores is a multi-seller product by definition, which
   is precisely what the clustering step is trying to find. Raw frequency
   would just rank whichever single advertiser bought the most ads. */
function extractProductTerms(ads: Record<string, unknown>[]): string[] {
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
function extractProductNouns(ads: Record<string, unknown>[]): string[] {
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
   ASYNC ENDPOINTS (all under 55s, Vercel Hobby safe)
   ═══════════════════════════════════════════════════════════════ */

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json() as { niche: string; market: string; twoPass?: boolean };
  const { niche, market, twoPass = false } = body;

  const apifyToken = await getSetting('apify_api_token');
  if (!apifyToken) {
    return NextResponse.json({ error: 'Apify API token not configured. Go to Settings to add it.' }, { status: 400 });
  }

  const countryCode = MARKETPLACE_CODES[market] ?? 'US';
  const nicheKey = niche === 'all' ? 'all' : niche.toLowerCase();

  try {
    const terms = (META_AD_SEARCH_TERMS[nicheKey] ?? META_AD_SEARCH_TERMS.all).slice(0, 6);
    const urls = terms.map(t => ({ url: buildAdLibraryUrl(t, countryCode) }));
    const encodedId = 'curious_coder~facebook-ads-library-scraper';

    const startRes = await fetch(
      `https://api.apify.com/v2/acts/${encodedId}/runs?token=${encodeURIComponent(apifyToken)}&maxItems=${MAX_ADS_PASS1}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          urls,
          count: MAX_ADS_PASS1,
          limitPerSource: Math.ceil(MAX_ADS_PASS1 / Math.max(urls.length, 1)),
        }),
      },
    );
    if (!startRes.ok) {
      const text = await startRes.text().catch(() => '');
      throw new Error(`Apify start failed ${startRes.status}: ${text.slice(0, 300)}`);
    }
    const startData = await startRes.json() as { data: { id: string; defaultDatasetId: string } };

    return NextResponse.json({
      runId: startData.data.id,
      datasetId: startData.data.defaultDatasetId,
      market: countryCode,
      niche: nicheKey,
      twoPass,
      phase: 'pass1',
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const action = searchParams.get('action');
  const runId = searchParams.get('runId');
  const datasetId = searchParams.get('datasetId');
  const market = searchParams.get('market') ?? 'US';
  const nicheKey = searchParams.get('niche') ?? 'all';
  const twoPass = searchParams.get('twoPass') === 'true';
  const pass1DatasetId = searchParams.get('pass1DatasetId');

  const apifyToken = await getSetting('apify_api_token');
  if (!apifyToken) {
    return NextResponse.json({ error: 'Apify API token not configured.' }, { status: 400 });
  }

  /* ── status: check Apify run (~1s) ── */
  if (action === 'status') {
    if (!runId) return NextResponse.json({ error: 'Missing runId' }, { status: 400 });
    try {
      const res = await fetch(
        `https://api.apify.com/v2/actor-runs/${runId}?token=${encodeURIComponent(apifyToken)}`,
      );
      if (!res.ok) return NextResponse.json({ status: 'UNKNOWN' });
      const data = await res.json() as { data: { status: string; defaultDatasetId: string } };
      return NextResponse.json({ status: data.data.status, datasetId: data.data.defaultDatasetId });
    } catch {
      return NextResponse.json({ status: 'UNKNOWN' });
    }
  }

  /* ── pass2: start two-pass search from pass1 results ── */
  if (action === 'pass2') {
    if (!pass1DatasetId) return NextResponse.json({ error: 'Missing pass1DatasetId' }, { status: 400 });
    try {
      const dataRes = await fetch(
        `https://api.apify.com/v2/datasets/${pass1DatasetId}/items?token=${encodeURIComponent(apifyToken)}&limit=${DATASET_READ_LIMIT}&clean=true`,
      );
      if (!dataRes.ok) throw new Error(`Dataset fetch failed ${dataRes.status}`);
      const pass1Ads = await dataRes.json() as Record<string, unknown>[];
      // Prefer real product-page titles; fall back to body bigrams only
      // when Pass 1 returned nothing with a usable link_title.
      let productNouns = extractProductTerms(pass1Ads);
      let seedSource: 'product_titles' | 'body_bigrams' = 'product_titles';
      if (productNouns.length === 0) {
        productNouns = extractProductNouns(pass1Ads);
        seedSource = 'body_bigrams';
      }
      if (productNouns.length === 0) {
        return NextResponse.json({ skip: true, reason: 'No product nouns found' });
      }
      const countryCode = MARKETPLACE_CODES[market] ?? 'US';
      const pass2Urls = productNouns.map(t => ({ url: buildAdLibraryUrl(t, countryCode) }));
      const encodedId = 'curious_coder~facebook-ads-library-scraper';
      const startRes = await fetch(
        `https://api.apify.com/v2/acts/${encodedId}/runs?token=${encodeURIComponent(apifyToken)}&maxItems=${MAX_ADS_PASS2}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            urls: pass2Urls,
            count: MAX_ADS_PASS2,
            limitPerSource: Math.ceil(MAX_ADS_PASS2 / Math.max(pass2Urls.length, 1)),
          }),
        },
      );
      if (!startRes.ok) throw new Error(`Apify pass2 start failed ${startRes.status}`);
      const startData = await startRes.json() as { data: { id: string; defaultDatasetId: string } };
      return NextResponse.json({
        runId: startData.data.id,
        datasetId: startData.data.defaultDatasetId,
        productNouns,
        seedSource,
      });
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 500 });
    }
  }

  /* ── results: fetch dataset → filter → hash → cluster → score (~20-40s) ── */
  if (action === 'results') {
    if (!datasetId) return NextResponse.json({ error: 'Missing datasetId' }, { status: 400 });
    try {
      // Fetch dataset(s)
      const dataRes = await fetch(
        `https://api.apify.com/v2/datasets/${datasetId}/items?token=${encodeURIComponent(apifyToken)}&limit=${DATASET_READ_LIMIT}&clean=true`,
      );
      if (!dataRes.ok) throw new Error(`Dataset fetch failed ${dataRes.status}`);
      let allAds = await dataRes.json() as Record<string, unknown>[];

      if (twoPass && pass1DatasetId && pass1DatasetId !== datasetId) {
        try {
          const pass1Res = await fetch(
            `https://api.apify.com/v2/datasets/${pass1DatasetId}/items?token=${encodeURIComponent(apifyToken)}&limit=${DATASET_READ_LIMIT}&clean=true`,
          );
          if (pass1Res.ok) {
            const pass1Ads = await pass1Res.json() as Record<string, unknown>[];
            allAds = [...pass1Ads, ...allAds];
          }
        } catch { /* Non-fatal */ }
      }

      // Filter + Level 1 grouping
      const { groups, rejected } = filterAndBuildStoreGroups(allAds);

      // Hash images (concurrency 10, cap 150)
      await hashStoreGroups(groups);

      // Level 2: cluster by creative similarity
      const clusters = clusterStoreGroups(groups);

      // Load previous session for domain-count diff
      let prevDomainsByKey: Map<string, number> | undefined;
      try {
        const result = await execute(
          'SELECT data_json FROM niche_scrape_sessions WHERE niche = ? ORDER BY id DESC LIMIT 1',
          [nicheKey],
        );
        const row = (result.rows as unknown as Record<string, unknown>[])?.[0];
        if (row?.data_json) {
          const prev = JSON.parse(String(row.data_json)) as {
            products?: { storeLink?: string; name?: string; distinctDomains?: number }[];
          };
          if (prev.products?.length) {
            prevDomainsByKey = new Map();
            for (const p of prev.products) {
              const key = normalizeProductUrl(p.storeLink ?? '') || (p.name ?? '').toLowerCase();
              if (key && p.distinctDomains !== undefined) prevDomainsByKey.set(key, p.distinctDomains);
            }
          }
        }
      } catch { /* Non-fatal */ }

      const products = buildProducts(clusters, market, prevDomainsByKey);

      // Persist session
      try {
        await execute(`
          INSERT INTO niche_scrape_sessions (niche, sources, video_count, cluster_count, data_json)
          VALUES (?, ?, ?, ?, ?)
        `, [
          nicheKey,
          JSON.stringify(['meta_ads']),
          allAds.length,
          products.length,
          JSON.stringify({ products, totalAds: allAds.length }),
        ]);
        await execute(`
          DELETE FROM niche_scrape_sessions
          WHERE id NOT IN (SELECT id FROM niche_scrape_sessions ORDER BY id DESC LIMIT 20)
        `);
      } catch { /* Non-fatal */ }

      return NextResponse.json({
        products,
        stats: {
          totalAdsScraped: allAds.length,
          distinctAdvertisers: new Set(allAds.map(a => String(a.page_id || a.page_name))).size,
          productsFound: products.length,
          multiSellerProducts: products.filter(p => p.distinctDomains >= 2).length,
          testNow: products.filter(p => p.signal === 'test').length,
          investigate: products.filter(p => p.signal === 'investigate').length,
          watch: products.filter(p => p.signal === 'watch').length,
          rejected,
        },
        market,
        niche: nicheKey,
      });
    } catch (e) {
      return NextResponse.json({
        error: (e as Error).message,
        products: [],
        stats: { totalAdsScraped: 0, distinctAdvertisers: 0, productsFound: 0, testNow: 0, investigate: 0, watch: 0, rejected: { domain: 0, offerType: {} } },
      }, { status: 500 });
    }
  }

  /* ── supplier: CJ match gate over the latest session's products ──
     A separate call rather than part of `results` because CJ throttles
     to ~1 req/sec: twenty products is ~22s of pure waiting, which on top
     of the hashing and O(n²) clustering `results` already does would run
     past Vercel's 55s cap. Same split reasoning as pass2/results.
     ─────────────────────────────────────────────────────────────── */
  if (action === 'supplier') {
    const strict = searchParams.get('strict') === '1';
    const deadline = Date.now() + SUPPLIER_BUDGET_MS;

    try {
      const result = await execute(
        'SELECT id, data_json FROM niche_scrape_sessions WHERE niche = ? ORDER BY id DESC LIMIT 1',
        [nicheKey],
      );
      const row = (result.rows as unknown as Record<string, unknown>[])?.[0];
      if (!row?.data_json) {
        return NextResponse.json({ error: 'No scan results to enrich — run a scan first' }, { status: 404 });
      }

      const session = JSON.parse(String(row.data_json)) as { products: MetaProduct[]; totalAds?: number };
      const products = session.products ?? [];
      if (products.length === 0) {
        return NextResponse.json({ products: [], enriched: 0, skippedForTime: 0, matched: 0, error: null });
      }

      /* Older sessions predate productQuery, so derive a fallback from
         the display name rather than failing the whole pass. */
      const targets: MatchTarget[] = products.map(p => ({
        id: p.id,
        query: p.productQuery || buildSupplierQuery('', p.name),
        imageHash: p.imageHash ?? null,
      }));

      const { matches, enriched, skippedForTime, error } = await matchProducts(targets, deadline);
      if (error) return NextResponse.json({ error, products, enriched: 0, matched: 0 }, { status: 400 });

      for (const p of products) {
        const match = matches.get(p.id);
        // Untouched products (deadline hit) keep supplier === null so the
        // UI can show "pending" rather than a false negative.
        if (!match) continue;

        p.supplier = match;
        const { scoreDelta, reasons, downgradeTo } = applySupplierGate(match, strict);
        p.score = Math.max(0, Math.min(100, p.score + scoreDelta));
        p.why = [p.why, ...reasons].filter(Boolean).join(' · ');
        if (downgradeTo && SIGNAL_RANK[p.signal] > SIGNAL_RANK[downgradeTo]) {
          p.signal = downgradeTo;
        }
      }

      products.sort((a, b) => b.score - a.score);

      try {
        await execute(
          'UPDATE niche_scrape_sessions SET data_json = ? WHERE id = ?',
          [JSON.stringify({ ...session, products }), Number(row.id)],
        );
      } catch { /* Non-fatal — the response still carries the enrichment */ }

      return NextResponse.json({
        products,
        enriched,
        skippedForTime,
        matched: products.filter(p => p.supplier?.matched).length,
        imageConfirmed: products.filter(p => p.supplier?.method === 'image').length,
        strict,
        error: null,
      });
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message, products: [] }, { status: 500 });
    }
  }

  return NextResponse.json({ error: 'Invalid action. Use: status, pass2, results' }, { status: 400 });
}
