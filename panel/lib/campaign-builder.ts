import { createHash } from 'node:crypto';
import { calculateProjectedEconomics, type ProductEconomicsProfile, type ProjectedEconomics } from './economics.ts';
import type { TrackingHealthSnapshot } from './tracking-health.ts';

export const CAMPAIGN_BUILDER_POLICY = Object.freeze({
  objective: 'OUTCOME_SALES' as const,
  optimizationGoal: 'OFFSITE_CONVERSIONS' as const,
  conversionEvent: 'PURCHASE' as const,
  defaultMode: 'MODERN_BROAD' as const,
  status: 'PAUSED' as const,
  hierarchy: Object.freeze({ campaigns: 1, adSets: 1, ads: 1 }),
  warning: 'PAUSED · WILL NOT SPEND UNTIL ACTIVATED IN META' as const,
  confirmation: 'CREATE_PAUSED_META_DRAFT' as const,
  strategyLabels: Object.freeze({ audience: 'Advantage+ audience strategy (broad geo-only)', placements: 'Advantage+ placements strategy (automatic)' }),
  limits: Object.freeze({ name: 120, copy: 2_000, countries: 25, dailyBudget: 100_000, testDays: 90 }),
});

export const CAMPAIGN_CTA_ALLOWLIST = Object.freeze([
  'SHOP_NOW', 'LEARN_MORE', 'GET_OFFER', 'BUY_NOW', 'SIGN_UP', 'SUBSCRIBE',
  'DOWNLOAD', 'GET_QUOTE', 'BOOK_NOW', 'CONTACT_US',
] as const);
export const CAMPAIGN_PLACEMENT_ALLOWLIST = Object.freeze(['feed', 'reels', 'stories'] as const);
const ISO_COUNTRY_CODES = new Set(('AD AE AF AG AI AL AM AO AQ AR AS AT AU AW AX AZ BA BB BD BE BF BG BH BI BJ BL BM BN BO BQ BR BS BT BV BW BY BZ CA CC CD CF CG CH CI CK CL CM CN CO CR CU CV CW CX CY CZ DE DJ DK DM DO DZ EC EE EG EH ER ES ET FI FJ FK FM FO FR GA GB GD GE GF GG GH GI GL GM GN GP GQ GR GS GT GU GW GY HK HM HN HR HT HU ID IE IL IM IN IO IQ IR IS IT JE JM JO JP KE KG KH KI KM KN KP KR KW KY KZ LA LB LC LI LK LR LS LT LU LV LY MA MC MD ME MF MG MH MK ML MM MN MO MP MQ MR MS MT MU MV MW MX MY MZ NA NC NE NF NG NI NL NO NP NR NU NZ OM PA PE PF PG PH PK PL PM PN PR PS PT PW PY QA RE RO RS RU RW SA SB SC SD SE SG SH SI SJ SK SL SM SN SO SR SS ST SV SX SY SZ TC TD TF TG TH TJ TK TL TM TN TO TR TT TV TW TZ UA UG UM US UY UZ VA VC VE VG VI VN VU WF WS YE YT ZA ZM ZW XK').split(' '));
const ISO_CURRENCY_CODES = new Set(('AED AFN ALL AMD ANG AOA ARS AUD AWG AZN BAM BBD BDT BGN BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VED VES VND VUV WST XAF XCD XOF XPF YER ZAR ZMW ZWG').split(' '));
export type CampaignMode = 'MODERN_BROAD' | 'ADVANCED_MANUAL';
export type CampaignCta = typeof CAMPAIGN_CTA_ALLOWLIST[number];
export type CampaignPlacement = typeof CAMPAIGN_PLACEMENT_ALLOWLIST[number];

export interface ShopifyDraftProduct {
  source: 'SHOPIFY';
  storeId: number;
  storeName: string;
  productId: string;
  variantId: string;
  title: string;
  imageUrl: string | null;
  destinationUrl: string;
}
export interface PoolDraftProduct {
  source: 'PRODUCT_POOL';
  poolId: number;
  name: string;
  imageUrl: string | null;
  storeLink: string | null;
  sourceEvidence: {
    signal: string | null;
    score: number | null;
    why: string | null;
    adLibraryUrl: string | null;
    sourceRunDate: string | null;
  };
}
export type CampaignDraftProduct = ShopifyDraftProduct | PoolDraftProduct;

export interface DirectDraftCreative {
  source: 'DIRECT_URL';
  id: string;
  name: string;
  url: string;
  mediaType: 'IMAGE';
}
export interface CloudinaryDraftCreative {
  source: 'CLOUDINARY';
  id: string;
  name: string;
  url: string;
  mediaType: 'IMAGE';
}
export type CampaignDraftCreative = DirectDraftCreative | CloudinaryDraftCreative;

export interface NormalizedCampaignDraft {
  campaignName: string;
  mode: CampaignMode;
  countries: string[];
  currency: string;
  dailyBudget: number;
  testDays: number;
  plannedTotalTestBudget: number;
  pageId: string;
  conversionSourceId: string;
  adCopy: string;
  cta: CampaignCta;
  product: CampaignDraftProduct;
  creative: CampaignDraftCreative;
  advanced: null | { ageMin: number; ageMax: number; placements: CampaignPlacement[] };
  strategy: { audience: string; placements: string; fragmentation: 'ONE_AD_SET' };
}

export interface CampaignEconomicsReadiness {
  status: 'READY' | 'NOT_READY';
  exactShopifyEconomics: boolean;
  sellingPrice: number | null;
  variableCostBeforeAds: number | null;
  contributionBeforeAds: number | null;
  breakEvenCpa: number | null;
  breakEvenRoas: number | null;
  targetCpa: number | null;
  targetRoas: number | null;
  currency: string | null;
  blockers: string[];
}
export interface CampaignTrackingReadiness {
  status: 'READY' | 'NOT_READY';
  healthStatus: TrackingHealthSnapshot['status'] | 'MISSING';
  checkedAt: string | null;
  sourceCollectedAt: string | null;
  freshnessHours: number | null;
  blockers: string[];
}
export interface CampaignDraftReadiness {
  status: 'READY' | 'NOT_READY';
  accountId: string | null;
  economics: CampaignEconomicsReadiness;
  tracking: CampaignTrackingReadiness;
  blockers: string[];
}

export interface MetaPayloadPlan {
  campaign: { path: string; body: Record<string, unknown> };
  adSet: { path: string; body: Record<string, unknown> };
  creative: { path: string; body: Record<string, unknown> };
  ad: { path: string; body: Record<string, unknown> };
  policy: typeof CAMPAIGN_BUILDER_POLICY;
}

export class CampaignBuilderValidationError extends Error {
  constructor(message: string) { super(message); this.name = 'CampaignBuilderValidationError'; }
}

function object(value: unknown, label: string): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new CampaignBuilderValidationError(`${label} must be an object`);
  return value as Record<string, unknown>;
}
function exactKeys(value: Record<string, unknown>, allowed: readonly string[], label: string): void {
  const unknown = Object.keys(value).filter(key => !allowed.includes(key));
  if (unknown.length) throw new CampaignBuilderValidationError(`${label} contains unknown field(s): ${unknown.sort().join(', ')}`);
}
function text(value: unknown, label: string, max: number, required = true): string {
  if (typeof value !== 'string') throw new CampaignBuilderValidationError(`${label} must be a string`);
  const normalized = value.replace(/\s+/g, ' ').trim();
  if (required && !normalized) throw new CampaignBuilderValidationError(`${label} is required`);
  if (normalized.length > max) throw new CampaignBuilderValidationError(`${label} must be at most ${max} characters`);
  return normalized;
}
function integer(value: unknown, label: string, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) throw new CampaignBuilderValidationError(`${label} must be an integer between ${min} and ${max}`);
  return parsed;
}
function decimal(value: unknown, label: string, min: number, max: number): number {
  const parsed = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) throw new CampaignBuilderValidationError(`${label} must be between ${min} and ${max}`);
  return Number(parsed.toFixed(2));
}
function identifier(value: unknown, label: string): string {
  const id = text(value, label, 80);
  if (!/^\d+$/.test(id)) throw new CampaignBuilderValidationError(`${label} must contain digits only`);
  return id;
}
function url(value: unknown, label: string): string {
  const raw = text(value, label, 2_048);
  let parsed: URL;
  try { parsed = new URL(raw); } catch { throw new CampaignBuilderValidationError(`${label} must be a valid absolute URL`); }
  if (!['http:', 'https:'].includes(parsed.protocol) || parsed.username || parsed.password) {
    throw new CampaignBuilderValidationError(`${label} must be an http(s) URL without embedded credentials`);
  }
  parsed.hash = '';
  return parsed.toString();
}
function optionalUrl(value: unknown, label: string): string | null {
  if (value === null || value === undefined || value === '') return null;
  return url(value, label);
}
function nullableText(value: unknown, label: string, max: number): string | null {
  if (value === null || value === undefined || value === '') return null;
  return text(value, label, max);
}

function normalizeProduct(value: unknown): CampaignDraftProduct {
  const product = object(value, 'product');
  const source = product.source;
  if (source === 'SHOPIFY') {
    exactKeys(product, ['source', 'storeId', 'storeName', 'productId', 'variantId', 'title', 'imageUrl', 'destinationUrl'], 'product');
    return {
      source, storeId: integer(product.storeId, 'product.storeId', 1, Number.MAX_SAFE_INTEGER),
      storeName: text(product.storeName, 'product.storeName', 160), productId: text(product.productId, 'product.productId', 100),
      variantId: text(product.variantId ?? '', 'product.variantId', 100, false), title: text(product.title, 'product.title', 300),
      imageUrl: optionalUrl(product.imageUrl, 'product.imageUrl'), destinationUrl: url(product.destinationUrl, 'product.destinationUrl'),
    };
  }
  if (source === 'PRODUCT_POOL') {
    exactKeys(product, ['source', 'poolId', 'name', 'imageUrl', 'storeLink', 'sourceEvidence'], 'product');
    const evidence = object(product.sourceEvidence, 'product.sourceEvidence');
    exactKeys(evidence, ['signal', 'score', 'why', 'adLibraryUrl', 'sourceRunDate'], 'product.sourceEvidence');
    const score = evidence.score === null || evidence.score === undefined ? null : decimal(evidence.score, 'product.sourceEvidence.score', 0, 100);
    return {
      source, poolId: integer(product.poolId, 'product.poolId', 1, Number.MAX_SAFE_INTEGER),
      name: text(product.name, 'product.name', 300), imageUrl: optionalUrl(product.imageUrl, 'product.imageUrl'),
      storeLink: optionalUrl(product.storeLink, 'product.storeLink'), sourceEvidence: {
        signal: nullableText(evidence.signal, 'product.sourceEvidence.signal', 80), score,
        why: nullableText(evidence.why, 'product.sourceEvidence.why', 2_000),
        adLibraryUrl: optionalUrl(evidence.adLibraryUrl, 'product.sourceEvidence.adLibraryUrl'),
        sourceRunDate: nullableText(evidence.sourceRunDate, 'product.sourceEvidence.sourceRunDate', 40),
      },
    };
  }
  throw new CampaignBuilderValidationError('product.source must be SHOPIFY or PRODUCT_POOL');
}

function normalizeCreative(value: unknown): CampaignDraftCreative {
  const creative = object(value, 'creative');
  exactKeys(creative, ['source', 'id', 'name', 'url', 'mediaType'], 'creative');
  if (creative.source !== 'DIRECT_URL' && creative.source !== 'CLOUDINARY') {
    throw new CampaignBuilderValidationError('creative.source must be DIRECT_URL or CLOUDINARY');
  }
  if (creative.mediaType !== 'IMAGE') throw new CampaignBuilderValidationError('Only IMAGE creatives are supported by this Meta creation path');
  return {
    source: creative.source, id: text(creative.id, 'creative.id', 300), name: text(creative.name, 'creative.name', CAMPAIGN_BUILDER_POLICY.limits.name),
    url: url(creative.url, 'creative.url'), mediaType: 'IMAGE',
  };
}

export function normalizeCampaignDraft(value: unknown): NormalizedCampaignDraft {
  const input = object(value, 'draft');
  exactKeys(input, ['campaignName', 'mode', 'countries', 'currency', 'dailyBudget', 'testDays', 'pageId', 'conversionSourceId', 'adCopy', 'cta', 'product', 'creative', 'advanced'], 'draft');
  const mode = input.mode;
  if (mode !== 'MODERN_BROAD' && mode !== 'ADVANCED_MANUAL') throw new CampaignBuilderValidationError('mode must be MODERN_BROAD or ADVANCED_MANUAL');
  if (!Array.isArray(input.countries) || input.countries.length === 0 || input.countries.length > CAMPAIGN_BUILDER_POLICY.limits.countries) {
    throw new CampaignBuilderValidationError(`countries must contain 1-${CAMPAIGN_BUILDER_POLICY.limits.countries} country codes`);
  }
  const countries = [...new Set(input.countries.map((entry, index) => {
    const country = text(entry, `countries[${index}]`, 2).toUpperCase();
    if (!/^[A-Z]{2}$/.test(country) || !ISO_COUNTRY_CODES.has(country)) throw new CampaignBuilderValidationError(`countries[${index}] must be a valid two-letter country code`);
    return country;
  }))].sort();
  const currency = text(input.currency, 'currency', 3).toUpperCase();
  if (!/^[A-Z]{3}$/.test(currency) || !ISO_CURRENCY_CODES.has(currency)) {
    throw new CampaignBuilderValidationError('currency must be a supported ISO 4217 currency code');
  }
  const dailyBudget = decimal(input.dailyBudget, 'dailyBudget', 1, CAMPAIGN_BUILDER_POLICY.limits.dailyBudget);
  const testDays = integer(input.testDays, 'testDays', 1, CAMPAIGN_BUILDER_POLICY.limits.testDays);
  const cta = input.cta;
  if (!CAMPAIGN_CTA_ALLOWLIST.includes(cta as CampaignCta)) throw new CampaignBuilderValidationError('cta is not allowed');
  let advanced: NormalizedCampaignDraft['advanced'] = null;
  if (mode === 'MODERN_BROAD') {
    if (input.advanced !== null && input.advanced !== undefined) throw new CampaignBuilderValidationError('advanced must be null in MODERN_BROAD mode');
  } else {
    const manual = object(input.advanced, 'advanced');
    exactKeys(manual, ['ageMin', 'ageMax', 'placements'], 'advanced');
    const ageMin = integer(manual.ageMin, 'advanced.ageMin', 18, 65);
    const ageMax = integer(manual.ageMax, 'advanced.ageMax', 18, 65);
    if (ageMin > ageMax) throw new CampaignBuilderValidationError('advanced.ageMin cannot exceed advanced.ageMax');
    if (!Array.isArray(manual.placements) || manual.placements.length === 0) throw new CampaignBuilderValidationError('advanced.placements must not be empty');
    const placements = [...new Set(manual.placements.map(entry => {
      if (!CAMPAIGN_PLACEMENT_ALLOWLIST.includes(entry as CampaignPlacement)) throw new CampaignBuilderValidationError(`Unknown placement: ${String(entry)}`);
      return entry as CampaignPlacement;
    }))].sort();
    advanced = { ageMin, ageMax, placements };
  }
  return {
    campaignName: text(input.campaignName, 'campaignName', CAMPAIGN_BUILDER_POLICY.limits.name), mode,
    countries, currency, dailyBudget, testDays, plannedTotalTestBudget: Number((dailyBudget * testDays).toFixed(2)),
    pageId: identifier(input.pageId, 'pageId'), conversionSourceId: identifier(input.conversionSourceId, 'conversionSourceId'),
    adCopy: text(input.adCopy ?? '', 'adCopy', CAMPAIGN_BUILDER_POLICY.limits.copy, false), cta: cta as CampaignCta,
    product: normalizeProduct(input.product), creative: normalizeCreative(input.creative), advanced,
    strategy: {
      audience: mode === 'MODERN_BROAD' ? CAMPAIGN_BUILDER_POLICY.strategyLabels.audience : 'Manual age range with broad geo targeting',
      placements: mode === 'MODERN_BROAD' ? CAMPAIGN_BUILDER_POLICY.strategyLabels.placements : `Manual placements: ${advanced!.placements.join(', ')}`,
      fragmentation: 'ONE_AD_SET',
    },
  };
}

function economicsReadiness(draft: NormalizedCampaignDraft, profile: ProductEconomicsProfile | null): CampaignEconomicsReadiness {
  if (draft.product.source !== 'SHOPIFY') return {
    status: 'NOT_READY', exactShopifyEconomics: false, sellingPrice: null, variableCostBeforeAds: null,
    contributionBeforeAds: null, breakEvenCpa: null, breakEvenRoas: null, targetCpa: null, targetRoas: null,
    currency: null, blockers: [
      'Product Pool evidence is not a Shopify product mapping. Exact Shopify economics are unavailable until linked.',
      ...(!draft.product.storeLink ? ['Product Pool item has no destination store link.'] : []),
    ],
  };
  if (!profile) return {
    status: 'NOT_READY', exactShopifyEconomics: false, sellingPrice: null, variableCostBeforeAds: null,
    contributionBeforeAds: null, breakEvenCpa: null, breakEvenRoas: null, targetCpa: null, targetRoas: null,
    currency: null, blockers: ['No exact Phase 2 economics profile exists for the selected Shopify product.'],
  };
  const projected: ProjectedEconomics = calculateProjectedEconomics(profile);
  const blockers = projected.missing_fields.map(field => `Missing economics field: ${field}.`);
  if (profile.currency.toUpperCase() !== draft.currency) blockers.push(`Economics currency ${profile.currency.toUpperCase()} does not match draft currency ${draft.currency}.`);
  if (projected.complete && (projected.contribution_before_ads ?? 0) <= 0) blockers.push('Contribution before ads must be positive.');
  if (projected.complete && (projected.target_cpa ?? 0) <= 0) blockers.push('Target CPA must be positive.');
  return {
    status: projected.complete && blockers.length === 0 ? 'READY' : 'NOT_READY', exactShopifyEconomics: projected.complete,
    sellingPrice: profile.selling_price, variableCostBeforeAds: projected.variable_cost_before_ads,
    contributionBeforeAds: projected.contribution_before_ads, breakEvenCpa: projected.break_even_cpa,
    breakEvenRoas: projected.break_even_roas, targetCpa: projected.target_cpa, targetRoas: projected.target_roas,
    currency: profile.currency.toUpperCase(), blockers,
  };
}

function trackingReadiness(tracking: TrackingHealthSnapshot | null): CampaignTrackingReadiness {
  if (!tracking) return { status: 'NOT_READY', healthStatus: 'MISSING', checkedAt: null, sourceCollectedAt: null, freshnessHours: null, blockers: ['No Phase 3 tracking-health snapshot exists for this account.'] };
  const blockers = tracking.status === 'HEALTHY' ? [] : [`Latest Phase 3 tracking health is ${tracking.status}, not HEALTHY.`, ...tracking.reasons];
  return { status: blockers.length ? 'NOT_READY' : 'READY', healthStatus: tracking.status, checkedAt: tracking.checkedAt,
    sourceCollectedAt: tracking.sourceCollectedAt, freshnessHours: tracking.freshnessHours, blockers: [...new Set(blockers)] };
}

export function evaluateCampaignDraftReadiness(input: {
  draft: NormalizedCampaignDraft;
  accountId: string | null;
  profile: ProductEconomicsProfile | null;
  tracking: TrackingHealthSnapshot | null;
}): CampaignDraftReadiness {
  const economics = economicsReadiness(input.draft, input.profile);
  const tracking = trackingReadiness(input.tracking);
  const blockers = [...economics.blockers, ...tracking.blockers];
  if (!input.accountId) blockers.push('Meta ad account is not configured.');
  return { status: blockers.length ? 'NOT_READY' : 'READY', accountId: input.accountId, economics, tracking, blockers: [...new Set(blockers)] };
}

export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`).join(',')}}`;
}
function digestReadiness(readiness: CampaignDraftReadiness): unknown {
  return {
    status: readiness.status, accountId: readiness.accountId, economics: readiness.economics,
    tracking: {
      status: readiness.tracking.status, healthStatus: readiness.tracking.healthStatus,
      checkedAt: readiness.tracking.checkedAt, sourceCollectedAt: readiness.tracking.sourceCollectedAt,
      blockers: readiness.tracking.blockers,
    }, blockers: readiness.blockers,
  };
}
export function campaignReviewDigest(draft: NormalizedCampaignDraft, readiness: CampaignDraftReadiness, version: number): string {
  return createHash('sha256').update(canonicalJson({ draft, readiness: digestReadiness(readiness), version })).digest('hex');
}

function manualTargeting(draft: NormalizedCampaignDraft): Record<string, unknown> {
  const placements = draft.advanced!.placements;
  const facebookPositions: string[] = [];
  const instagramPositions: string[] = [];
  if (placements.includes('feed')) { facebookPositions.push('feed'); instagramPositions.push('stream'); }
  if (placements.includes('reels')) { facebookPositions.push('reels'); instagramPositions.push('reels'); }
  if (placements.includes('stories')) { facebookPositions.push('story'); instagramPositions.push('story'); }
  return {
    geo_locations: { countries: draft.countries }, age_min: draft.advanced!.ageMin, age_max: draft.advanced!.ageMax,
    publisher_platforms: ['facebook', 'instagram'], facebook_positions: facebookPositions, instagram_positions: instagramPositions,
  };
}

export function buildMetaPayloadPlan(draft: NormalizedCampaignDraft, context: {
  accountId: string; campaignId?: string; adSetId?: string; creativeId?: string;
}): MetaPayloadPlan {
  const actId = `act_${context.accountId.replace(/^act_/, '')}`;
  const campaignId = context.campaignId ?? '$CAMPAIGN_ID';
  const adSetId = context.adSetId ?? '$ADSET_ID';
  const creativeId = context.creativeId ?? '$CREATIVE_ID';
  const targeting: Record<string, unknown> = draft.mode === 'MODERN_BROAD'
    ? { geo_locations: { countries: draft.countries } }
    : manualTargeting(draft);
  const destination = draft.product.source === 'SHOPIFY' ? draft.product.destinationUrl : (draft.product.storeLink ?? '');
  return {
    campaign: { path: `/${actId}/campaigns`, body: { name: draft.campaignName, objective: CAMPAIGN_BUILDER_POLICY.objective, status: 'PAUSED', special_ad_categories: [] } },
    adSet: { path: `/${actId}/adsets`, body: {
      name: `${draft.campaignName} — Ad Set`, campaign_id: campaignId, daily_budget: Math.round(draft.dailyBudget * 100),
      billing_event: 'IMPRESSIONS', optimization_goal: CAMPAIGN_BUILDER_POLICY.optimizationGoal,
      destination_type: 'WEBSITE', promoted_object: { pixel_id: draft.conversionSourceId, custom_event_type: CAMPAIGN_BUILDER_POLICY.conversionEvent },
      status: 'PAUSED', targeting,
    } },
    creative: { path: `/${actId}/adcreatives`, body: {
      name: `${draft.campaignName} — ${draft.creative.name}`, url_tags: `utm_source=facebook&utm_medium=paid_social&utm_campaign=${encodeURIComponent(campaignId)}&utm_content={{ad.id}}`,
      object_story_spec: { page_id: draft.pageId, link_data: { image_url: draft.creative.url, message: draft.adCopy, link: destination,
        call_to_action: { type: draft.cta, value: { link: destination } } } },
    } },
    ad: { path: `/${actId}/ads`, body: { name: `${draft.campaignName} — Ad`, adset_id: adSetId, creative: { creative_id: creativeId }, status: 'PAUSED' } },
    policy: CAMPAIGN_BUILDER_POLICY,
  };
}
