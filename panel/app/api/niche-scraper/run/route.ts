import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

// Meta Ads actor can take 90–120 seconds — extend route timeout
export const maxDuration = 120;

const ACTOR_IDS: Record<string, string> = {
  tiktok_shop: 'pratikdani/tiktok-shop-scraper',
  meta_ads: 'apify/facebook-ads-scraper',
  tiktok_search: 'GdWCkxBtKWOsKjdch',
  instagram_reels: 'apify/instagram-scraper',
};

// ─── Search terms ────────────────────────────────────────────────
// These are PRODUCT-INTENT hashtags — used by people showcasing/reviewing
// things they bought, not generic lifestyle/trending content.
// #TikTokMadeMeBuyIt is the canonical product-purchase hashtag on TikTok.
// We combine it with niche terms so TikTok's search returns product videos
// in the right category, not random viral content.
const NICHE_SEARCH_TERMS: Record<string, string[]> = {
  all: [
    '#TikTokMadeMeBuyIt',
    '#productreview',
    '#amazonfinds',
    '#gadgetreview',
    '#worthit',
  ],
  'pet care': [
    '#TikTokMadeMeBuyIt pet',
    '#petproductreview',
    '#petgadget review',
    '#dogtoy unboxing',
    '#catproduct',
  ],
  'baby & new parents': [
    '#TikTokMadeMeBuyIt baby',
    '#babyproductreview',
    '#newmomfinds',
    '#babyessentials review',
    '#momfinds',
  ],
  'home gadgets': [
    '#TikTokMadeMeBuyIt home',
    '#homegadget review',
    '#amazonhomefinds',
    '#homeproduct',
    '#smartgadget',
  ],
  kitchen: [
    '#TikTokMadeMeBuyIt kitchen',
    '#kitchengadget review',
    '#amazonkitchenfinds',
    '#kitchenproduct',
    '#cookingproduct',
  ],
  'beauty & wellness': [
    '#TikTokMadeMeBuyIt beauty',
    '#beautyproductreview',
    '#skincareproduct',
    '#beautygadget review',
    '#beautyfinds',
  ],
  fitness: [
    '#TikTokMadeMeBuyIt fitness',
    '#fitnessgadget review',
    '#gymproduct',
    '#homegymequipment',
    '#workoutproduct',
  ],
  'car accessories': [
    '#TikTokMadeMeBuyIt car',
    '#caraccessories review',
    '#cargadget',
    '#carproduct',
    '#carupgrade',
  ],
  travel: [
    '#TikTokMadeMeBuyIt travel',
    '#travelproduct review',
    '#travelgadget',
    '#travelessentials review',
    '#luggagereview',
  ],
  'cleaning & organization': [
    '#TikTokMadeMeBuyIt cleaning',
    '#cleaningproduct',
    '#organizationproduct',
    '#cleaninggadget',
    '#homeorganization product',
  ],
  'garden & outdoor': [
    '#TikTokMadeMeBuyIt garden',
    '#gardenproduct',
    '#outdoorgadget',
    '#gardentool review',
    '#outdoorproduct',
  ],
  'pain relief & comfort': [
    '#TikTokMadeMeBuyIt pain',
    '#painreliefproduct',
    '#posturecorrector review',
    '#backpain product',
    '#comfortproduct',
  ],
  'kids & education': [
    '#TikTokMadeMeBuyIt kids',
    '#kidsproductreview',
    '#educationaltoy review',
    '#kidsgadget',
    '#toysreview',
  ],
  'personal safety': [
    '#TikTokMadeMeBuyIt safety',
    '#safetygadget review',
    '#selfdefenseproduct',
    '#personalsafety gadget',
    '#securityproduct',
  ],
};

// ─── Product relevance scoring ────────────────────────────────────
// Runs on the caption text + hashtags of every scraped video.
// Returns a score: >20 = product video, <0 = definitely not a product video.
// This is the core fix: engagement alone doesn't mean product opportunity.
function scoreProductRelevance(text: string, hashtags: string[]): number {
  let score = 0;
  const lower = text.toLowerCase();
  const tagSet = new Set(hashtags);

  // Hard positive: TikTokMadeMeBuyIt is the canonical "I bought this" hashtag
  if (tagSet.has('tiktokmademebuyit')) score += 50;

  // Strong buy intent in caption
  const buySignals = [
    'link in bio', 'get yours', 'shop now', 'buy now', 'where to buy',
    'dm for link', 'dm me for', 'order now', 'grab yours', 'click the link',
    'link below', 'shop my', 'use code', 'promo code', 'discount code',
    'on amazon', 'amazon link', 'etsy link', 'check bio',
  ];
  for (const s of buySignals) if (lower.includes(s)) { score += 30; break; } // one buy signal is enough

  // Product-content format signals
  const contentSignals = [
    'review', 'unboxing', 'honest review', 'tried this', 'tested',
    'worth it', 'game changer', 'life changing', 'obsessed with',
    'found this', 'bought this', 'got this', 'i got the',
    'amazon find', 'tiktok made me', 'tiktok finds',
    'must have', 'you need this', 'changed my life',
  ];
  for (const s of contentSignals) if (lower.includes(s)) score += 20;

  // Price mention — people showcasing products often mention the price
  if (/\$\d+/.test(text)) score += 15;

  // Product-specific hashtags
  const productTags = ['productreview', 'unboxing', 'amazonfinds', 'amazonfinds2024',
    'amazonfinds2025', 'shopwithme', 'gadgetreview', 'worthit', 'musthave'];
  for (const t of productTags) if (tagSet.has(t)) score += 15;

  // Anti-signals: clear non-product content
  const antiSignals = [
    'storytime', 'prank', 'react', 'reaction', 'vlog', 'day in my life',
    'grwm', 'get ready with me', 'rant', 'exposed', 'drama', 'asmr',
    'dance', 'challenge', 'trend', 'duet', 'stitch',
  ];
  for (const s of antiSignals) if (lower.includes(s)) { score -= 40; break; }

  // Anti-hashtags
  const antiTags = ['comedy', 'funny', 'meme', 'viral', 'trending', 'prank', 'dance', 'dancing'];
  for (const t of antiTags) if (tagSet.has(t)) score -= 20;

  return score;
}

// Niche hashtags kept for clustering logic (not for search anymore)
const NICHE_HASHTAGS: Record<string, string[]> = {
  all: ['gadget', 'lifehack', 'musthave', 'homehack', 'problemsolved', 'productreview', 'unboxing'],
  'pet care': ['petgadget', 'doghack', 'cathack', 'petcleaninghack', 'doggrooming', 'pethair', 'petproduct'],
  'baby & new parents': ['babygadget', 'newmomhack', 'momhack', 'parentinghack', 'babyessentials', 'babyproduct'],
  'home gadgets': ['homegadget', 'smarthome', 'homeorganization', 'homefinds', 'homeproduct'],
  kitchen: ['kitchengadget', 'kitchenhack', 'kitchenmusthave', 'kitchenproduct', 'cookingproduct'],
  'beauty & wellness': ['beautygadget', 'beautyhack', 'skincaretools', 'beautyproduct', 'beautyfinds'],
  fitness: ['gymgadget', 'fitnessgadget', 'homegym', 'fitnesshack', 'fitnessproduct'],
  'car accessories': ['cargadget', 'caraccessories', 'carhack', 'carinterior', 'carproduct'],
  travel: ['travelgadget', 'travelhack', 'travelmusthave', 'travelessentials', 'travelproduct'],
  'cleaning & organization': ['cleaninghack', 'organizationhack', 'cleaningtiktok', 'declutter', 'cleaningproduct'],
  'garden & outdoor': ['gardenhack', 'gardengadget', 'outdoorliving', 'gardeningtips', 'gardenproduct'],
  'pain relief & comfort': ['painrelief', 'backpain', 'posturecorrector', 'sleepbetter', 'painproduct'],
  'kids & education': ['kidsgadget', 'educationaltoy', 'learningtoy', 'kidshack', 'kidsproduct'],
  'personal safety': ['safetygadget', 'personalsafety', 'selfdefense', 'carsafety', 'safetyproduct'],
};

function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? null;
}

async function callApifyActor(actorId: string, input: Record<string, unknown>, token: string, maxItems = 50): Promise<unknown[]> {
  const encodedId = actorId.includes('/') ? actorId.replace('/', '~') : actorId;

  // Step 1: start the run asynchronously (don't block waiting for it)
  const startUrl = `https://api.apify.com/v2/acts/${encodedId}/runs?token=${encodeURIComponent(token)}`;
  const startRes = await fetch(startUrl, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(input),
  });
  if (!startRes.ok) {
    const text = await startRes.text().catch(() => '');
    throw new Error(`Apify ${actorId} start failed ${startRes.status}: ${text.slice(0, 300)}`);
  }
  const startData = await startRes.json() as { data: { id: string; defaultDatasetId: string } };
  const runId = startData.data.id;
  const datasetId = startData.data.defaultDatasetId;

  // Step 2: poll until SUCCEEDED or FAILED (max 110 seconds)
  const deadline = Date.now() + 110_000;
  while (Date.now() < deadline) {
    await new Promise(r => setTimeout(r, 4000));
    const statusRes = await fetch(`https://api.apify.com/v2/actor-runs/${runId}?token=${encodeURIComponent(token)}`);
    if (!statusRes.ok) continue;
    const statusData = await statusRes.json() as { data: { status: string } };
    const status = statusData.data.status;
    if (status === 'SUCCEEDED') break;
    if (status === 'FAILED' || status === 'ABORTED' || status === 'TIMED-OUT') {
      throw new Error(`Apify ${actorId} run ${status}`);
    }
  }

  // Step 3: fetch dataset items
  const dataRes = await fetch(
    `https://api.apify.com/v2/datasets/${datasetId}/items?token=${encodeURIComponent(token)}&limit=${maxItems}&clean=true`
  );
  if (!dataRes.ok) {
    const text = await dataRes.text().catch(() => '');
    throw new Error(`Apify dataset fetch failed ${dataRes.status}: ${text.slice(0, 200)}`);
  }
  return await dataRes.json() as unknown[];
}

async function scrapeTikTokSearch(token: string, niche: string, maxItems: number) {
  // Use product-intent search terms, not generic niche hashtags
  const searchTerms = (NICHE_SEARCH_TERMS[niche] ?? NICHE_SEARCH_TERMS.all).slice(0, 5);

  const results: unknown[] = [];
  for (const term of searchTerms) {
    try {
      const items = await callApifyActor(ACTOR_IDS.tiktok_search, {
        searchQueries: [term],
        resultsPerPage: Math.min(maxItems, 20),
        shouldDownloadVideos: false,
        shouldDownloadCovers: false,
      }, token, Math.min(maxItems, 20));
      results.push(...items);
    } catch {
      // continue with other terms
    }
  }

  return results;
}

async function scrapeTikTokShop(token: string, niche: string, maxItems: number) {
  const keywords = NICHE_HASHTAGS[niche]?.slice(0, 3) ?? ['gadget', 'home', 'pet'];

  const results: unknown[] = [];
  for (const keyword of keywords) {
    try {
      const items = await callApifyActor(ACTOR_IDS.tiktok_shop, {
        searchQuery: keyword,
        maxItems: Math.min(maxItems, 30),
        country: 'US',
      }, token, Math.min(maxItems, 30));
      results.push(...items);
    } catch {
      // continue
    }
  }

  return results;
}

// ─── Meta Ad Library search terms (per niche) ─────────────────────
// These are phrases that actually appear in dropshipping ad copy —
// problem-first hooks, solution language, and ecommerce CTAs.
// Searching these via the official Graph API surfaces real ecommerce ads.
const META_AD_SEARCH_TERMS: Record<string, string[]> = {
  all: ['shop now free shipping', 'finally solved', 'tired of struggling', 'game changer you need', 'limited time offer'],
  'pet care': ['dog paw cleaner', 'pet hair remover', 'cat litter solution', 'dog grooming tool', 'pet mess finally solved'],
  'baby & new parents': ['baby monitor smart', 'newborn must have', 'baby sleep solution', 'diaper bag organizer', 'baby carrier free shipping'],
  'home gadgets': ['never clean again', 'home hack you need', 'finally a solution for', 'smart home gadget', 'home organizer game changer'],
  kitchen: ['kitchen gadget shop now', 'never struggle again kitchen', 'cooking hack you need', 'kitchen tool free shipping', 'meal prep easier'],
  'beauty & wellness': ['skincare routine game changer', 'finally clear skin', 'gua sha facial tool', 'led face mask shop now', 'beauty tool you need'],
  fitness: ['home gym equipment shop', 'workout from home finally', 'resistance band set', 'fitness tracker free shipping', 'never miss workout'],
  'car accessories': ['car organizer shop now', 'tired of messy car', 'car gadget you need', 'dash cam free shipping', 'car hack finally'],
  travel: ['travel organizer shop now', 'finally a travel solution', 'packing cube set free', 'travel hack you need', 'luggage organizer game changer'],
  'cleaning & organization': ['cleaning hack you need', 'finally clean house', 'organization solution shop', 'declutter game changer', 'never scrub again'],
  'garden & outdoor': ['garden tool shop now', 'outdoor gadget you need', 'plant care finally easy', 'lawn care solution', 'garden hack game changer'],
  'pain relief & comfort': ['back pain finally solved', 'posture corrector shop now', 'pain relief device free shipping', 'neck pain solution', 'never suffer again'],
  'kids & education': ['kids learning toy shop', 'educational toy free shipping', 'children activity set', 'stem toy you need', 'kids game changer'],
  'personal safety': ['personal alarm shop now', 'safety gadget you need', 'gps tracker free shipping', 'security camera home', 'safety solution finally'],
};

// ─── Meta Ads via Apify (scrapes public facebook.com/ads/library) ──
// The official Graph API requires ads_read which needs Meta Business Verification
// + App Review — a multi-day process. Apify scrapes the same public Ad Library
// website with residential proxies, so zero Meta permissions are needed.
async function scrapeMetaAds(apifyToken: string, niche: string, maxItems: number) {
  const searchTerms = (META_AD_SEARCH_TERMS[niche] ?? META_AD_SEARCH_TERMS.all).slice(0, 3);

  const startUrls = searchTerms.map(term => ({
    url: `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=US&is_targeted_country=false&media_type=all&q=${encodeURIComponent(term)}&search_type=keyword_unordered`,
  }));

  const items = await callApifyActor(ACTOR_IDS.meta_ads, {
    startUrls,
    maxItems: Math.min(maxItems * searchTerms.length, 75),
    proxyConfiguration: { useApifyProxy: true },
  }, apifyToken, Math.min(maxItems * searchTerms.length, 75));

  const results = items.map(item => {
    const a = item as Record<string, unknown>;
    const inputUrl = String(a.inputUrl ?? '');
    const matchedTerm = searchTerms.find(t => inputUrl.includes(encodeURIComponent(t))) ?? searchTerms[0];
    return { ...a, _searchTerm: matchedTerm };
  });

  // Count distinct advertisers per search term (3–8 = validated + not saturated)
  const advertisersByTerm = new Map<string, Set<string>>();
  for (const r of results) {
    const item = r as Record<string, string>;
    const term = item._searchTerm ?? '';
    const page = item.pageName ?? item.page_name ?? '';
    if (!advertisersByTerm.has(term)) advertisersByTerm.set(term, new Set());
    if (page) advertisersByTerm.get(term)!.add(page);
  }

  return results.map(r => {
    const item = r as Record<string, unknown>;
    const term = String(item._searchTerm ?? '');
    return { ...item, _advertiserCount: advertisersByTerm.get(term)?.size ?? 1 };
  });
}

async function scrapeInstagram(token: string, niche: string, maxItems: number) {
  const hashtags = NICHE_HASHTAGS[niche]?.slice(0, 2) ?? ['gadget', 'musthave'];

  const results: unknown[] = [];
  for (const tag of hashtags) {
    try {
      const items = await callApifyActor(ACTOR_IDS.instagram_reels, {
        hashtags: [tag],
        resultsType: 'posts',
        resultsLimit: Math.min(maxItems, 20),
      }, token, Math.min(maxItems, 20));
      results.push(...items);
    } catch {
      // continue
    }
  }

  return results;
}

interface ScrapedData {
  tiktok_search: unknown[];
  tiktok_shop: unknown[];
  meta_ads: unknown[];
  instagram_reels: unknown[];
  reddit: unknown[];
}

interface NormalizedCandidate {
  id: string;
  canonical_name: string;
  category: string;
  problem_solved: string;
  classification: 'test' | 'investigate' | 'watch' | 'reject';
  axes: { acceleration: string; independence: string; headroom: string; economics: string };
  first_seen: string;
  last_updated: string;
  sources_found: string[];
  tiktok_shop?: Record<string, unknown>;
  meta_ads?: Record<string, unknown>;
  tiktok_search?: Record<string, unknown>;
  reddit?: Record<string, unknown>;
  instagram?: Record<string, unknown>;
  mega_tag_saturation: number;
  failed_gates: string[];
  evidence_links: string[];
}

function normalizeTikTokVideo(item: Record<string, unknown>): Partial<NormalizedCandidate> | null {
  const text = String(item.text ?? '');
  const createTime = String(item.createTimeISO ?? item.createTime ?? '');
  const plays = Number(item.playCount ?? 0);
  const shares = Number(item.shareCount ?? 0);
  const comments = Number(item.commentCount ?? 0);
  const bookmarks = Number(item.collectCount ?? 0);

  if (!text || plays < 1000) return null;

  const thirtyDaysAgo = new Date();
  thirtyDaysAgo.setDate(thirtyDaysAgo.getDate() - 30);
  if (createTime && new Date(createTime) < thirtyDaysAgo) return null;

  const engagementRate = plays > 0 ? (shares + comments + bookmarks) / plays : 0;

  return {
    canonical_name: text.split(/[.!?\n#]/).filter(Boolean)[0]?.trim().slice(0, 80) || 'Unknown Product',
    category: 'tiktok-discovery',
    problem_solved: text.slice(0, 120),
    sources_found: ['tiktok_search'],
    tiktok_search: {
      independent_creators: 1,
      purchase_intent_ratio: engagementRate > 0.05 ? 0.2 : 0.05,
      top_creator_view_share: 1.0,
      plays,
      shares,
      comments,
      bookmarks,
      engagement_rate: engagementRate,
    },
    mega_tag_saturation: 0,
    failed_gates: [],
    evidence_links: [String(item.webVideoUrl ?? '')].filter(Boolean),
  };
}

function normalizeTikTokShopItem(item: Record<string, unknown>): Partial<NormalizedCandidate> | null {
  const title = String(item.title ?? item.productTitle ?? item.name ?? '');
  const price = Number(item.price ?? item.currentPrice ?? 0);
  const sold = Number(item.sold ?? item.salesCount ?? item.unitsSold ?? 0);
  const sellers = Number(item.sellerCount ?? 1);

  if (!title || price <= 0) return null;

  return {
    canonical_name: title.slice(0, 80),
    category: String(item.category ?? 'tiktok-shop'),
    problem_solved: title,
    sources_found: ['tiktok_shop'],
    tiktok_shop: {
      sold_per_day: sold > 0 ? Math.round(sold / 30) : 0,
      seller_count: sellers,
      listing_age_days: 30,
      acceleration: 1.0,
      price,
      total_sold: sold,
    },
    mega_tag_saturation: 0,
    failed_gates: [],
    evidence_links: [String(item.url ?? item.productUrl ?? '')].filter(Boolean),
  };
}

function normalizeMetaAd(item: Record<string, unknown>): Partial<NormalizedCandidate> | null {
  // apify/facebook-ads-scraper response structure:
  // top-level: pageName, startDate (unix seconds), adArchiveId, snapshot{}
  // snapshot.cards[]: { body, title, linkUrl }  OR  snapshot: { body{text}, title, linkUrl }
  const pageName = String(item.pageName ?? '');
  const adArchiveId = String(item.adArchiveId ?? '');

  const rawStart = item.startDate ?? item.startDateFormatted ?? '';
  let daysSinceStart = 0;
  if (rawStart) {
    const ms = typeof rawStart === 'number'
      ? rawStart * 1000
      : new Date(String(rawStart)).getTime();
    if (!isNaN(ms)) daysSinceStart = Math.floor((Date.now() - ms) / 86400000);
  }

  const snapshot = (item.snapshot ?? {}) as Record<string, unknown>;
  const cards = (snapshot.cards as Record<string, unknown>[] | undefined) ?? [];
  const firstCard = cards[0] ?? snapshot;
  const rawBody = (firstCard.body as Record<string, unknown> | string | undefined);
  const adBody = typeof rawBody === 'string' ? rawBody
    : typeof rawBody === 'object' && rawBody ? String((rawBody as Record<string, unknown>).text ?? '') : '';
  const adTitle = String(firstCard.title ?? pageName);
  const linkUrl = String(firstCard.linkUrl ?? snapshot.linkUrl ?? '');

  if (!pageName && !adTitle) return null;

  const advertiserCount = Number(item._advertiserCount ?? 1);
  const failedGates: string[] = [];
  if (daysSinceStart < 7) failedGates.push('Ad under 7 days (unproven)');
  if (advertiserCount > 25) failedGates.push('25+ advertisers (saturated)');

  return {
    canonical_name: (adTitle || pageName).slice(0, 80),
    category: 'meta-ad-discovery',
    problem_solved: (adBody || adTitle).slice(0, 120),
    sources_found: ['meta_ads'],
    meta_ads: {
      advertiser_count: advertiserCount,
      longest_running_days: daysSinceStart,
      creative_hooks: 1,
      landing_url: linkUrl,
      page_name: pageName,
    },
    mega_tag_saturation: advertiserCount > 20 ? Math.min(1, (advertiserCount - 20) / 30) : 0,
    failed_gates: failedGates,
    evidence_links: [adArchiveId ? `https://www.facebook.com/ads/library/?id=${adArchiveId}` : ''].filter(Boolean),
  };
}

function normalizeInstagramReel(item: Record<string, unknown>): Partial<NormalizedCandidate> | null {
  const caption = String(item.caption ?? '');
  const likes = Number(item.likesCount ?? item.likes ?? 0);
  const comments = Number(item.commentsCount ?? item.comments ?? 0);
  const views = Number(item.videoViewCount ?? item.videoPlayCount ?? item.views ?? 0);
  const timestamp = String(item.timestamp ?? item.takenAtTimestamp ?? '');

  if (!caption || views < 500) return null;

  const sevenDaysAgo = new Date();
  sevenDaysAgo.setDate(sevenDaysAgo.getDate() - 7);
  if (timestamp) {
    const ts = typeof timestamp === 'string' && timestamp.length < 12 ? new Date(Number(timestamp) * 1000) : new Date(timestamp);
    if (ts < sevenDaysAgo) {
      // Still include but mark as older
    }
  }

  return {
    canonical_name: caption.split(/[.!?\n#]/).filter(Boolean)[0]?.trim().slice(0, 80) || 'Instagram Product',
    category: 'instagram-discovery',
    problem_solved: caption.slice(0, 120),
    sources_found: ['instagram_reels'],
    instagram: {
      reels_7d: 1,
      independent_creators: 1,
      likes,
      comments,
      views,
    },
    mega_tag_saturation: 0,
    failed_gates: [],
    evidence_links: [String(item.url ?? item.shortCode ? `https://www.instagram.com/reel/${item.shortCode}/` : '')].filter(Boolean),
  };
}

function classifyCandidate(c: NormalizedCandidate): NormalizedCandidate {
  const axes = { acceleration: 'low', independence: 'low', headroom: 'medium', economics: 'medium' };

  if (c.tiktok_search) {
    const ts = c.tiktok_search as Record<string, number>;
    if (ts.engagement_rate > 0.08) axes.acceleration = 'high';
    else if (ts.engagement_rate > 0.04) axes.acceleration = 'medium';
    if (ts.independent_creators >= 5) axes.independence = 'high';
    else if (ts.independent_creators >= 3) axes.independence = 'medium';
  }

  if (c.tiktok_shop) {
    const shop = c.tiktok_shop as Record<string, number>;
    if (shop.sold_per_day > 20) axes.acceleration = 'high';
    if (shop.seller_count <= 3) axes.headroom = 'high';
    else if (shop.seller_count <= 10) axes.headroom = 'medium';
    else if (shop.seller_count <= 24) axes.headroom = 'low';
    else { axes.headroom = 'low'; c.failed_gates.push('25+ sellers (saturated)'); }
  }

  if (c.meta_ads) {
    const meta = c.meta_ads as Record<string, number>;
    if (meta.longest_running_days >= 14) axes.acceleration = 'high';
    if (meta.advertiser_count >= 3 && meta.advertiser_count <= 8) axes.independence = 'high';
    else if (meta.advertiser_count > 25) { axes.headroom = 'low'; c.failed_gates.push('25+ advertisers'); }
  }

  c.axes = axes as NormalizedCandidate['axes'];

  const allHigh = Object.values(axes).every(v => v === 'high' || v === 'medium');
  const hasLow = Object.values(axes).some(v => v === 'low');
  const hasNeg = Object.values(axes).some(v => v === 'negative');

  if (c.failed_gates.length > 0 || hasNeg) {
    c.classification = 'reject';
  } else if (allHigh && c.sources_found.length >= 2) {
    c.classification = 'test';
  } else if (!hasLow) {
    c.classification = 'investigate';
  } else {
    c.classification = 'watch';
  }

  return c;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json() as { sources: string[]; niche: string; market: string };
  const { sources, niche } = body;

  const apifyToken = getSetting('apify_api_token');
  if (!apifyToken) {
    return NextResponse.json({ error: 'Apify API token not configured. Go to Settings to add it.' }, { status: 400 });
  }


  const nicheKey = niche === 'all' ? 'all' : niche.toLowerCase();
  const maxItemsPerSource = 30;

  const scraped: ScrapedData = {
    tiktok_search: [],
    tiktok_shop: [],
    meta_ads: [],
    instagram_reels: [],
    reddit: [],
  };

  const errors: Record<string, string> = {};

  const tasks: Promise<void>[] = [];

  if (sources.includes('tiktok_search')) {
    tasks.push(
      scrapeTikTokSearch(apifyToken!, nicheKey, maxItemsPerSource)
        .then(items => { scraped.tiktok_search = items; })
        .catch(e => { errors.tiktok_search = (e as Error).message; })
    );
  }

  if (sources.includes('tiktok_shop')) {
    tasks.push(
      scrapeTikTokShop(apifyToken!, nicheKey, maxItemsPerSource)
        .then(items => { scraped.tiktok_shop = items; })
        .catch(e => { errors.tiktok_shop = (e as Error).message; })
    );
  }

  if (sources.includes('meta_ads')) {
    tasks.push(
      scrapeMetaAds(apifyToken, nicheKey, maxItemsPerSource)
        .then(items => { scraped.meta_ads = items; })
        .catch(e => { errors.meta_ads = (e as Error).message; })
    );
  }

  if (sources.includes('instagram_reels')) {
    tasks.push(
      scrapeInstagram(apifyToken!, nicheKey, maxItemsPerSource)
        .then(items => { scraped.instagram_reels = items; })
        .catch(e => { errors.instagram_reels = (e as Error).message; })
    );
  }

  await Promise.all(tasks);

  const candidates: NormalizedCandidate[] = [];
  const now = new Date().toISOString();

  for (const item of scraped.tiktok_search) {
    const n = normalizeTikTokVideo(item as Record<string, unknown>);
    if (n) {
      candidates.push({
        id: `tt_${candidates.length}_${Date.now()}`,
        classification: 'watch',
        axes: { acceleration: 'low', independence: 'low', headroom: 'medium', economics: 'medium' },
        first_seen: now,
        last_updated: now,
        mega_tag_saturation: 0,
        failed_gates: [],
        evidence_links: [],
        canonical_name: '',
        category: '',
        problem_solved: '',
        sources_found: [],
        ...n,
      });
    }
  }

  for (const item of scraped.tiktok_shop) {
    const n = normalizeTikTokShopItem(item as Record<string, unknown>);
    if (n) {
      candidates.push({
        id: `ts_${candidates.length}_${Date.now()}`,
        classification: 'watch',
        axes: { acceleration: 'low', independence: 'low', headroom: 'medium', economics: 'medium' },
        first_seen: now,
        last_updated: now,
        mega_tag_saturation: 0,
        failed_gates: [],
        evidence_links: [],
        canonical_name: '',
        category: '',
        problem_solved: '',
        sources_found: [],
        ...n,
      });
    }
  }

  for (const item of scraped.meta_ads) {
    const n = normalizeMetaAd(item as Record<string, unknown>);
    if (n) {
      candidates.push({
        id: `ma_${candidates.length}_${Date.now()}`,
        classification: 'watch',
        axes: { acceleration: 'low', independence: 'low', headroom: 'medium', economics: 'medium' },
        first_seen: now,
        last_updated: now,
        mega_tag_saturation: 0,
        failed_gates: [],
        evidence_links: [],
        canonical_name: '',
        category: '',
        problem_solved: '',
        sources_found: [],
        ...n,
      });
    }
  }

  for (const item of scraped.instagram_reels) {
    const n = normalizeInstagramReel(item as Record<string, unknown>);
    if (n) {
      candidates.push({
        id: `ig_${candidates.length}_${Date.now()}`,
        classification: 'watch',
        axes: { acceleration: 'low', independence: 'low', headroom: 'medium', economics: 'medium' },
        first_seen: now,
        last_updated: now,
        mega_tag_saturation: 0,
        failed_gates: [],
        evidence_links: [],
        canonical_name: '',
        category: '',
        problem_solved: '',
        sources_found: [],
        ...n,
      });
    }
  }

  const classified = candidates.map(classifyCandidate);

  classified.sort((a, b) => {
    const order: Record<string, number> = { test: 0, investigate: 1, watch: 2, reject: 3 };
    return (order[a.classification] ?? 9) - (order[b.classification] ?? 9);
  });

  const upsert = db.prepare(`
    INSERT OR REPLACE INTO niche_candidates
    (id, canonical_name, category, problem_solved, classification, axes_json, sources_json, metrics_json, mega_tag_sat, failed_gates, first_seen, last_updated)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `);

  const insertObs = db.prepare(`
    INSERT INTO niche_observations (candidate_id, source, source_url, raw_json, observed_at)
    VALUES (?, ?, ?, ?, ?)
  `);

  const tx = db.transaction((items: NormalizedCandidate[]) => {
    for (const c of items) {
      upsert.run(
        c.id, c.canonical_name, c.category, c.problem_solved, c.classification,
        JSON.stringify(c.axes), JSON.stringify(c.sources_found),
        JSON.stringify({ tiktok_shop: c.tiktok_shop, meta_ads: c.meta_ads, tiktok_search: c.tiktok_search, reddit: c.reddit, instagram: c.instagram }),
        c.mega_tag_saturation, JSON.stringify(c.failed_gates), c.first_seen, c.last_updated,
      );
      for (const link of c.evidence_links) {
        const source = c.sources_found[0] ?? 'unknown';
        insertObs.run(c.id, source, link, '{}', now);
      }
    }
  });

  tx(classified);

  // ─── Build raw TikTok video objects ───────────────────────────
  interface RawVideo {
    id: string; webVideoUrl: string; coverUrl: string; text: string;
    createTimeISO: string; authorName: string; authorAvatar: string;
    authorNickname: string; authorUniqueId: string;
    playCount: number; diggCount: number; shareCount: number;
    commentCount: number; collectCount: number; duration: number;
    musicName: string; musicAuthor: string;
    hashtags: string[];
    engagement: number;
    productRelevance: number;
    signal: string;
  }

  const ninetyDaysAgo = new Date(Date.now() - 90 * 24 * 60 * 60 * 1000);

  const rawTikTokVideos: RawVideo[] = scraped.tiktok_search
    .map((item) => {
      const v = item as Record<string, unknown>;
      const authorMeta = (v.authorMeta ?? {}) as Record<string, unknown>;
      const videoMeta = (v.videoMeta ?? {}) as Record<string, unknown>;
      const musicMeta = (v.musicMeta ?? {}) as Record<string, unknown>;

      const plays = Number(v.playCount ?? 0);
      const shares = Number(v.shareCount ?? 0);
      const comments = Number(v.commentCount ?? 0);
      const bookmarks = Number(v.collectCount ?? 0);
      const diggs = Number(v.diggCount ?? 0);
      const engagement = plays > 0 ? (diggs + comments + shares + bookmarks) / plays : 0;

      const rawTags = (v.hashtags as unknown[]) ?? [];
      const hashtags: string[] = rawTags.map(t =>
        typeof t === 'string' ? t.toLowerCase() : String((t as Record<string, unknown>).name ?? '').toLowerCase()
      ).filter(Boolean);

      // Parse the date — actor may give ISO string or Unix timestamp (seconds)
      const rawTs = v.createTimeISO ?? v.createTime ?? '';
      let createTimeISO: string;
      if (typeof rawTs === 'number' || (typeof rawTs === 'string' && /^\d{9,10}$/.test(rawTs))) {
        createTimeISO = new Date(Number(rawTs) * 1000).toISOString();
      } else {
        createTimeISO = String(rawTs);
      }

      // Product relevance score: is this video actually about a buyable product?
      const productRelevance = scoreProductRelevance(String(v.text ?? ''), hashtags);

      // Signal requires BOTH product relevance AND engagement thresholds.
      // A viral meme with 5M views but productRelevance < 0 → reject.
      // A genuine product demo with 80K views and good engagement → investigate.
      let signal: string;
      if (productRelevance < 0) {
        signal = 'reject'; // definitely not a product video
      } else if (productRelevance >= 20 && engagement >= 0.08 && plays >= 30000) {
        signal = 'test';
      } else if (productRelevance >= 20 && engagement >= 0.04 && plays >= 5000) {
        signal = 'investigate';
      } else if (productRelevance >= 0 && plays >= 1000) {
        signal = 'watch';
      } else {
        signal = 'reject';
      }

      return {
        id: String(v.id ?? v.videoId ?? Math.random()),
        webVideoUrl: String(v.webVideoUrl ?? ''),
        coverUrl: String(
          videoMeta.coverUrl ?? videoMeta.thumbnail ??
          (v.covers as unknown[])?.[0] ?? v.cover ?? v.thumbnail ??
          authorMeta.avatar ?? ''
        ),
        text: String(v.text ?? ''),
        createTimeISO,
        authorName: String(authorMeta.name ?? 'Unknown'),
        authorAvatar: String(authorMeta.avatar ?? ''),
        authorNickname: String(authorMeta.nickName ?? authorMeta.name ?? ''),
        authorUniqueId: String(authorMeta.uniqueId ?? authorMeta.id ?? ''),
        playCount: plays, diggCount: diggs, shareCount: shares,
        commentCount: comments, collectCount: bookmarks,
        duration: Number(videoMeta.duration ?? 0),
        musicName: String(musicMeta.musicName ?? ''),
        musicAuthor: String(musicMeta.musicAuthor ?? ''),
        hashtags,
        engagement,
        productRelevance,
        signal,
      };
    })
    // Drop anything older than 90 days
    .filter(v => {
      if (!v.createTimeISO) return true; // keep if no date
      const d = new Date(v.createTimeISO);
      return !isNaN(d.getTime()) ? d >= ninetyDaysAgo : true;
    })
    // Newest first
    .sort((a, b) => {
      const da = a.createTimeISO ? new Date(a.createTimeISO).getTime() : 0;
      const db2 = b.createTimeISO ? new Date(b.createTimeISO).getTime() : 0;
      return db2 - da;
    });

  // ─── Clustering ────────────────────────────────────────────────
  // Generic TikTok noise hashtags — ignored for clustering
  const NOISE = new Set([
    'fyp','foryou','foryoupage','viral','trending','tiktok','reels',
    'video','funny','explore','follow','like','share','comment','love',
    'fun','amazing','cool','omg','wow','fy','fypシ','parati',
    'amazon','musthave','shopping','sale','discount','deal','buy','shop',
    'haul','review','unboxing','tiktokmademebuyit',
    'life','lifestyle','daily','routine','tips','hack','hacks','diy',
    'howto','tutorial','ad','sponsored','collab',
  ]);

  // Build inverted index: productHashtag -> videoId[]
  const tagIndex = new Map<string, string[]>();
  for (const v of rawTikTokVideos) {
    for (const tag of v.hashtags) {
      if (NOISE.has(tag) || tag.length < 3) continue;
      if (!tagIndex.has(tag)) tagIndex.set(tag, []);
      tagIndex.get(tag)!.push(v.id);
    }
  }

  // Tags that appear in ≥2 videos are product signals
  const productTags = [...tagIndex.entries()]
    .filter(([, ids]) => ids.length >= 2)
    .sort((a, b) => b[1].length - a[1].length);

  interface ProductCluster {
    id: string;
    tag: string | null;
    videoIds: string[];
    uniqueAuthors: number;
    totalPlays: number;
    avgEngagement: number;
    bestEngagement: number;
    signal: string;
    clusterScore: number;
  }

  const assignedVideos = new Set<string>();
  const clusters: ProductCluster[] = [];

  for (const [tag, videoIds] of productTags) {
    const unassigned = videoIds.filter(id => !assignedVideos.has(id));
    if (unassigned.length < 2) continue;

    const clusterVids = unassigned.map(id => rawTikTokVideos.find(v => v.id === id)!).filter(Boolean);
    const uniqueAuthors = new Set(clusterVids.map(v => v.authorUniqueId || v.authorName)).size;
    const totalPlays = clusterVids.reduce((s, v) => s + v.playCount, 0);
    const avgEngagement = clusterVids.reduce((s, v) => s + v.engagement, 0) / clusterVids.length;
    const bestEngagement = Math.max(...clusterVids.map(v => v.engagement));

    // Signal: creator independence is the primary axis
    let signal: string;
    if (uniqueAuthors >= 3 && avgEngagement >= 0.08) signal = 'test';
    else if (uniqueAuthors >= 2 && avgEngagement >= 0.05) signal = 'investigate';
    else if (uniqueAuthors >= 2) signal = 'watch';
    else signal = 'reject';

    // Score = creator_count^2 * avg_engagement * log(totalPlays+1)
    const clusterScore = (uniqueAuthors ** 2) * avgEngagement * Math.log(totalPlays + 1);

    clusters.push({ id: `cluster_${tag}`, tag, videoIds: unassigned, uniqueAuthors, totalPlays, avgEngagement, bestEngagement, signal, clusterScore });
    unassigned.forEach(id => assignedVideos.add(id));
  }

  // Unclustered videos get solo entries
  for (const v of rawTikTokVideos) {
    if (!assignedVideos.has(v.id)) {
      clusters.push({
        id: `solo_${v.id}`, tag: null, videoIds: [v.id],
        uniqueAuthors: 1, totalPlays: v.playCount, avgEngagement: v.engagement,
        bestEngagement: v.engagement, signal: v.signal,
        clusterScore: v.engagement * Math.log(v.playCount + 1),
      });
    }
  }

  // Sort: by signal tier first, then clusterScore
  const TIER: Record<string, number> = { test: 0, investigate: 1, watch: 2, reject: 3 };
  clusters.sort((a, b) => {
    const td = (TIER[a.signal] ?? 9) - (TIER[b.signal] ?? 9);
    return td !== 0 ? td : b.clusterScore - a.clusterScore;
  });

  const videoMap = new Map(rawTikTokVideos.map(v => [v.id, v]));

  const tiktokClusters = clusters.map(c => ({
    ...c,
    videos: c.videoIds.map(id => videoMap.get(id)).filter(Boolean),
  }));

  const responseStats = {
    tiktok_search: rawTikTokVideos.length, // post-filter count
    tiktok_shop: scraped.tiktok_shop.length,
    meta_ads: scraped.meta_ads.length,
    instagram_reels: scraped.instagram_reels.length,
    total_raw: scraped.tiktok_search.length + scraped.tiktok_shop.length + scraped.meta_ads.length + scraped.instagram_reels.length,
    total_candidates: classified.length,
    test: classified.filter(c => c.classification === 'test').length,
    investigate: classified.filter(c => c.classification === 'investigate').length,
    watch: classified.filter(c => c.classification === 'watch').length,
    reject: classified.filter(c => c.classification === 'reject').length,
  };

  // ─── Persist session to SQLite (survives page refresh, no re-cost) ───
  try {
    db.prepare(`
      INSERT INTO niche_scrape_sessions (niche, sources, video_count, cluster_count, data_json)
      VALUES (?, ?, ?, ?, ?)
    `).run(
      nicheKey,
      JSON.stringify(sources),
      rawTikTokVideos.length,
      tiktokClusters.filter(c => c.tag).length,
      JSON.stringify({ tiktok_videos: rawTikTokVideos, tiktok_clusters: tiktokClusters, stats: responseStats }),
    );
    // Keep only the 20 most recent sessions to avoid unbounded growth
    db.prepare(`
      DELETE FROM niche_scrape_sessions
      WHERE id NOT IN (SELECT id FROM niche_scrape_sessions ORDER BY id DESC LIMIT 20)
    `).run();
  } catch {
    // Non-fatal — scrape result is still returned even if save fails
  }

  return NextResponse.json({
    candidates: classified,
    tiktok_videos: rawTikTokVideos,
    tiktok_clusters: tiktokClusters,
    stats: responseStats,
    errors: Object.keys(errors).length > 0 ? errors : undefined,
  });
}
