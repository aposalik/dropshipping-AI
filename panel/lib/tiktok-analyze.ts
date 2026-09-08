/* TikTok discovery pipeline.

   An INDEPENDENT sibling of lib/niche-analyze.ts, not a stage of it.
   Nothing here reads Facebook output: TikTok Pass 1 runs its own hooks,
   mines its own product terms and scores on its own table, and the two
   pipelines only meet in `crossrefPlatforms()` at the very end — and
   even there they stay two separate lists, one per platform. That
   separation is the whole point — a product that only ever surfaces on
   TikTok is exactly the one the Ad Library leg cannot find, so making
   TikTok depend on Facebook seeds would rediscover the same catalogue
   twice and call it validation.

   WHAT REPLACES WHAT. The Ad Library's dominant signal is
   `distinctDomains` (how many independent STORES sell it). TikTok posts
   rarely expose a destination URL at all, so the analogous evidence of
   "multiple independent sellers converging" is `distinctCreators`.
   Before clustering, every video now passes a product-first gate:
   deterministic caption evidence plus bounded Claude vision over the
   cover. Views are read only after a concrete physical product exists. */

import {
  MAX_TIKTOK_ITEMS, checkTikTokRun, clampTikTokItems, readTikTokDataset, startTikTokRun,
  type TikTokVideo,
} from '@/lib/ad-sources/tiktok';
import {
  contentTokens, sharedTokenCountSet, sharesDistinctiveTokenSet, tokenOverlapSet,
} from '@/lib/product-text';
import { MARKETING_WORDS, TITLE_STOPWORDS, type MetaProduct } from '@/lib/niche-analyze';
import { buildSupplierQuery } from '@/lib/supplier-match';
import {
  assessTextProductEvidence, combineProductEvidence, selectVisionCandidates,
  type CombinedProductEvidence, type ProductGateVideo,
} from '@/lib/tiktok-product-gate';
import { classifyTikTokProductVision } from '@/lib/tiktok-product-vision';
import { scoreTikTokOpportunity } from '@/lib/tiktok-opportunity-score';
import {
  buildTikTokProductQueries, TIKTOK_PRODUCT_QUERY_CATEGORIES,
  TIKTOK_PRODUCT_QUERY_PHRASES, TIKTOK_PRODUCT_QUERIES_PER_RUN,
} from '@/lib/tiktok-search-queries';

/* ═══════════════════════════════════════════════════════════════
   CONSTANTS
   ═══════════════════════════════════════════════════════════════ */

/* The user-chosen limit is ONE budget for the whole TikTok leg, not a
   per-pass allowance. Both passes previously took a full MAX_TIKTOK_ITEMS
   each, so "200" bought 400 items before the actor's own per-query
   profile crawl multiplied it again — the ~1 000 that showed up on the
   bill. splitTikTokBudget divides the single budget; both the start call
   and the read call derive their cap from it, so the two ends of a
   stateless HTTP round-trip cannot disagree.

   The split is 60/40 rather than even: Pass 1 is blind hook discovery
   and needs breadth, Pass 2 already knows the product terms and converts
   a smaller sample at a much higher hit rate. */
export const TIKTOK_DEFAULT_ITEMS = MAX_TIKTOK_ITEMS;

export function splitTikTokBudget(
  total = TIKTOK_DEFAULT_ITEMS, twoPass = true,
): { pass1: number; pass2: number } {
  const budget = clampTikTokItems(total);
  if (!twoPass) return { pass1: budget, pass2: 0 };
  const pass1 = Math.max(1, Math.round(budget * 0.6));
  return { pass1, pass2: Math.max(0, budget - pass1) };
}

/* ─── Pass-1 hook categories ─────────────────────────────────────
   Structured exactly like HOOK_CATEGORIES on the Ad Library side: five
   semantic buckets, ONE query per bucket per run, and which phrase
   represents a bucket rotates on the shared day index.

   This replaced a sliding window over a flat list of nine. The window
   was cheap to write and wrong in one specific way: which five phrases
   ran was an accident of the date, so some nights spent all five
   queries inside the same register (three flavours of "I found this")
   and bought heavily overlapping videos, while sourcing and review
   framing went unqueried for days at a time. One-per-category makes
   every run cover every register and makes the rotation decide only
   *which wording*, never *which angle*.

   Five, not nine, because the 200-item cap is split across queries:
   nine queries would buy 22 videos each, below the noise floor for
   clustering. Five buys 40 each.
   ─────────────────────────────────────────────────────────────── */
/* Compatibility names retained for callers and docs. The implementation
   moved to a pure module so the invariant "every query has product intent
   and carries the selected niche" is regression-tested. */
export const TIKTOK_HOOK_CATEGORIES = TIKTOK_PRODUCT_QUERY_CATEGORIES;
export const TIKTOK_QUERIES_PER_RUN = TIKTOK_PRODUCT_QUERIES_PER_RUN;
export const TIKTOK_HOOKS = TIKTOK_PRODUCT_QUERY_PHRASES;
export function tiktokHookQueries(rotation = 0, niche = 'all'): string[] {
  return buildTikTokProductQueries(rotation, niche);
}

/* Caption noise on top of the shared ad-side lists. These are the words
   every TikTok caption carries regardless of subject, so leaving them in
   would cluster half the dataset into one "fyp foryou viral" blob. */
const TIKTOK_STOPWORDS = new Set([
  'fyp', 'foryou', 'foryoupage', 'viral', 'tiktokmademebuyit', 'tiktok',
  'pov', 'link', 'bio', 'comment', 'follow', 'like', 'share', 'watch',
  'video', 'part', 'day', 'guys', 'omg', 'literally', 'obsessed',
  'honest', 'review', 'found', 'life', 'changed', 'exists', 'talk',
  'about', 'whole', 'where', 'nobody', 'believe', 'need', 'this', 'that',
  'ad', 'sponsored', 'gifted', 'creator', 'shop', 'amazon', 'aliexpress',
]);

/* Hashtag → niche, for the "spans 3+ niches" bonus. Deliberately a fixed
   map rather than "a hashtag seen in 3+ clusters": the latter rewards
   #fyp, which is on everything and means nothing. */
const NICHE_TAGS: Record<string, string[]> = {
  pet: ['pet', 'pets', 'dog', 'dogs', 'cat', 'cats', 'puppy', 'kitten', 'petsoftiktok'],
  baby: ['baby', 'babies', 'mom', 'momsoftiktok', 'newborn', 'toddler', 'parenting'],
  kitchen: ['kitchen', 'cooking', 'chef', 'recipe', 'foodie', 'kitchengadgets'],
  home: ['home', 'homedecor', 'cleaning', 'cleantok', 'organization', 'organize', 'diy'],
  beauty: ['beauty', 'skincare', 'makeup', 'hair', 'haircare', 'nails', 'selfcare'],
  fitness: ['fitness', 'gym', 'workout', 'health', 'wellness', 'gymtok'],
  car: ['car', 'cars', 'auto', 'carsoftiktok', 'cartok', 'truck'],
  tech: ['tech', 'gadget', 'gadgets', 'techtok', 'phone', 'iphone', 'gaming'],
  outdoor: ['camping', 'outdoors', 'fishing', 'hiking', 'garden', 'gardening'],
  office: ['office', 'desk', 'desksetup', 'study', 'studytok', 'work'],
};

const TAG_TO_NICHE = new Map<string, string>();
for (const [niche, tags] of Object.entries(NICHE_TAGS)) {
  for (const t of tags) TAG_TO_NICHE.set(t, niche);
}

/* Level-2 merge threshold. Same value as the ad-side title clusterer, so
   "same product" means the same thing on both platforms — the merge step
   compares across pipelines and would be incoherent otherwise. */
const TT_TITLE_MATCH = 0.5;

/* ═══════════════════════════════════════════════════════════════
   TYPES
   ═══════════════════════════════════════════════════════════════ */

export interface TikTokProduct {
  id: string;
  name: string;
  image: string;
  score: number;
  why: string;
  /* Mandatory product-first evidence. Popularity is not evaluated until
     this confidence reaches 70. */
  productConfidence: number;
  productCategory: string;
  productFunction: string;
  problemSolved: string;
  productEvidence: string[];
  signal: 'test' | 'investigate' | 'watch' | 'skip';
  /* Independent creators posting the same product — the TikTok analogue
     of `distinctDomains`. */
  distinctCreators: number;
  creators: string[];
  videoCount: number;
  totalPlays: number;
  maxPlays: number;
  medianPlays: number;
  medianEngagementRate: number;
  medianFollowers: number;
  /* Two clocks, and they answer different questions.

     `daysSinceFirst` (OLDEST video in the cluster) is when the trend
     STARTED — the entry-timing signal, and the one freshness scores on.
     `daysSinceNewest` (newest video) is only whether it is still alive.

     Scoring the +25 on the newest video was wrong in the expensive
     direction: a product that has been circulating for eight months
     scores as "trending" the moment anyone posts about it today, which
     is precisely the saturated product the pipeline exists to avoid.
     Reading first-seen instead means the bonus goes to trends the
     pipeline can still get in front of. */
  daysSinceFirst: number | null;
  daysSinceNewest: number | null;
  niches: string[];
  hashtags: string[];
  topVideoUrl: string;
  caption: string;
  productQuery: string;
}

export interface TikTokRejectionStats {
  noProductTerm: number;
  lowScore: number;
  singleCreatorSpam: number;
  notPhysicalProduct: number;
  multipleProducts: number;
  lowProductConfidence: number;
  visionUnavailable: number;
}

export interface QualifiedTikTokVideo extends TikTokVideo {
  productEvidence: CombinedProductEvidence;
}

export interface TikTokQualificationResult {
  videos: QualifiedTikTokVideo[];
  rejected: Pick<TikTokRejectionStats,
    'notPhysicalProduct' | 'multipleProducts' | 'lowProductConfidence' | 'visionUnavailable'>;
}

/* ═══════════════════════════════════════════════════════════════
   RUN CONTROL (thin re-exports so callers touch one module)
   ═══════════════════════════════════════════════════════════════ */

export async function startTikTokPass(terms: string[], maxItems = TIKTOK_DEFAULT_ITEMS) {
  /* Two fences, in order: never more than TIKTOK_QUERIES_PER_RUN angles,
     then planTikTokRun (inside startTikTokRun) trims further if the
     budget cannot afford a usable page for that many queries. */
  return startTikTokRun(terms.slice(0, TIKTOK_QUERIES_PER_RUN), maxItems);
}
export { checkTikTokRun, readTikTokDataset };

function videoKey(video: Pick<TikTokVideo, 'id' | 'webUrl'>): string {
  return video.id || video.webUrl;
}

/** Hard product gate. Candidate selection is driven by caption/product
 * evidence, never play count. Strong textual demonstrations can qualify
 * when vision is unavailable; ambiguous captions require visual proof. */
export async function qualifyTikTokVideos(
  videos: TikTokVideo[], maxVisionCandidates = 24,
): Promise<TikTokQualificationResult> {
  const rejected: TikTokQualificationResult['rejected'] = {
    notPhysicalProduct: 0,
    multipleProducts: 0,
    lowProductConfidence: 0,
    visionUnavailable: 0,
  };

  const candidates = selectVisionCandidates(videos as (TikTokVideo & ProductGateVideo)[], maxVisionCandidates);
  const vision = await classifyTikTokProductVision(candidates, maxVisionCandidates);
  const visionByVideo = new Map<string, (typeof vision)[number]>();
  candidates.forEach((video, index) => visionByVideo.set(videoKey(video), vision[index] ?? null));

  const qualified: QualifiedTikTokVideo[] = [];
  for (const video of videos) {
    const textEvidence = assessTextProductEvidence(video);
    const hasVisionSlot = visionByVideo.has(videoKey(video));
    const visionEvidence = visionByVideo.get(videoKey(video)) ?? null;
    const evidence = combineProductEvidence(textEvidence, visionEvidence);

    if (!evidence.qualified) {
      if (/multiple products/i.test(textEvidence.rejectionReason ?? '')) rejected.multipleProducts++;
      else if (visionEvidence && (!visionEvidence.isPhysicalProduct || !visionEvidence.isSingleProduct)) rejected.notPhysicalProduct++;
      else if (hasVisionSlot && !visionEvidence && textEvidence.textConfidence < 70) rejected.visionUnavailable++;
      else rejected.lowProductConfidence++;
      continue;
    }
    qualified.push({ ...video, productEvidence: evidence });
  }

  return { videos: qualified, rejected };
}

/* ═══════════════════════════════════════════════════════════════
   PASS 1 → PASS 2 SEED MINING
   ═══════════════════════════════════════════════════════════════ */

function captionWords(text: string): string[] {
  return text
    .toLowerCase()
    /* Hashtags carry the product name as often as the caption does
       ("#petHairRemover"), so split them into words rather than dropping
       them — but camelCase first or the whole tag becomes one token. */
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w =>
      w.length >= 3 &&
      !TITLE_STOPWORDS.has(w) &&
      !MARKETING_WORDS.has(w) &&
      !TIKTOK_STOPWORDS.has(w) &&
      !/^\d+$/.test(w),
    );
}

/** Product phrases mined from Pass-1 captions, ranked by DISTINCT
 *  CREATORS rather than frequency — one creator posting the same phrase
 *  forty times is a spammer, three creators posting it once each is a
 *  trend. Mirrors `extractProductTerms`'s distinct-domain ranking. */
export function extractTikTokProductTerms(videos: TikTokVideo[], limit = 5): string[] {
  const creatorsByPhrase = new Map<string, Set<string>>();

  for (const v of videos) {
    const creator = v.authorName || v.id;
    if (!creator) continue;
    /* Pass 2 must not be seeded from a viral routine or list video. A
       concrete text identity is required here; the expensive vision pass
       runs after Pass 2 over the merged dataset. */
    const evidence = assessTextProductEvidence(v);
    if (!evidence.prefilterPassed || !evidence.canonicalName) continue;
    const words = captionWords(evidence.canonicalName);

    for (let n = 2; n <= 3; n++) {
      for (let i = 0; i + n <= words.length; i++) {
        const phrase = words.slice(i, i + n).join(' ');
        if (phrase.length < 8) continue;
        if (!creatorsByPhrase.has(phrase)) creatorsByPhrase.set(phrase, new Set());
        creatorsByPhrase.get(phrase)!.add(creator);
      }
    }
  }

  const ranked = [...creatorsByPhrase.entries()]
    .map(([phrase, creators]) => ({ phrase, creators: creators.size }))
    .filter(p => p.creators >= 2)   // a single creator's phrasing is not a seed
    .sort((a, b) =>
      b.creators - a.creators ||
      b.phrase.split(' ').length - a.phrase.split(' ').length,
    );

  const picked: string[] = [];
  for (const { phrase } of ranked) {
    const tokens = new Set(phrase.split(' '));
    const dupe = picked.some(p => sharedTokenCountSet(tokens, new Set(p.split(' '))) >= 2);
    if (dupe) continue;
    picked.push(phrase);
    if (picked.length >= limit) break;
  }
  return picked;
}

/* ═══════════════════════════════════════════════════════════════
   CLUSTERING

   Textual only. Each video contributes its best product phrase; phrases
   are then merged transitively when they overlap ≥ TT_TITLE_MATCH AND
   share a distinctive (non-generic) token, the same two-part test the
   ad-side Level-2 clusterer uses.
   ═══════════════════════════════════════════════════════════════ */

function bestPhrase(v: TikTokVideo | QualifiedTikTokVideo): string {
  if ('productEvidence' in v && v.productEvidence.canonicalName) {
    return v.productEvidence.canonicalName.toLowerCase();
  }
  const words = captionWords(`${v.text} ${v.hashtags.join(' ')}`);
  if (words.length < 2) return '';
  /* Prefer the first 3-word window — captions front-load the product
     ("this pet hair remover changed…"), and trailing text is CTA noise. */
  const n = Math.min(3, words.length);
  return words.slice(0, n).join(' ');
}

class UnionFind {
  private parent: number[];
  constructor(n: number) { this.parent = Array.from({ length: n }, (_, i) => i); }
  find(x: number): number {
    while (this.parent[x] !== x) {
      this.parent[x] = this.parent[this.parent[x]];
      x = this.parent[x];
    }
    return x;
  }
  union(a: number, b: number) {
    const ra = this.find(a), rb = this.find(b);
    if (ra !== rb) this.parent[rb] = ra;
  }
}

interface PhraseGroup {
  phrase: string;
  tokens: Set<string>;
  videos: QualifiedTikTokVideo[];
}

function clusterVideos(videos: QualifiedTikTokVideo[]): { clusters: QualifiedTikTokVideo[][]; noPhrase: number } {
  const byPhrase = new Map<string, PhraseGroup>();
  let noPhrase = 0;

  for (const v of videos) {
    const phrase = bestPhrase(v);
    if (!phrase) { noPhrase++; continue; }
    let g = byPhrase.get(phrase);
    if (!g) {
      g = { phrase, tokens: contentTokens(phrase), videos: [] };
      byPhrase.set(phrase, g);
    }
    g.videos.push(v);
  }

  const groups = [...byPhrase.values()];
  const uf = new UnionFind(groups.length);
  for (let i = 0; i < groups.length; i++) {
    for (let j = i + 1; j < groups.length; j++) {
      const a = groups[i], b = groups[j];
      if (tokenOverlapSet(a.tokens, b.tokens) < TT_TITLE_MATCH) continue;
      if (!sharesDistinctiveTokenSet(a.tokens, b.tokens)) continue;
      uf.union(i, j);
    }
  }

  const merged = new Map<number, QualifiedTikTokVideo[]>();
  groups.forEach((g, i) => {
    const root = uf.find(i);
    if (!merged.has(root)) merged.set(root, []);
    merged.get(root)!.push(...g.videos);
  });

  return { clusters: [...merged.values()], noPhrase };
}

/* ═══════════════════════════════════════════════════════════════
   SCORING (the brief's TikTok table, replacing the FB weights)
   ═══════════════════════════════════════════════════════════════ */

function median(nums: number[]): number {
  if (nums.length === 0) return 0;
  const s = [...nums].sort((a, b) => a - b);
  const mid = s.length >> 1;
  return s.length % 2 ? s[mid] : Math.round((s[mid - 1] + s[mid]) / 2);
}

interface Scored { score: number; signal: TikTokProduct['signal']; why: string }

function scoreCluster(p: Omit<TikTokProduct, 'score' | 'signal' | 'why'>, topCreatorShare: number): Scored {
  const { score, reasons } = scoreTikTokOpportunity({
    productConfidence: p.productConfidence,
    distinctCreators: p.distinctCreators,
    medianPlays: p.medianPlays,
    medianEngagementRate: p.medianEngagementRate,
    maxPlays: p.maxPlays,
    daysSinceFirst: p.daysSinceFirst,
    daysSinceNewest: p.daysSinceNewest,
    medianFollowers: p.medianFollowers,
    topCreatorShare,
    nicheCount: p.niches.length,
  });

  let signal: TikTokProduct['signal'];
  if (score >= 50 && p.distinctCreators >= 3) signal = 'test';
  else if (score >= 30) signal = 'investigate';
  else if (score >= 15) signal = 'watch';
  else signal = 'skip';

  return { score, signal, why: reasons.slice(0, 4).join(' · ') || 'Early signal' };
}

/* ═══════════════════════════════════════════════════════════════
   ENTRY POINT
   ═══════════════════════════════════════════════════════════════ */

export function analyzeTikTokVideos(
  videos: QualifiedTikTokVideo[],
): { products: TikTokProduct[]; rejected: TikTokRejectionStats } {
  const rejected: TikTokRejectionStats = {
    noProductTerm: 0,
    lowScore: 0,
    singleCreatorSpam: 0,
    notPhysicalProduct: 0,
    multipleProducts: 0,
    lowProductConfidence: 0,
    visionUnavailable: 0,
  };

  /* Dedup by video id: the two passes overlap by design and the same
     video arriving twice would double a creator's apparent reach. */
  const seen = new Set<string>();
  const unique = videos.filter(v => {
    const k = v.id || v.webUrl;
    if (!k || seen.has(k)) return false;
    seen.add(k);
    return true;
  });

  const { clusters, noPhrase } = clusterVideos(unique);
  rejected.noProductTerm = noPhrase;

  const products: TikTokProduct[] = [];

  for (const cluster of clusters) {
    const byCreator = new Map<string, number>();
    for (const v of cluster) {
      const c = v.authorName || 'unknown';
      byCreator.set(c, (byCreator.get(c) ?? 0) + 1);
    }
    const creators = [...byCreator.keys()].filter(c => c !== 'unknown');
    const topCreatorShare = Math.max(0, ...byCreator.values());

    if (creators.length <= 1 && cluster.length >= 5) {
      rejected.singleCreatorSpam++;
      continue;
    }

    /* Representative identity comes from product confidence first. The
       old max-play representative let one viral but ambiguous caption
       rename an otherwise coherent cluster. */
    const rep = cluster.reduce((best, v) =>
      v.productEvidence.confidence > best.productEvidence.confidence ||
      (v.productEvidence.confidence === best.productEvidence.confidence && v.playCount > best.playCount)
        ? v : best,
    cluster[0]);
    const plays = cluster.map(v => v.playCount);
    const engagementRates = cluster
      .filter(v => v.playCount > 0)
      .map(v => ((v.diggCount + v.commentCount + v.shareCount + v.collectCount) / v.playCount) * 100);
    const created = cluster.map(v => v.createTimeMs).filter((m): m is number => m !== null);
    const newest = created.length ? Math.max(...created) : null;
    const oldest = created.length ? Math.min(...created) : null;
    const daysAgo = (ms: number | null) =>
      ms === null ? null : Math.max(0, Math.floor((Date.now() - ms) / 86_400_000));

    const hashtags = [...new Set(cluster.flatMap(v => v.hashtags))];
    const niches = [...new Set(
      hashtags.map(h => TAG_TO_NICHE.get(h.replace(/^#/, ''))).filter((n): n is string => !!n),
    )];

    const phrase = rep.productEvidence.canonicalName || bestPhrase(rep);
    const productConfidence = median(cluster.map(v => v.productEvidence.confidence));
    const draft = {
      id: `tt_${rep.id || Math.random().toString(36).slice(2)}`,
      name: phrase || rep.text.slice(0, 60) || 'Unknown Product',
      image: rep.cover,
      productConfidence,
      productCategory: rep.productEvidence.category,
      productFunction: rep.productEvidence.function,
      problemSolved: rep.productEvidence.problemSolved,
      productEvidence: [...new Set(cluster.flatMap(v => v.productEvidence.signals))].slice(0, 10),
      distinctCreators: creators.length,
      creators: creators.slice(0, 12),
      videoCount: cluster.length,
      totalPlays: plays.reduce((a, b) => a + b, 0),
      maxPlays: Math.max(0, ...plays),
      medianPlays: median(plays),
      medianEngagementRate: Math.round(median(engagementRates) * 10) / 10,
      medianFollowers: median(cluster.map(v => v.authorFans).filter(n => n > 0)),
      daysSinceFirst: daysAgo(oldest),
      daysSinceNewest: daysAgo(newest),
      niches,
      hashtags: hashtags.slice(0, 15),
      topVideoUrl: rep.webUrl,
      caption: rep.text.slice(0, 300),
      productQuery: buildSupplierQuery(phrase, rep.text.slice(0, 60)),
    };

    const { score, signal, why } = scoreCluster(draft, topCreatorShare);
    if (score < 5) { rejected.lowScore++; continue; }

    products.push({ ...draft, score, signal, why });
  }

  products.sort((a, b) => b.score - a.score);
  return { products: products.slice(0, 20), rejected };
}

/* ═══════════════════════════════════════════════════════════════
   CROSS-PLATFORM REFERENCE (not a merge)

   Runs LAST, over two finished product lists. Matching is on product
   text (token overlap ≥ 0.5, the same threshold both clusterers already
   use) because there is no shared identifier between the platforms — no
   URL, no image, no page.

   WHY THIS IS NOT A MERGE ANY MORE. The old version folded both lists
   into one ranking and paid a +30 bonus for a cross-platform hit. Two
   things were wrong with that:

   1. The two scoring tables are not commensurable. An ad-side score is
      built out of distinct domains, days running and ad counts; a
      TikTok score out of creators, plays and follower bands. Sorting
      them against each other ranks two different measurements as if
      they were one, and the +30 then decided the top of the table.
   2. It destroyed the read. A merged row shows a TikTok product with
      adCount 0 next to a Facebook product with 40 ads, and the reader
      cannot tell whether a low ad count means "no ads" or "not
      applicable".

   So the platforms now return SEPARATE lists, each ranked on its own
   table, and a product seen on both simply carries the [FB+TT ✓] badge
   in BOTH lists. The cross-platform evidence is still surfaced — it is
   the strongest signal the pipeline produces — it just no longer
   distorts either ranking.
   ═══════════════════════════════════════════════════════════════ */

export const CROSSREF_OVERLAP = 0.5;

export type ProductSource = 'facebook' | 'tiktok';

/* Structurally a MetaProduct so every existing consumer — the UI table,
   the supplier pass, session persistence — keeps working unchanged. A
   TikTok-only row fills the ad-shaped fields with honest zeros rather
   than invented ones. */
export interface MergedProduct extends MetaProduct {
  /* Which LIST this row belongs to. A cross-validated product produces
     two rows — one in each list — and `platform` is what keeps them
     apart when they travel through the pipeline in one array (the cron
     scans a flat list). `sources` is the badge, `platform` is identity;
     they differ exactly on cross-validated rows. */
  platform: ProductSource;
  sources: ProductSource[];
  sourceTag: '[FB only]' | '[TT only]' | '[FB+TT ✓]';
  tiktok: TikTokProduct | null;
  /* `id` of the counterpart row on the other platform, null when this
     product was only found once. Two rows for one product are correct
     for a table you read; they are NOT correct for a market scan that
     bills per Apify run, so the nightly job uses this to scan the pair
     once. Nothing about the display depends on it. */
  pairId: string | null;
}

export interface CrossrefResult {
  facebook: MergedProduct[];
  tiktok: MergedProduct[];
  crossValidated: number;
}

function tiktokAsMeta(t: TikTokProduct): MetaProduct {
  return {
    id: t.id,
    name: t.name,
    image: t.image,
    score: t.score,
    why: t.why,
    signal: t.signal,
    /* Ad-shaped fields a TikTok row genuinely has no value for. Zero
       here means "not applicable", and the [TT only] tag is what tells
       the reader that — never fabricate an ad count from video count. */
    adVariants: 0,
    adCount: 0,
    daysRunning: 0,
    storeLink: t.topVideoUrl,
    storeDomain: '',
    currentMarketplace: '',
    recommendedMarketplace: '',
    pageName: t.creators[0] ?? '',
    pageLikes: t.medianFollowers,
    hasVideo: true,
    adCopy: t.caption,
    adLibraryUrl: '',
    ctaText: '',
    distinctDomains: 0,
    domains: [],
    euReach: null,
    collationDelta: null,
    productQuery: t.productQuery,
    imageHash: null,
    supplier: null,
  };
}

/** Pair the two lists by product text and tag both sides. Scores are
 *  NEVER touched: each list keeps the ranking its own table produced. */
export function crossrefPlatforms(
  fb: MetaProduct[], tt: TikTokProduct[],
): CrossrefResult {
  const ttTokens = tt.map(t => contentTokens(`${t.name} ${t.productQuery}`));
  /* fbIdx → ttIdx, one-to-one. A TikTok cluster can only validate one ad
     product; letting it match several would inflate the badge count. */
  const pairedTT = new Map<number, number>();
  const usedTikTok = new Set<number>();

  fb.forEach((p, fbIdx) => {
    const tokens = contentTokens(`${p.productQuery} ${p.name}`);
    let bestIdx = -1;
    let bestOverlap = 0;

    for (let i = 0; i < tt.length; i++) {
      if (usedTikTok.has(i)) continue;
      const overlap = tokenOverlapSet(tokens, ttTokens[i]);
      if (overlap < CROSSREF_OVERLAP) continue;
      /* Overlap alone pairs "portable mini fan" with "portable mini
         heater"; the distinctive-token test is what stops it. */
      if (!sharesDistinctiveTokenSet(tokens, ttTokens[i])) continue;
      if (overlap > bestOverlap) { bestOverlap = overlap; bestIdx = i; }
    }

    if (bestIdx === -1) return;
    usedTikTok.add(bestIdx);
    pairedTT.set(fbIdx, bestIdx);
  });

  const facebook: MergedProduct[] = fb.map((p, fbIdx) => {
    const ttIdx = pairedTT.get(fbIdx);
    if (ttIdx === undefined) {
      return {
        ...p, platform: 'facebook' as const,
        sources: ['facebook' as const], sourceTag: '[FB only]' as const,
        tiktok: null, pairId: null,
      };
    }
    const t = tt[ttIdx];
    return {
      ...p,
      /* Score deliberately unchanged — the badge is the evidence. */
      why: [p.why, `also on TikTok (${t.distinctCreators} creators, ${Math.round(t.maxPlays / 1000)}K plays)`]
        .filter(Boolean).join(' · '),
      platform: 'facebook' as const,
      sources: ['facebook' as const, 'tiktok' as const],
      sourceTag: '[FB+TT ✓]' as const,
      tiktok: t,
      pairId: t.id,
    };
  });

  /* Reverse index so a TikTok row can name the ad side of its pair. */
  const fbByTT = new Map<number, number>();
  for (const [fbIdx, ttIdx] of pairedTT) fbByTT.set(ttIdx, fbIdx);

  const tiktok: MergedProduct[] = tt.map((t, i) => {
    const fbIdx = fbByTT.get(i);
    const base = tiktokAsMeta(t);
    if (fbIdx === undefined) {
      return {
        ...base, platform: 'tiktok' as const,
        sources: ['tiktok' as const], sourceTag: '[TT only]' as const,
        tiktok: t, pairId: null,
      };
    }
    const p = fb[fbIdx];
    return {
      ...base,
      why: [base.why, `also running ads (${p.distinctDomains} stores, ${p.adCount} ads)`]
        .filter(Boolean).join(' · '),
      platform: 'tiktok' as const,
      sources: ['facebook' as const, 'tiktok' as const],
      sourceTag: '[FB+TT ✓]' as const,
      tiktok: t,
      pairId: p.id,
    };
  });

  facebook.sort((a, b) => b.score - a.score);
  tiktok.sort((a, b) => b.score - a.score);

  return { facebook, tiktok, crossValidated: pairedTT.size };
}
