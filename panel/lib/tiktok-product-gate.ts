/* Product-first qualification for TikTok discovery.
 *
 * Popularity is deliberately absent from every confidence calculation in
 * this module. Views rank an already-qualified product; they never prove
 * that a video contains one. Keep this file pure so the gate is testable
 * without Apify, Claude, or the database. */

export interface ProductGateVideo {
  text: string;
  hashtags: string[];
  cover: string;
  playCount: number;
  authorName: string;
}

export interface TextProductEvidence {
  prefilterPassed: boolean;
  canonicalName: string;
  textConfidence: number;
  signals: string[];
  rejectionReason: string | null;
  hasBroadProductSignal: boolean;
}

export interface ProductVisionEvidence {
  isPhysicalProduct: boolean;
  isSingleProduct: boolean;
  productVisible: boolean;
  demonstrationVisible: boolean;
  canonicalName: string;
  category: string;
  function: string;
  problemSolved: string;
  confidence: number;
}

export interface CombinedProductEvidence extends ProductVisionEvidence {
  qualified: boolean;
  confidence: number;
  signals: string[];
  rejectionReason: string | null;
}

const PRODUCT_PHRASES = [
  'spinning dish brush', 'dish brush', 'soap dispenser brush',
  'electric food chopper', 'mini food chopper', 'food chopper',
  'dog water bottle', 'pet water bottle', 'water bottle',
  'floor scrubber brush', 'floor scrubber', 'scrub brush', 'spin scrubber',
  'meatball maker', 'egg spinner', 'deep fryer pot', 'fryer pot',
  'garlic grater plate', 'garlic mincer', 'garlic press', 'ginger mincer',
  'dog carrier backpack', 'dog backpack', 'pet backpack',
  'flying bird toy', 'cat toy', 'pet toy',
  'serum comb', 'electric comb', 'pet water fountain', 'water fountain',
  'bag heat sealer', 'bag sealer', 'heat sealer',
  'cheese grater', 'vegetable grater', 'rotary grater',
  'fruit washing machine', 'ear cleaner', 'shower head',
  'pressure cooker', 'pasta maker', 'portable blender', 'lint remover',
  'hair remover', 'pet feeder', 'car air freshener', 'car sunshade',
  'flying insect fan trap', 'insect fan trap', 'mosquito trap', 'bug trap',
  'electric scrubber', 'power scrubber', 'scrubber',
  'floral nightgown', 'red floral nightgown', 'nightgown', 'sleep dress',
  'curly wig', 'front wig', 'short wig', 'wig',
  'razor cartridge', 'razor cartridges', 'phone case', 'pendant lamp',
  'jellyfish lamp', 'lung health device', 'texture powder', 'hair clay',
].sort((a, b) => b.length - a.length);

const CONCRETE_NOUNS = new Set([
  'brush', 'chopper', 'bottle', 'scrubber', 'maker', 'spinner', 'fryer',
  'pot', 'grater', 'mincer', 'press', 'backpack', 'carrier', 'toy', 'comb',
  'fountain', 'sealer', 'cleaner', 'blender', 'remover', 'feeder', 'sunshade',
  'dispenser', 'collar', 'cooker', 'processor', 'slicer', 'roller', 'vacuum',
  'lamp', 'rack', 'organizer', 'mop', 'squeegee', 'showerhead', 'trap',
  'nightgown', 'dress', 'wig', 'cartridge', 'case', 'pendant', 'powder',
  'clay', 'deodorant', 'blush',
]);

const BROAD_PRODUCT_WORDS = /\b(product|gadget|tool|device|amazon\s+find|tiktok\s*shop|shop\s+now)\b/i;
const COMMERCE_WORDS = /\b(shop\s+now|get\s+yours|order\s+now|buy\s+it|link\s+in\s+(?:my\s+)?bio|amazon\s+find|tiktok\s*shop|limited\s+offer|sale)\b/i;
const DEMO_WORDS = /\b(removes?|cleans?|chops?|cuts?|spins?|scrubs?|dispenses?|mixes?|grates?|presses?|carries?|holds?|saves?|makes?|works?|use|using|before|after|say goodbye|no more|in seconds?)\b/i;
const MULTI_PRODUCT_WORDS = /\b(top\s*\d+|must\s*haves|haul|collection|products?\s+(?:i|you)\s+(?:love|need|bought)|which one are you buying|favorites?)\b/i;
const NON_PRODUCT_CONTEXT = /\b(routine|storytime|motivation|dance|prank|recipe only|tutorial only|day in my life|grwm)\b/i;
const MODIFIERS = ['mini', 'usb', 'electric', 'portable', 'rechargeable', 'automatic', 'rotary', 'spinning', 'reflective', 'wireless', '3 in 1', '2 in 1', 'long handle'];

function normalise(raw: string): string {
  return raw
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .replace(/[‐‑‒–—]/g, '-')
    .replace(/[^a-z0-9\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function titleCase(value: string): string {
  return value.replace(/\b\w/g, c => c.toUpperCase());
}

function hasTokenPhrase(text: string, words: string[], phrase: string): boolean {
  return phrase.includes(' ') ? text.includes(phrase) : words.includes(phrase);
}

function concretePhrase(text: string): string {
  const compact = text.replace(/\s+/g, '');
  const words = text.split(' ');
  const known = PRODUCT_PHRASES.find(phrase => phrase.includes(' ')
    ? text.includes(phrase) || compact.includes(phrase.replace(/\s+/g, ''))
    : words.includes(phrase));
  if (known) {
    const modifiers = MODIFIERS.filter(m => hasTokenPhrase(text, words, m) && !known.includes(m)).slice(0, 2);
    return titleCase([...modifiers, known].join(' '));
  }

  for (let i = 0; i < words.length; i++) {
    if (!CONCRETE_NOUNS.has(words[i])) continue;
    const start = Math.max(0, i - 2);
    const phrase = words.slice(start, i + 1).filter(Boolean).join(' ');
    if (phrase.length >= 5) return titleCase(phrase);
  }
  return '';
}

function hasProductHashtag(hashtags: string[]): boolean {
  return hashtags.some(tag => {
    const clean = normalise(tag.replace(/^#/, ''));
    return PRODUCT_PHRASES.some(p => clean.includes(p.replace(/\s/g, ''))) ||
      [...CONCRETE_NOUNS].some(noun => clean.includes(noun.replace(/\s/g, '')));
  });
}

export function assessTextProductEvidence(video: ProductGateVideo): TextProductEvidence {
  const combined = normalise(`${video.text} ${video.hashtags.join(' ')}`);
  const broad = BROAD_PRODUCT_WORDS.test(combined) || hasProductHashtag(video.hashtags);
  const canonicalName = concretePhrase(combined);

  /* "must haves" is also a generic hashtag on single-product videos.
     Only hard-reject list language when no concrete SKU identity is
     present; multimodal isSingleProduct remains the final authority. */
  if (MULTI_PRODUCT_WORDS.test(combined) && !canonicalName) {
    return {
      prefilterPassed: false, canonicalName: '', textConfidence: 0,
      signals: [], rejectionReason: 'Multiple products or list/haul content',
      hasBroadProductSignal: broad,
    };
  }

  if (!canonicalName) {
    return {
      prefilterPassed: false, canonicalName: '', textConfidence: broad ? 15 : 0,
      signals: broad ? ['broad-product-language'] : [],
      rejectionReason: 'No concrete physical product identified',
      hasBroadProductSignal: broad,
    };
  }

  const signals = ['concrete-product'];
  let confidence = 40;
  if (canonicalName.split(' ').length >= 2) confidence += 10;
  if (DEMO_WORDS.test(combined)) { confidence += 15; signals.push('demonstration'); }
  if (COMMERCE_WORDS.test(combined)) { confidence += 15; signals.push('commerce-intent'); }
  if (hasProductHashtag(video.hashtags)) { confidence += 10; signals.push('product-hashtag'); }
  if (video.cover) { confidence += 5; signals.push('visual-available'); }
  if (NON_PRODUCT_CONTEXT.test(combined) && !DEMO_WORDS.test(combined)) confidence -= 25;

  confidence = Math.max(0, Math.min(100, confidence));
  return {
    prefilterPassed: confidence >= 40,
    canonicalName,
    textConfidence: confidence,
    signals,
    rejectionReason: confidence >= 40 ? null : 'Insufficient product evidence',
    hasBroadProductSignal: true,
  };
}

export function combineProductEvidence(
  text: TextProductEvidence,
  vision: ProductVisionEvidence | null,
): CombinedProductEvidence {
  if (vision && (!vision.isPhysicalProduct || !vision.isSingleProduct || !vision.productVisible)) {
    return {
      ...vision,
      canonicalName: '', confidence: 0, qualified: false,
      signals: text.signals,
      rejectionReason: 'Not a single physical product',
    };
  }

  if (vision) {
    /* Vision can identify a product even when the caption is only "link in
       bio". Text remains corroboration, but must not veto clear visual
       proof, so the model carries the larger share. */
    const confidence = Math.round(text.textConfidence * 0.20 + vision.confidence * 0.80);
    const canonicalName = vision.canonicalName.trim() || text.canonicalName;
    const qualified = Boolean(canonicalName) && confidence >= 70;
    return {
      ...vision,
      canonicalName,
      confidence,
      qualified,
      signals: [...text.signals, 'vision-confirmed', ...(vision.demonstrationVisible ? ['visual-demonstration'] : [])],
      rejectionReason: qualified ? null : 'Product confidence below 70%',
    };
  }

  const qualified = text.prefilterPassed && Boolean(text.canonicalName) && text.textConfidence >= 70;
  return {
    isPhysicalProduct: qualified,
    isSingleProduct: qualified,
    productVisible: false,
    demonstrationVisible: false,
    canonicalName: text.canonicalName,
    category: '', function: '', problemSolved: '',
    confidence: text.textConfidence,
    qualified,
    signals: text.signals,
    rejectionReason: qualified ? null : text.rejectionReason ?? 'Vision confirmation required',
  };
}

export interface TikTokQualificationSummaryInput {
  totalVideosScraped: number;
  productQualifiedVideos: number;
  productsFound: number;
  rejected: {
    notPhysicalProduct: number;
    multipleProducts: number;
    lowProductConfidence: number;
    visionUnavailable: number;
  };
}

export function formatTikTokQualificationSummary(stats: TikTokQualificationSummaryInput): string {
  const r = stats.rejected;
  return [
    `TikTok scraped ${stats.totalVideosScraped} videos but found no qualifying product clusters.`,
    `${stats.productQualifiedVideos} videos passed the product gate.`,
    `${r.notPhysicalProduct} were not single physical products,`,
    `${r.multipleProducts} were lists or multi-product videos,`,
    `${r.lowProductConfidence} below product confidence,`,
    `${r.visionUnavailable} could not be visually verified.`,
  ].join(' ');
}

export function selectVisionCandidates<T extends ProductGateVideo>(videos: T[], limit: number): T[] {
  return videos
    .map(video => ({ video, evidence: assessTextProductEvidence(video) }))
    .filter(row => row.evidence.prefilterPassed || row.evidence.hasBroadProductSignal)
    .sort((a, b) => b.evidence.textConfidence - a.evidence.textConfidence)
    .slice(0, Math.max(0, limit))
    .map(row => row.video);
}
