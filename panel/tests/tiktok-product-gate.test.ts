import test from 'node:test';
import assert from 'node:assert/strict';
import {
  assessTextProductEvidence,
  combineProductEvidence,
  selectVisionCandidates,
  formatTikTokQualificationSummary,
  type ProductVisionEvidence,
} from '../lib/tiktok-product-gate.ts';

const video = (overrides: Partial<{
  text: string;
  hashtags: string[];
  cover: string;
  playCount: number;
  authorName: string;
}> = {}) => ({
  text: '',
  hashtags: [],
  cover: 'https://cdn.example/cover.jpg',
  playCount: 0,
  authorName: 'creator',
  ...overrides,
});

test('rejects a highly viewed lifestyle video before popularity can score it', () => {
  const result = assessTextProductEvidence(video({
    text: 'My everything shower routine changed my life',
    hashtags: ['fyp', 'selfcare', 'routine', 'viral'],
    playCount: 20_000_000,
  }));

  assert.equal(result.prefilterPassed, false);
  assert.equal(result.canonicalName, '');
  assert.match(result.rejectionReason ?? '', /no concrete physical product/i);
});

test('rejects list and haul videos that contain several products', () => {
  const result = assessTextProductEvidence(video({
    text: 'My top 10 cleaning tools and Amazon must haves',
    hashtags: ['amazonfinds', 'cleaningtools'],
  }));

  assert.equal(result.prefilterPassed, false);
  assert.match(result.rejectionReason ?? '', /multiple products/i);
});

test('does not reject one concrete product because a generic must-haves hashtag is present', () => {
  const result = assessTextProductEvidence(video({
    text: 'This cheese grater works perfectly',
    hashtags: ['cheesegrater', 'musthaves', 'tiktokshop'],
  }));

  assert.equal(result.prefilterPassed, true);
  assert.match(result.canonicalName, /cheese grater/i);
});

test('extracts a canonical identity from a concrete product demonstration', () => {
  const result = assessTextProductEvidence(video({
    text: 'Say goodbye to hand scrubbing. 360 spinning dish brush with soap dispenser and long handle. Get yours now.',
    hashtags: ['spinbrush', 'soapdispenser', 'kitchengadget', 'tiktokmademebuyit'],
  }));

  assert.equal(result.prefilterPassed, true);
  assert.match(result.canonicalName, /dish brush/i);
  assert.ok(result.textConfidence >= 60);
  assert.ok(result.signals.includes('concrete-product'));
  assert.ok(result.signals.includes('demonstration'));
  assert.ok(result.signals.includes('commerce-intent'));
});

test('recognizes product phrases seen in live TikTok search results', () => {
  const trap = assessTextProductEvidence(video({
    text: 'POV: You finally found a way to stop mosquitoes from taking over your room. This Flying Insect Fan Trap quietly attracts and traps bugs while you sleep. Shop here.',
    hashtags: ['mosquitotrap', 'bugfreehome', 'homegadgets', 'amazonfinds'],
  }));
  const scrubber = assessTextProductEvidence(video({
    text: 'LINK IN BIO',
    hashtags: ['tiktokmademebuyit', 'viralproducts', 'electricscrubber', 'cleantok'],
  }));
  const nightgown = assessTextProductEvidence(video({
    text: 'POV: You Found the Prettiest Red Floral Nightgown. This floral nightgown is giving the sweetest feminine vibes with ruffle straps and a flowy silhouette.',
    hashtags: ['floralnightgown', 'redfloralnightgown', 'sleepdress', 'womenssleepwear'],
  }));

  assert.equal(trap.prefilterPassed, true);
  assert.match(trap.canonicalName, /insect fan trap|mosquito trap/i);
  assert.equal(scrubber.prefilterPassed, true);
  assert.match(scrubber.canonicalName, /scrubber/i);
  assert.equal(nightgown.prefilterPassed, true);
  assert.match(nightgown.canonicalName, /nightgown/i);
  assert.doesNotMatch(nightgown.canonicalName, /mini/i);
});

test('does not compact-match one-word products across normal words', () => {
  const result = assessTextProductEvidence(video({
    text: 'Now I get it 😭🪼 #jellyfish #roomdecor #aesthetic #lamp #tiktokmademebuyit #asmr',
    hashtags: ['jellyfish', 'roomdecor', 'aesthetic', 'lamp', 'tiktokmademebuyit', 'asmr'],
  }));

  assert.equal(result.prefilterPassed, true);
  assert.match(result.canonicalName, /lamp/i);
  assert.doesNotMatch(result.canonicalName, /wig/i);
});

test('requires physical-product and single-product vision evidence to qualify', () => {
  const text = assessTextProductEvidence(video({
    text: 'This gadget changed my life. Shop now.',
    hashtags: ['viralproduct'],
  }));
  const vision: ProductVisionEvidence = {
    isPhysicalProduct: false,
    isSingleProduct: false,
    productVisible: false,
    demonstrationVisible: false,
    canonicalName: '',
    category: '',
    function: '',
    problemSolved: '',
    confidence: 98,
  };

  const result = combineProductEvidence(text, vision);
  assert.equal(result.qualified, false);
  assert.match(result.rejectionReason ?? '', /not a single physical product/i);
});

test('qualifies a visually confirmed product and uses the model canonical name', () => {
  const text = assessTextProductEvidence(video({
    text: 'This changed my life. Link in bio.',
    hashtags: ['kitchengadget'],
  }));
  const vision: ProductVisionEvidence = {
    isPhysicalProduct: true,
    isSingleProduct: true,
    productVisible: true,
    demonstrationVisible: true,
    canonicalName: 'Mini USB Electric Food Chopper',
    category: 'Kitchen',
    function: 'Chops vegetables with one button',
    problemSolved: 'Slow manual food preparation',
    confidence: 94,
  };

  const result = combineProductEvidence(text, vision);
  assert.equal(result.qualified, true);
  assert.equal(result.canonicalName, 'Mini USB Electric Food Chopper');
  assert.ok(result.confidence >= 70);
});

test('explains an empty TikTok result instead of failing silently', () => {
  const message = formatTikTokQualificationSummary({
    totalVideosScraped: 60,
    productQualifiedVideos: 0,
    productsFound: 0,
    rejected: {
      notPhysicalProduct: 10,
      multipleProducts: 5,
      lowProductConfidence: 45,
      visionUnavailable: 0,
    },
  });
  assert.match(message, /scraped 60/i);
  assert.match(message, /45 below product confidence/i);
});

test('selects vision work by product evidence rather than raw play count', () => {
  const viralNonProduct = video({
    text: 'My morning routine changed my life',
    hashtags: ['fyp', 'routine'],
    playCount: 50_000_000,
    authorName: 'viral',
  });
  const smallProduct = video({
    text: 'Portable 3 in 1 dog water bottle with treat holder. Shop now.',
    hashtags: ['dogwaterbottle', 'petproduct'],
    playCount: 500,
    authorName: 'small',
  });

  const selected = selectVisionCandidates([viralNonProduct, smallProduct], 1);
  assert.equal(selected.length, 1);
  assert.equal(selected[0].authorName, 'small');
});
