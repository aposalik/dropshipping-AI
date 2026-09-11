import type {
  CandidateEconomics,
  CandidateFeasibility,
  SupportingAd,
  TrendTrackAd,
  WinningCandidate,
  SemanticClusterHint,
  WinningConfidence,
  WinningScoreBreakdown,
  WinningVerdict,
} from './types.ts';

type RecordValue = Record<string, unknown>;

const TRACKING_PARAMS = new Set([
  'fbclid', 'gclid', 'utm_campaign', 'utm_content', 'utm_medium', 'utm_source', 'utm_term',
]);
const STOP_WORDS = new Set([
  'a', 'an', 'and', 'at', 'best', 'buy', 'for', 'from', 'get', 'in', 'new', 'of', 'on',
  'our', 'shop', 'the', 'this', 'to', 'with', 'your', 'you', 'now', 'official', 'sale',
  'save', 'free', 'limited', 'today', 'only', 'off', 'order', 'deal', 'online',
]);
const GENERIC_TITLES = /^(shop now|learn more|buy now|order now|get yours|limited offer|sale)$/i;
const PROBLEM_WORDS = [
  'pain', 'anxiety', 'calm', 'stress', 'mess', 'clean', 'odor', 'smell', 'sleep', 'posture',
  'groom', 'leak', 'storage', 'organize', 'protect', 'relief', 'repair', 'secure', 'safety',
  'steril', 'warm', 'wash', 'dry', 'portable', 'travel', 'spill', 'waste', 'time',
];
const HARD_SAFETY_PATTERNS = [
  /baby\s+(?:walking\s+)?(?:harness|leash)/i,
  /infant\s+(?:sleep\s+)?positioner/i,
  /crib\s+bumper/i,
  /baby\s+pillow/i,
  /car\s*seat\s+(?:strap|attachment|extender)/i,
];
const RESTRICTED_PATTERNS = [
  /\b(?:supplement|gummy|capsule|vitamin|medicine|medical device|weight loss|detox)\b/i,
  /\b(?:ebook|course|download|software|subscription)\b/i,
  /\b(?:shirt|hoodie|dress|leggings|shoes?)\b/i,
  /\b(?:food|formula|snack|serum|cream|lotion|consumable)\b/i,
];
const IP_RISK_PATTERNS = [
  /\b(?:disney|marvel|pokemon|barbie|star wars|harry potter|minecraft|fortnite)\b/i,
];
const FRAGILE_PATTERNS = [/\b(?:glass|mirror|ceramic|porcelain)\b/i];

function object(value: unknown): RecordValue {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    ? value as RecordValue
    : {};
}
function text(value: unknown): string { return typeof value === 'string' ? value.trim() : ''; }
function number(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}
function nullableNumber(value: unknown): number | null {
  if (value == null || value === '') return null;
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}
function clamp(value: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, value));
}
function unique<T>(values: T[]): T[] { return [...new Set(values)]; }
function hostname(value: string): string {
  if (!value) return '';
  try { return new URL(value).hostname.toLowerCase().replace(/^www\./, ''); } catch { return ''; }
}

export function normalizeProductUrl(value: string): string {
  if (!value) return '';
  try {
    const url = new URL(value);
    for (const key of [...url.searchParams.keys()]) {
      if (TRACKING_PARAMS.has(key.toLowerCase()) || key.toLowerCase().startsWith('utm_')) {
        url.searchParams.delete(key);
      }
    }
    url.hash = '';
    return `${url.hostname.toLowerCase().replace(/^www\./, '')}${url.pathname.replace(/\/$/, '')}${url.search}`;
  } catch {
    return value.toLowerCase().split(/[?#]/)[0].replace(/\/$/, '');
  }
}

function titleTokens(value: string): string[] {
  return [...new Set(value.toLowerCase()
    .normalize('NFKD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ').split(' ')
    .filter(token => token.length > 2 && !STOP_WORDS.has(token)))];
}

function similarity(a: string[], b: string[]): number {
  const aa = new Set(a); const bb = new Set(b);
  const intersection = [...aa].filter(token => bb.has(token)).length;
  const union = new Set([...aa, ...bb]).size;
  return union ? intersection / union : 0;
}

function pathProductName(url: string): string {
  if (!url) return '';
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split('/').filter(Boolean);
    const marker = parts.findIndex(part => /^(?:products?|collections?|p)$/.test(part));
    const slug = marker >= 0 ? parts[marker + 1] : parts.at(-1);
    if (!slug || /^(?:products?|collections?|index|home)$/.test(slug)) return '';
    return decodeURIComponent(slug).replace(/[-_]+/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
  } catch { return ''; }
}

export function normalizeTrendTrackAd(payload: unknown, fallbackMarket: string): TrendTrackAd {
  const root = object(payload);
  const media = object(root.media);
  const advertiser = object(root.advertiser);
  const content = object(root.content);
  const metrics = object(root.metrics);
  const audience = object(root.audience);
  const rank = object(root.rank);
  const rankDelta = number(rank.rankDelta);
  const daysRunning = Math.max(0, number(root.daysRunning));
  const duplicates = Math.max(0, number(metrics.duplicates));
  const liveAdsCount = Math.max(0, number(advertiser.liveAdsCount));
  const reachDelta7d = number(metrics.reachDelta7d);
  const market = text(audience.mainCountry).toUpperCase() || fallbackMarket.toUpperCase();

  return {
    id: text(root.id),
    collationId: text(root.collationId) || null,
    status: text(root.status) || 'unknown',
    firstSeenAt: text(root.firstSeenAt) || null,
    lastSeenAt: text(root.lastSeenAt) || null,
    daysRunning,
    market,
    title: text(content.title),
    adLibraryUrl: text(root.adLibraryUrl) || text(root.sourceUrl) || text(root.url),
    media: {
      type: text(media.type) || null,
      thumbnailUrl: text(media.thumbnailUrl) || null,
      mediaUrl: text(media.mediaUrl) || null,
    },
    advertiser: {
      id: text(advertiser.id) || null,
      name: text(advertiser.name) || 'Unknown advertiser',
      liveAdsCount,
      reach30d: Math.max(0, number(advertiser.reach30d)),
      totalReach: Math.max(0, number(advertiser.totalReach)),
    },
    content: {
      title: text(content.title),
      body: text(content.body),
      transcript: text(content.transcript),
      callToAction: text(content.callToAction),
      landingPageUrl: text(content.landingPageUrl),
      landingPageDomain: (text(content.landingPageDomain) || hostname(text(content.landingPageUrl))).toLowerCase().replace(/^www\./, ''),
      ctaDescription: text(content.ctaDescription),
    },
    metrics: {
      reach: Math.max(0, number(metrics.reach)),
      aggregatedReach: Math.max(0, number(metrics.aggregatedReach)),
      estimatedSpend: Math.max(0, number(metrics.estimatedSpend)),
      duplicates,
      reachDelta1d: number(metrics.reachDelta1d),
      reachDelta7d,
      reachDelta30d: number(metrics.reachDelta30d),
    },
    rank: {
      currentRank: nullableNumber(rank.currentRank),
      rankDelta,
      improvementPct: number(rank.improvementPct),
    },
    signals: {
      rankImproving: rankDelta <= -3 || number(rank.improvementPct) >= 0.1,
      durable: daysRunning >= 7,
      // Product-level velocity is recalculated after clustering. This row flag
      // intentionally never uses the advertiser's unrelated live-ad total.
      creativeVelocity: daysRunning <= 30 && duplicates >= 2,
      duplicated: duplicates >= 2,
      reachGrowing: reachDelta7d > 0,
    },
    raw: payload,
  };
}

function productName(ad: TrendTrackAd): string {
  const pathName = pathProductName(ad.content.landingPageUrl);
  const title = ad.content.title && !GENERIC_TITLES.test(ad.content.title) ? ad.content.title : '';
  const description = ad.content.ctaDescription && !GENERIC_TITLES.test(ad.content.ctaDescription)
    ? ad.content.ctaDescription : '';
  const selected = pathName || title || description;
  if (selected) return selected.replace(/\s+/g, ' ').slice(0, 100);
  return `${ad.advertiser.name} product`;
}

function clusterTokens(ad: TrendTrackAd): string[] {
  return unique([
    ...titleTokens(productName(ad)),
    ...titleTokens(pathProductName(ad.content.landingPageUrl)),
  ]);
}

function likelySameProduct(a: TrendTrackAd, b: TrendTrackAd): boolean {
  const aUrl = normalizeProductUrl(a.content.landingPageUrl);
  const bUrl = normalizeProductUrl(b.content.landingPageUrl);
  if (aUrl && bUrl && aUrl === bUrl) return true;
  const aa = clusterTokens(a); const bb = clusterTokens(b);
  const shared = aa.filter(token => bb.includes(token)).length;
  if (shared < 2) return aa.length === 1 && bb.length === 1 && shared === 1;
  const containment = shared / Math.max(1, Math.min(aa.length, bb.length));
  return similarity(aa, bb) >= 0.28 || containment >= 0.55;
}

function findCluster(clusters: TrendTrackAd[][], ad: TrendTrackAd): TrendTrackAd[] | undefined {
  return clusters.find(cluster => cluster.some(existing => likelySameProduct(existing, ad)));
}

function inferProblem(copy: string): string | null {
  const lower = copy.toLowerCase();
  const word = PROBLEM_WORDS.find(item => lower.includes(item));
  if (!word) return null;
  if (word === 'calm' || word === 'anxiety' || word === 'stress') return 'Reduces stress or anxiety during a recurring routine';
  if (word === 'pain' || word === 'relief') return 'Offers relief from recurring discomfort';
  if (/clean|mess|odor|smell|steril|wash|dry/.test(word)) return 'Makes a frustrating cleaning routine easier';
  if (/warm|portable|travel|spill|waste|time/.test(word)) return 'Makes a recurring routine faster or more convenient';
  return `Solves a recurring ${word}-related problem`;
}

function inferAudience(copy: string, niche: string): string | null {
  const lower = copy.toLowerCase();
  if (/dog|puppy|cat|pet/.test(lower)) return 'Pet owners dealing with a repeated care problem';
  if (/baby|parent|toddler|bottle|infant/.test(lower)) return 'Parents looking for a safer, easier daily routine';
  if (/car|driver/.test(lower)) return 'Drivers who want a practical everyday upgrade';
  return niche && niche !== 'all' ? `${niche} shoppers with an active problem` : null;
}

function toSupportingAd(ad: TrendTrackAd): SupportingAd {
  return {
    id: ad.id,
    advertiser: ad.advertiser.name,
    advertiserId: ad.advertiser.id,
    thumbnailUrl: ad.media.thumbnailUrl,
    mediaUrl: ad.media.mediaUrl,
    mediaType: ad.media.type,
    landingPageUrl: ad.content.landingPageUrl,
    domain: ad.content.landingPageDomain,
    adLibraryUrl: ad.adLibraryUrl,
    copy: ad.content.body || ad.content.transcript || ad.content.title,
    headline: ad.content.title,
    callToAction: ad.content.callToAction,
    daysRunning: ad.daysRunning,
    duplicates: ad.metrics.duplicates,
    rank: ad.rank.currentRank,
    rankDelta: ad.rank.rankDelta,
    reach: ad.metrics.reach,
    spend: ad.metrics.estimatedSpend,
    firstSeenAt: ad.firstSeenAt,
    lastSeenAt: ad.lastSeenAt,
  };
}

function parsePrice(copy: string): { label: string | null; value: number | null } {
  const match = copy.match(/(?:\$|USD\s*)\s?(\d+(?:\.\d{1,2})?)/i);
  if (!match) return { label: null, value: null };
  const value = Number(match[1]);
  return { label: match[0], value: Number.isFinite(value) && value > 0 ? value : null };
}

function feasibilityFor(copy: string, sellingPrice: number | null): { feasibility: CandidateFeasibility; economics: CandidateEconomics } {
  const blockers: string[] = [];
  const unknowns: string[] = [];
  const safetyFailed = HARD_SAFETY_PATTERNS.some(pattern => pattern.test(copy));
  const restricted = RESTRICTED_PATTERNS.some(pattern => pattern.test(copy));
  const ipFailed = IP_RISK_PATTERNS.some(pattern => pattern.test(copy));
  const fragile = FRAGILE_PATTERNS.some(pattern => pattern.test(copy));
  if (safetyFailed) blockers.push('Child-safety or liability-sensitive product');
  if (restricted) blockers.push('Excluded regulated, consumable, digital, or apparel category');
  if (ipFailed) blockers.push('Obvious intellectual-property risk');
  if (fragile) blockers.push('Fragile/high-return shipping profile');
  unknowns.push('Supplier match not checked');
  unknowns.push('Shipping and landed cost not verified');
  if (sellingPrice == null) unknowns.push('Selling price not found in ad evidence');
  unknowns.push('Gross margin and break-even CPA not verified');

  const economics: CandidateEconomics = {
    sellingPrice,
    supplierCost: null,
    shippingCost: null,
    landedCost: null,
    grossMarginPercent: null,
    breakEvenCpa: null,
    breakEvenRoas: null,
    preShippingMarginPercent: null,
    priceToCostRatio: null,
    currency: 'USD',
    source: sellingPrice == null ? 'unknown' : 'ad-copy',
  };
  const feasibility: CandidateFeasibility = {
    overall: blockers.length ? 'failed' : 'unknown',
    economics: 'unknown',
    supplier: 'unknown',
    shipping: fragile ? 'failed' : 'unknown',
    safety: safetyFailed || restricted ? 'failed' : 'unknown',
    ipPolicy: ipFailed ? 'failed' : 'unknown',
    blockers,
    unknowns,
  };
  return { feasibility, economics };
}

function confidenceLabel(score: number, advertisers: number, stores: number): WinningConfidence {
  // Breadth gates override the arithmetic. One advertiser is always LOW;
  // HIGH requires at least three advertisers and two independent stores.
  if (advertisers <= 1) return 'LOW';
  if (advertisers >= 3 && stores >= 2 && score >= 75) return 'HIGH';
  if ((advertisers >= 2 || stores >= 2) && score >= 45) return 'MEDIUM';
  return 'LOW';
}

function verdictFor(total: number, confidence: WinningConfidence, feasibility: CandidateFeasibility): WinningVerdict {
  if (feasibility.blockers.length) return 'REJECT';
  // TEST is reserved for commercially verified candidates. Unknown economics
  // remains actionable as WATCH rather than being presented as a false winner.
  if (total >= 70 && confidence === 'HIGH' && feasibility.overall === 'verified') return 'TEST';
  if (total >= 38) return 'WATCH';
  return 'REJECT';
}

function scoreCluster(
  cluster: TrendTrackAd[],
  options: { market: string; niche: string },
  semanticHint?: SemanticClusterHint,
): WinningCandidate {
  const representative = [...cluster].sort((a, b) => {
    const aMomentum = Math.max(0, -a.rank.rankDelta) + a.daysRunning / 5 + a.metrics.duplicates * 2;
    const bMomentum = Math.max(0, -b.rank.rankDelta) + b.daysRunning / 5 + b.metrics.duplicates * 2;
    return bMomentum - aMomentum;
  })[0];
  const advertisers = unique(cluster.map(ad => ad.advertiser.name).filter(Boolean));
  const advertiserIds = unique(cluster.map(ad => ad.advertiser.id).filter((v): v is string => Boolean(v)));
  const stores = unique(cluster.map(ad => ad.content.landingPageDomain || hostname(ad.content.landingPageUrl)).filter(Boolean));
  const advertiserCount = Math.max(advertisers.length, advertiserIds.length, 1);
  const maxDays = Math.max(...cluster.map(ad => ad.daysRunning), 0);
  const maxDuplicates = Math.max(...cluster.map(ad => ad.metrics.duplicates), 0);
  const bestRankImprovement = Math.max(...cluster.map(ad => Math.max(0, -ad.rank.rankDelta)), 0);
  const advertiserAdCount = Math.max(...cluster.map(ad => ad.advertiser.liveAdsCount), 0);
  const recentCreatives = cluster.filter(ad => ad.daysRunning <= 30).length;
  const creativeVelocity = recentCreatives;
  const copy = cluster.map(ad => `${ad.content.title} ${ad.content.body} ${ad.content.ctaDescription} ${pathProductName(ad.content.landingPageUrl)}`).join(' ');
  const problem = semanticHint?.problem || inferProblem(copy);
  const offerMatch = copy.match(/\b(buy\s*\d+[^.!?]{0,32}|\d+%\s*off|free shipping|bundle|save\s*\$?\d+)\b/i);
  const parsedPrice = parsePrice(copy);
  const hasProductPage = cluster.some(ad => /\/products?\//i.test(ad.content.landingPageUrl));
  const hasCta = cluster.some(ad => /shop|buy|order|get/i.test(ad.content.callToAction));
  const hasVideo = cluster.some(ad => ad.media.type === 'video');
  const reachGrowingCount = cluster.filter(ad => ad.signals.reachGrowing).length;
  const rankImprovingCount = cluster.filter(ad => ad.signals.rankImproving).length;
  const { feasibility, economics } = feasibilityFor(copy, parsedPrice.value);

  const momentum = clamp(
    Math.min(10, bestRankImprovement * 0.45)
    + Math.min(6, rankImprovingCount * 2)
    + Math.min(5, recentCreatives * 1.5)
    + Math.min(4, maxDuplicates), 0, 25,
  );
  const demand = clamp(
    Math.min(6, cluster.length * 1.5)
    + Math.min(5, advertiserCount * 1.5)
    + Math.min(4, Math.log10(1 + Math.max(...cluster.map(ad => ad.metrics.reach), 0)) * 1.2), 0, 15,
  );
  const competitionOpportunity = clamp(
    advertiserCount === 1 ? 5
      : advertiserCount <= 4 ? 13 + Math.min(2, stores.length)
        : advertiserCount <= 8 ? 10 : 5, 0, 15,
  );
  const creativeMarketability = clamp(
    (problem ? 5 : 1) + (hasProductPage ? 3 : 0) + (hasCta ? 2 : 0)
    + (offerMatch ? 2 : 0) + (hasVideo ? 3 : 1), 0, 15,
  );
  // Economics is evidence-weighted, never fabricated. A visible price earns
  // only preliminary points; supplier/landed-cost points stay unavailable.
  const economicsScore = feasibility.economics === 'verified' ? 15 : parsedPrice.value ? 4 : 0;
  const audienceFit = inferAudience(copy, options.niche) ? 5 : 1;
  const timing = maxDays >= 3 && maxDays <= 45 ? 5 : maxDays <= 120 ? 4 : maxDays <= 240 ? 2 : 1;
  const brandability = clamp((problem ? 2 : 0) + (stores.length <= 4 ? 2 : 1) + (hasProductPage ? 1 : 0), 0, 5);
  const scoreValues: WinningScoreBreakdown = {
    momentum: Math.round(momentum),
    demand: Math.round(demand),
    competitionOpportunity: Math.round(competitionOpportunity),
    creativeMarketability: Math.round(creativeMarketability),
    economics: Math.round(economicsScore),
    audienceFit: Math.round(audienceFit),
    timing: Math.round(timing),
    brandability: Math.round(brandability),
    total: 0,
  };
  scoreValues.total = Object.entries(scoreValues)
    .filter(([key]) => key !== 'total')
    .reduce((sum, [, value]) => sum + value, 0);

  const independentSignals: string[] = [];
  if (rankImprovingCount >= 1) independentSignals.push('rank_improvement');
  if (maxDays >= 7) independentSignals.push('days_running');
  if (recentCreatives >= 2) independentSignals.push('product_creative_velocity');
  if (maxDuplicates >= 2) independentSignals.push('duplicates');
  if (advertiserCount >= 2) independentSignals.push('advertiser_breadth');
  if (stores.length >= 2) independentSignals.push('store_breadth');
  if (reachGrowingCount >= 1) independentSignals.push('reach_growth');
  if (parsedPrice.value != null) independentSignals.push('selling_price_seen');

  const confidenceBreakdown = {
    advertiserBreadth: Math.min(25, advertiserCount === 1 ? 5 : advertiserCount === 2 ? 16 : 25),
    storeBreadth: Math.min(20, stores.length === 0 ? 0 : stores.length === 1 ? 6 : stores.length === 2 ? 15 : 20),
    historyCoverage: Math.min(15, cluster.filter(ad => ad.firstSeenAt && ad.lastSeenAt).length * 5),
    momentumConsistency: Math.min(15, rankImprovingCount * 5 + reachGrowingCount * 3),
    creativeCoverage: Math.min(15, recentCreatives * 4 + (maxDuplicates >= 2 ? 3 : 0)),
    commercialCoverage: Math.min(10, (hasProductPage ? 3 : 0) + (parsedPrice.value ? 3 : 0) + (hasCta ? 2 : 0) + (offerMatch ? 2 : 0)),
    total: 0,
  };
  confidenceBreakdown.total = Object.entries(confidenceBreakdown)
    .filter(([key]) => key !== 'total')
    .reduce((sum, [, value]) => sum + value, 0);
  const confidence = confidenceLabel(confidenceBreakdown.total, advertiserCount, stores.length);
  const verdict = verdictFor(scoreValues.total, confidence, feasibility);
  const trendDirection = rankImprovingCount >= Math.max(1, Math.ceil(cluster.length / 3)) || reachGrowingCount >= 2
    ? 'RISING' : cluster.some(ad => ad.rank.rankDelta > 3 || ad.metrics.reachDelta7d < 0) ? 'DECLINING' : 'STABLE';
  const emerging = maxDays <= 45 && recentCreatives >= Math.max(1, Math.ceil(cluster.length / 2));
  const evidence = [
    `${cluster.length} product-specific ad${cluster.length === 1 ? '' : 's'}`,
    `${advertiserCount} distinct advertiser${advertiserCount === 1 ? '' : 's'}`,
    `${stores.length} distinct store${stores.length === 1 ? '' : 's'}`,
    bestRankImprovement > 0 ? `Best rank improved ${Math.round(bestRankImprovement)} places` : null,
    `${maxDays} days of observed run time`,
    `${recentCreatives} product creative${recentCreatives === 1 ? '' : 's'} launched in the last 30 days`,
    maxDuplicates ? `${maxDuplicates} duplicate creatives on the strongest ad` : null,
    options.market === 'US' && cluster.every(ad => ad.metrics.reach === 0)
      ? 'US reach/spend unavailable; rank, longevity, creative, advertiser, and store evidence used' : null,
  ].filter((v): v is string => Boolean(v));
  const domain = representative.content.landingPageDomain || hostname(representative.content.landingPageUrl);
  const name = semanticHint?.canonicalName || productName(representative);

  return {
    key: normalizeProductUrl(representative.content.landingPageUrl)
      || titleTokens(name).sort().join('-') || representative.id,
    name,
    niche: options.niche,
    market: options.market,
    domain,
    storeDomains: stores,
    distinctStoreCount: stores.length,
    landingPageUrl: representative.content.landingPageUrl,
    imageUrl: representative.media.thumbnailUrl,
    advertiserNames: advertisers,
    advertiserIds,
    distinctAdvertiserCount: advertiserCount,
    adCount: cluster.length,
    advertiserAdCount,
    duplicates: maxDuplicates,
    daysRunning: maxDays,
    creativeLaunchVelocity: creativeVelocity,
    rank: representative.rank.currentRank,
    rankDelta: representative.rank.rankDelta,
    reach: Math.max(...cluster.map(ad => ad.metrics.reach), 0),
    spend: Math.max(...cluster.map(ad => ad.metrics.estimatedSpend), 0),
    scores: scoreValues,
    confidenceScore: confidenceBreakdown.total,
    confidenceBreakdown,
    confidence,
    verdict,
    maturity: emerging ? 'EMERGING' : 'PROVEN',
    trendDirection,
    independentSignals,
    evidence,
    targetCustomer: inferAudience(copy, options.niche),
    problem,
    angle: problem ? `Show the frustrating before-state, then the faster ${name} routine` : null,
    hook: representative.content.title || representative.content.body.slice(0, 120) || null,
    price: parsedPrice.label,
    offer: offerMatch?.[0] ?? (representative.content.ctaDescription || null),
    risk: feasibility.blockers[0]
      || (advertiserCount > 8 ? 'Crowded advertiser set; differentiation is essential.'
        : confidence === 'LOW' ? 'Evidence breadth is thin; validate before spending.'
          : 'Supplier, landed margin, fulfillment quality, and policy checks remain required.'),
    feasibility,
    economics,
    supplier: null,
    semantic: semanticHint ? { mechanism: semanticHint.mechanism, category: semanticHint.category } : null,
    supportingAds: cluster.map(toSupportingAd),
    validation: null,
    shop: null,
    deepDive: null,
  };
}

export function dedupeAndScoreAds(
  payloads: unknown[],
  options: { market: string; niche: string; semanticHints?: SemanticClusterHint[] },
): WinningCandidate[] {
  const byId = new Map<string, TrendTrackAd>();
  for (const payload of payloads) {
    const ad = normalizeTrendTrackAd(payload, options.market);
    if (!ad.id || byId.has(ad.id)) continue;
    byId.set(ad.id, ad);
  }
  const clusters: TrendTrackAd[][] = [];
  const hintByAd = new Map<string, SemanticClusterHint>();
  for (const hint of options.semanticHints ?? []) {
    for (const id of hint.adIds) if (byId.has(id) && !hintByAd.has(id)) hintByAd.set(id, hint);
  }
  const semanticGroups = new Map<SemanticClusterHint, TrendTrackAd[]>();
  for (const ad of byId.values()) {
    const hint = hintByAd.get(ad.id);
    if (hint) {
      const group = semanticGroups.get(hint) ?? [];
      group.push(ad); semanticGroups.set(hint, group);
      continue;
    }
    const existing = findCluster(clusters, ad);
    if (existing) existing.push(ad); else clusters.push([ad]);
  }
  for (const group of semanticGroups.values()) clusters.push(group);
  return clusters.map(cluster => scoreCluster(cluster, options, hintByAd.get(cluster[0].id)))
    .sort((a, b) => b.scores.total - a.scores.total || b.confidenceScore - a.confidenceScore)
    .slice(0, 20);
}

function supportingToAd(ad: SupportingAd, market: string): TrendTrackAd {
  return normalizeTrendTrackAd({
    id: ad.id,
    firstSeenAt: ad.firstSeenAt,
    lastSeenAt: ad.lastSeenAt,
    daysRunning: ad.daysRunning,
    sourceUrl: ad.adLibraryUrl,
    media: { type: ad.mediaType, thumbnailUrl: ad.thumbnailUrl, mediaUrl: ad.mediaUrl },
    advertiser: { id: ad.advertiserId, name: ad.advertiser },
    content: {
      title: ad.headline,
      body: ad.copy,
      landingPageUrl: ad.landingPageUrl,
      landingPageDomain: ad.domain,
      callToAction: ad.callToAction,
    },
    metrics: { reach: ad.reach, estimatedSpend: ad.spend, duplicates: ad.duplicates },
    audience: { mainCountry: market },
    rank: { currentRank: ad.rank, rankDelta: ad.rankDelta },
  }, market);
}

/** Merge a product-specific validation search into the existing cluster. The
 * paid validation query is allowed to broaden evidence, but not rename the
 * product from an unrelated row: at least two product tokens must overlap. */
export function mergeCandidateValidationAds(
  candidate: WinningCandidate,
  payloads: unknown[],
): WinningCandidate {
  const base = candidate.supportingAds.map(ad => supportingToAd(ad, candidate.market));
  const candidateTokens = titleTokens(candidate.name);
  const additions = payloads.map(row => normalizeTrendTrackAd(row, candidate.market)).filter(ad => {
    if (!ad.id) return false;
    const tokens = clusterTokens(ad);
    const shared = tokens.filter(token => candidateTokens.includes(token)).length;
    return shared >= Math.min(2, candidateTokens.length) || base.some(existing => likelySameProduct(existing, ad));
  });
  const scored = dedupeAndScoreAds([...base.map(ad => ad.raw), ...additions.map(ad => ad.raw)], {
    market: candidate.market,
    niche: candidate.niche,
  });
  const best = scored.find(item => {
    const tokens = titleTokens(item.name);
    return tokens.filter(token => candidateTokens.includes(token)).length >= Math.min(2, candidateTokens.length);
  }) ?? scored[0];
  if (!best) return { ...candidate, validation: { adsFound: payloads.length, matchingAds: 0 } };
  return {
    ...best,
    key: candidate.key,
    name: candidate.name,
    landingPageUrl: candidate.landingPageUrl || best.landingPageUrl,
    imageUrl: candidate.imageUrl || best.imageUrl,
    semantic: candidate.semantic || best.semantic,
    shop: candidate.shop,
    deepDive: candidate.deepDive,
    validation: { adsFound: payloads.length, matchingAds: additions.length },
  };
}

export function rescoreWithSupplier(candidate: WinningCandidate, match: {
  matched: boolean;
  supplier: string | null;
  title: string | null;
  cogs: number | null;
  url: string | null;
  confidence: number;
  method: string;
  reason: string | null;
  tried?: string[];
}): WinningCandidate {
  const credible = match.matched && match.confidence >= 0.6;
  const supplier = {
    matched: credible, supplier: match.supplier, title: match.title,
    cogs: credible ? match.cogs : null,
    url: match.url, confidence: match.confidence, method: match.method,
    reason: credible ? match.reason : match.reason || 'Supplier match was too weak to verify COGS.',
  };
  const sellingPrice = candidate.economics.sellingPrice;
  const ratio = sellingPrice != null && supplier.cogs != null && supplier.cogs > 0 ? sellingPrice / supplier.cogs : null;
  const preShippingMargin = ratio != null ? ((sellingPrice! - supplier.cogs!) / sellingPrice!) * 100 : null;
  const failed = !match.matched && Boolean(match.tried?.length);
  const blockers = unique([
    ...candidate.feasibility.blockers,
    ...(failed ? [`No credible supplier match after checking ${match.tried!.join(', ')}`] : []),
  ]);
  const unknowns = candidate.feasibility.unknowns.filter(item => item !== 'Supplier match not checked');
  if (!credible && !failed) unknowns.unshift(supplier.reason || 'Supplier source unavailable');
  const feasibility: CandidateFeasibility = {
    ...candidate.feasibility,
    overall: blockers.length ? 'failed' : 'unknown',
    supplier: credible ? 'verified' : failed ? 'failed' : 'unknown',
    blockers,
    unknowns,
  };
  const economicsPoints = ratio == null ? candidate.scores.economics : ratio >= 3 ? 10 : ratio >= 2.2 ? 7 : 3;
  const scores = {
    ...candidate.scores,
    economics: economicsPoints,
    total: clamp(candidate.scores.total - candidate.scores.economics + economicsPoints, 0, 100),
  };
  const economics: CandidateEconomics = {
    ...candidate.economics,
    supplierCost: supplier.cogs,
    preShippingMarginPercent: preShippingMargin == null ? null : Math.round(preShippingMargin * 10) / 10,
    priceToCostRatio: ratio == null ? null : Math.round(ratio * 100) / 100,
    // Shipping and fulfillment are unknown, so landed economics and ad
    // break-even metrics intentionally remain null.
    landedCost: null,
    grossMarginPercent: null,
    breakEvenCpa: null,
    breakEvenRoas: null,
    source: credible ? 'supplier' : candidate.economics.source,
  };
  const confidenceBreakdown = {
    ...candidate.confidenceBreakdown,
    commercialCoverage: Math.min(10, candidate.confidenceBreakdown.commercialCoverage + (credible ? 3 : 0)),
    total: 0,
  };
  confidenceBreakdown.total = Object.entries(confidenceBreakdown)
    .filter(([key]) => key !== 'total').reduce((sum, [, value]) => sum + Number(value), 0);
  const confidence = confidenceLabel(confidenceBreakdown.total, candidate.distinctAdvertiserCount, candidate.distinctStoreCount);
  return {
    ...candidate, supplier, feasibility, economics, scores, confidenceBreakdown,
    confidenceScore: confidenceBreakdown.total, confidence,
    verdict: verdictFor(scores.total, confidence, feasibility),
    evidence: unique([
      ...candidate.evidence,
      ...(credible ? [`${match.supplier || 'Supplier'} match at ${supplier.cogs == null ? 'unknown COGS' : `$${supplier.cogs.toFixed(2)} COGS`}`] : []),
      ...(ratio != null ? [`${ratio.toFixed(2)}× selling-price-to-COGS ratio before shipping`] : []),
    ]),
  };
}

export function rescoreWithShop(candidate: WinningCandidate): WinningCandidate {
  if (!candidate.shop) return candidate;
  const independentSignals = unique([
    ...candidate.independentSignals,
    ...(candidate.shop.monthlyVisits >= 10_000 ? ['shop_traffic'] : []),
    ...(candidate.shop.growth30d >= 0.1 ? ['shop_growth'] : []),
  ]);
  const commercialCoverage = Math.min(10,
    (candidate.confidenceBreakdown?.commercialCoverage ?? 0)
      + (candidate.shop.monthlyVisits >= 10_000 ? 2 : 0)
      + (candidate.shop.growth30d > 0 ? 2 : 0));
  const confidenceBreakdown = {
    ...candidate.confidenceBreakdown,
    advertiserBreadth: candidate.confidenceBreakdown?.advertiserBreadth ?? 0,
    storeBreadth: candidate.confidenceBreakdown?.storeBreadth ?? 0,
    historyCoverage: candidate.confidenceBreakdown?.historyCoverage ?? 0,
    momentumConsistency: candidate.confidenceBreakdown?.momentumConsistency ?? 0,
    creativeCoverage: candidate.confidenceBreakdown?.creativeCoverage ?? 0,
    commercialCoverage,
    total: 0,
  };
  confidenceBreakdown.total = Object.entries(confidenceBreakdown)
    .filter(([key]) => key !== 'total').reduce((sum, [, value]) => sum + Number(value), 0);
  const confidence = confidenceLabel(
    confidenceBreakdown.total,
    candidate.distinctAdvertiserCount ?? Math.max(candidate.advertiserNames.length, candidate.advertiserIds.length, 1),
    candidate.distinctStoreCount ?? candidate.storeDomains?.length ?? (candidate.domain ? 1 : 0),
  );
  const verdict = verdictFor(candidate.scores.total, confidence, candidate.feasibility);
  return {
    ...candidate,
    independentSignals,
    confidenceScore: confidenceBreakdown.total,
    confidenceBreakdown,
    confidence,
    verdict,
    evidence: unique([
      ...candidate.evidence,
      `${candidate.shop.monthlyVisits.toLocaleString('en-US')} monthly shop visits (store-level, not product revenue)`,
      `${Math.round(candidate.shop.growth30d * 100)}% shop growth over 30 days`,
    ]),
  };
}
