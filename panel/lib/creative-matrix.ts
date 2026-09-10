import type { DatePreset, EnrichedAd, EnrichedMetaMetrics } from './meta-ads';
import type { TrackingHealthStatus } from './tracking-health';

export const CREATIVE_TAXONOMY_FIELDS = ['angle', 'hook', 'concept', 'format', 'creatorType', 'cta', 'offer'] as const;
export type CreativeTaxonomyField = typeof CREATIVE_TAXONOMY_FIELDS[number];

export interface CreativeTaxonomy {
  angle: string;
  hook: string;
  concept: string;
  format: string;
  creatorType: string;
  cta: string;
  offer: string;
  notes?: string;
  productIdentity?: string;
  testGroup?: string;
}

export interface CreativeLabelRecord extends CreativeTaxonomy {
  accountId: string;
  adId: string;
  creativeId: string | null;
  originalAdName: string;
  currentAdName: string;
  createdAt: string;
  updatedAt: string;
}

export type CreativeEvidenceState =
  | 'NOT_ENOUGH_DATA' | 'UNLABELED' | 'COLLECTING_DATA' | 'NOT_COMPARABLE' | 'COMPARABLE'
  | 'LEADING_SIGNAL' | 'LAGGING_SIGNAL' | 'INCONCLUSIVE';
export type CreativeEvidenceConfidence = 'NONE' | 'LOW' | 'MEDIUM';

export const CREATIVE_MATRIX_THRESHOLDS = {
  upperFunnel: { minimumImpressions: 1_000, minimumClicks: 20, relativeDifference: 0.20 },
  conversion: { minimumPurchases: 5, minimumClicks: 50, relativeDifference: 0.20 },
  frequencyWarningAt: 3,
} as const;

export interface CreativeMetrics {
  spend: number;
  impressions: number;
  linkClicks: number;
  outboundClicks: number;
  clicks: number;
  landingPageViews: number;
  addToCart: number;
  initiateCheckout: number;
  purchases: number;
  purchaseValue: number;
  outboundCtr: number | null;
  cpa: number | null;
  roas: number | null;
  frequency: number | null;
}

export interface CreativeMatrixInputItem {
  accountId: string;
  ad: EnrichedAd;
  campaignId: string;
  campaignName: string;
  productIdentity: string | null;
  objective: string | null;
  audienceKey: string | null;
  label: CreativeLabelRecord | null;
  diagnosis?: { primaryDiagnosis: string; reasons: string[] } | null;
}

export interface CreativeRelativeEvidence {
  metric: 'OUTBOUND_CTR' | 'CPA' | 'ROAS';
  value: number;
  comparatorValue: number;
  comparatorAdId: string;
  comparatorAdName: string;
  relativeDifference: number;
  sample: { impressions: number; clicks: number; purchases: number };
  comparatorSample: { impressions: number; clicks: number; purchases: number };
  confidence: CreativeEvidenceConfidence;
  explanation: string;
}

export interface CreativeMatrixItem {
  adId: string;
  creativeId: string | null;
  adName: string;
  campaignId: string;
  campaignName: string;
  label: CreativeLabelRecord | null;
  metrics: CreativeMetrics;
  state: CreativeEvidenceState;
  confidence: CreativeEvidenceConfidence;
  reasons: string[];
  evidence: CreativeRelativeEvidence | null;
  diagnosisAnnotation: string | null;
}

export interface CreativeTestCell {
  id: string;
  basis: 'DECLARED_TEST_GROUP' | 'CAMPAIGN_PRODUCT';
  name: string;
  state: CreativeEvidenceState;
  confidence: CreativeEvidenceConfidence;
  comparable: boolean;
  comparisonMode: 'CONVERSION' | 'UPPER_FUNNEL' | 'NONE';
  confounders: string[];
  rollup: CreativeMetrics;
  items: CreativeMatrixItem[];
}

export interface CreativeMatrixResult {
  accountId: string;
  datePreset: DatePreset;
  period: { start: string; end: string };
  trackingStatus: TrackingHealthStatus;
  trackingNote: string;
  coverage: { total: number; labeled: number; unlabeled: number };
  state: CreativeEvidenceState;
  cells: CreativeTestCell[];
  ungrouped: CreativeMatrixItem[];
  evaluatedAt: string;
  economicsReadyCampaigns: string[];
  automationPolicy: {
    mode: 'ADVICE_ONLY'; actionTaken: false; campaignMutationAllowed: false; spendingActionAllowed: false;
  };
  phaseBoundary: string;
}

const AUTOMATION_POLICY = {
  mode: 'ADVICE_ONLY', actionTaken: false, campaignMutationAllowed: false, spendingActionAllowed: false,
} as const;
const MAX_LABEL_LENGTH = 80;
const MAX_NOTES_LENGTH = 500;

function clean(value: unknown, maximum = MAX_LABEL_LENGTH): string {
  return typeof value === 'string' ? value.trim().replace(/\s+/g, ' ').slice(0, maximum) : '';
}

export function normalizeCreativeTaxonomy(value: unknown): CreativeTaxonomy {
  const input = value && typeof value === 'object' ? value as Record<string, unknown> : {};
  const normalized: CreativeTaxonomy = {
    angle: clean(input.angle), hook: clean(input.hook), concept: clean(input.concept),
    format: clean(input.format), creatorType: clean(input.creatorType), cta: clean(input.cta), offer: clean(input.offer),
  };
  const notes = clean(input.notes, MAX_NOTES_LENGTH);
  const productIdentity = clean(input.productIdentity);
  const testGroup = clean(input.testGroup);
  if (notes) normalized.notes = notes;
  if (productIdentity) normalized.productIdentity = productIdentity;
  if (testGroup) normalized.testGroup = testGroup;
  return normalized;
}

export function validateCreativeTaxonomy(value: unknown): { ok: true; value: CreativeTaxonomy } | { ok: false; errors: string[] } {
  const normalized = normalizeCreativeTaxonomy(value);
  const errors = CREATIVE_TAXONOMY_FIELDS.filter(field => !normalized[field]).map(field => `${field} is required`);
  return errors.length ? { ok: false, errors } : { ok: true, value: normalized };
}

function positive(value: unknown): number {
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : 0;
}
function ratio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? Number((numerator / denominator).toFixed(6)) : null;
}
function moneyRatio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? Number((numerator / denominator).toFixed(2)) : null;
}

export function creativeMetrics(metrics: EnrichedMetaMetrics): CreativeMetrics {
  const spend = positive(metrics.spend);
  const impressions = positive(metrics.impressions);
  const outboundClicks = positive(metrics.outbound_clicks);
  const linkClicks = positive(metrics.link_clicks);
  const clicks = outboundClicks || linkClicks;
  const purchases = positive(metrics.purchases);
  const purchaseValue = positive(metrics.purchase_value);
  return {
    spend, impressions, linkClicks, outboundClicks, clicks,
    landingPageViews: positive(metrics.landing_page_views), addToCart: positive(metrics.add_to_cart),
    initiateCheckout: positive(metrics.initiate_checkout), purchases, purchaseValue,
    outboundCtr: ratio(clicks, impressions), cpa: moneyRatio(spend, purchases),
    roas: moneyRatio(purchaseValue, spend), frequency: positive(metrics.frequency) || null,
  };
}

export function rollupCreativeMetrics(values: CreativeMetrics[]): CreativeMetrics {
  const totals = values.reduce((sum, value) => ({
    spend: sum.spend + value.spend, impressions: sum.impressions + value.impressions,
    linkClicks: sum.linkClicks + value.linkClicks, outboundClicks: sum.outboundClicks + value.outboundClicks,
    clicks: sum.clicks + value.clicks, landingPageViews: sum.landingPageViews + value.landingPageViews,
    addToCart: sum.addToCart + value.addToCart, initiateCheckout: sum.initiateCheckout + value.initiateCheckout,
    purchases: sum.purchases + value.purchases, purchaseValue: sum.purchaseValue + value.purchaseValue,
    weightedFrequency: sum.weightedFrequency + (value.frequency ?? 0) * value.impressions,
  }), { spend: 0, impressions: 0, linkClicks: 0, outboundClicks: 0, clicks: 0, landingPageViews: 0, addToCart: 0, initiateCheckout: 0, purchases: 0, purchaseValue: 0, weightedFrequency: 0 });
  return {
    ...totals,
    outboundCtr: ratio(totals.clicks, totals.impressions), cpa: moneyRatio(totals.spend, totals.purchases),
    roas: moneyRatio(totals.purchaseValue, totals.spend),
    frequency: totals.impressions > 0 ? Number((totals.weightedFrequency / totals.impressions).toFixed(2)) : null,
  };
}

function baseItem(input: CreativeMatrixInputItem): CreativeMatrixItem {
  return {
    adId: input.ad.id, creativeId: input.ad.creative?.id ?? null, adName: input.ad.name,
    campaignId: input.campaignId, campaignName: input.campaignName, label: input.label,
    metrics: creativeMetrics(input.ad), state: input.label ? 'COLLECTING_DATA' : 'UNLABELED',
    confidence: 'NONE', reasons: input.label ? [] : ['Manual taxonomy labels are required; labels are never inferred from copy or thumbnails.'],
    evidence: null,
    diagnosisAnnotation: input.diagnosis ? `${input.diagnosis.primaryDiagnosis}: ${input.diagnosis.reasons[0] ?? 'No additional detail.'}` : null,
  };
}

function contextConfounders(items: CreativeMatrixInputItem[]): string[] {
  const confounders: string[] = [];
  const distinct = (values: Array<string | null>) => [...new Set(values.filter((value): value is string => Boolean(value)))];
  const groups = distinct(items.map(item => item.label?.testGroup ?? null));
  const declared = groups.length === 1 && items.every(item => item.label?.testGroup === groups[0]);
  const accounts = distinct(items.map(item => item.accountId));
  const campaigns = distinct(items.map(item => item.campaignId));
  const productValues = items.map(item => item.label?.productIdentity ?? item.productIdentity);
  const products = distinct(productValues);
  const objectives = distinct(items.map(item => item.objective));
  const audiences = distinct(items.map(item => item.audienceKey));
  const periods = distinct(items.map(item => `${item.ad.date_start ?? 'unknown'}:${item.ad.date_stop ?? 'unknown'}`));
  if (accounts.length > 1) confounders.push('Different Meta accounts are present.');
  if (!declared && campaigns.length > 1) confounders.push('Different campaigns without one declared test group.');
  if (productValues.some(value => !value)) confounders.push('Product identity is unavailable for one or more creatives.');
  if (products.length > 1) confounders.push('Different products are present.');
  if (objectives.length > 1) confounders.push('Different campaign objectives are present.');
  if (audiences.length > 1) confounders.push('Different audience contexts are present.');
  if (periods.length > 1) confounders.push('Different insight date windows are present.');
  if (items.length < 2) confounders.push('At least two labeled creatives are required.');
  return confounders;
}

function relative(a: number, b: number): number { return b > 0 ? Number(((a - b) / b).toFixed(4)) : 0; }

function evaluateCell(raw: CreativeMatrixInputItem[], trackingStatus: TrackingHealthStatus, economicsReady: Set<string>): CreativeTestCell {
  const items = raw.map(baseItem);
  const label = raw[0].label!;
  const basis = label.testGroup ? 'DECLARED_TEST_GROUP' : 'CAMPAIGN_PRODUCT';
  const name = label.testGroup || `${raw[0].campaignName} · ${label.productIdentity ?? raw[0].productIdentity ?? 'product not declared'}`;
  const confounders = contextConfounders(raw);
  if (confounders.length) {
    for (const item of items) { item.state = 'NOT_COMPARABLE'; item.reasons = [...confounders]; }
    return { id: `${basis}:${name}`, basis, name, state: 'NOT_COMPARABLE', confidence: 'NONE', comparable: false, comparisonMode: 'NONE', confounders, rollup: rollupCreativeMetrics(items.map(item => item.metrics)), items };
  }

  const t = CREATIVE_MATRIX_THRESHOLDS;
  const conversionAllowed = trackingStatus === 'HEALTHY';
  const conversionReady = conversionAllowed && items.every(item => item.metrics.purchases >= t.conversion.minimumPurchases && item.metrics.clicks >= t.conversion.minimumClicks);
  const upperReady = items.every(item => item.metrics.impressions >= t.upperFunnel.minimumImpressions && item.metrics.clicks >= t.upperFunnel.minimumClicks);
  const comparisonMode = conversionReady ? 'CONVERSION' : upperReady ? 'UPPER_FUNNEL' : 'NONE';
  const trackingBlock = trackingStatus === 'CRITICAL' || trackingStatus === 'WARNING'
    ? `Tracking is ${trackingStatus}; conversion-based comparisons are blocked.`
    : trackingStatus === 'NOT_ENOUGH_DATA' ? 'Tracking is NOT_ENOUGH_DATA; only confidence-capped upper-funnel advice is permitted.' : null;

  if (comparisonMode === 'NONE') {
    const reasons = [trackingBlock, `Each creative needs either ${t.upperFunnel.minimumImpressions} impressions and ${t.upperFunnel.minimumClicks} clicks for upper-funnel comparison, or healthy tracking plus ${t.conversion.minimumPurchases} purchases and ${t.conversion.minimumClicks} clicks for conversion comparison.`].filter(Boolean) as string[];
    for (const item of items) { item.state = 'COLLECTING_DATA'; item.reasons = reasons; }
    return { id: `${basis}:${name}`, basis, name, state: 'COLLECTING_DATA', confidence: 'NONE', comparable: true, comparisonMode, confounders: trackingBlock ? [trackingBlock] : [], rollup: rollupCreativeMetrics(items.map(item => item.metrics)), items };
  }

  const metric: CreativeRelativeEvidence['metric'] = comparisonMode === 'UPPER_FUNNEL'
    ? 'OUTBOUND_CTR'
    : items.every(item => item.metrics.roas !== null) ? 'ROAS' : 'CPA';
  const score = (item: CreativeMatrixItem) => metric === 'OUTBOUND_CTR' ? item.metrics.outboundCtr ?? 0 : metric === 'ROAS' ? item.metrics.roas ?? 0 : -(item.metrics.cpa ?? Number.MAX_SAFE_INTEGER);
  const sorted = [...items].sort((a, b) => score(b) - score(a) || a.adId.localeCompare(b.adId));
  const best = sorted[0];
  const worst = sorted.at(-1)!;
  const bestRaw = metric === 'OUTBOUND_CTR' ? best.metrics.outboundCtr! : metric === 'ROAS' ? best.metrics.roas! : best.metrics.cpa!;
  const worstRaw = metric === 'OUTBOUND_CTR' ? worst.metrics.outboundCtr! : metric === 'ROAS' ? worst.metrics.roas! : worst.metrics.cpa!;
  const gap = metric === 'CPA' ? relative(worstRaw, bestRaw) : relative(bestRaw, worstRaw);
  const confidence: CreativeEvidenceConfidence = comparisonMode === 'CONVERSION' ? 'MEDIUM' : 'LOW';
  const enoughDifference = gap >= t.upperFunnel.relativeDifference;

  for (const item of items) {
    item.confidence = confidence;
    item.state = enoughDifference ? (item.adId === best.adId ? 'LEADING_SIGNAL' : item.adId === worst.adId ? 'LAGGING_SIGNAL' : 'INCONCLUSIVE') : 'COMPARABLE';
    const comparator = item.adId === best.adId ? worst : best;
    const value = metric === 'OUTBOUND_CTR' ? item.metrics.outboundCtr! : metric === 'ROAS' ? item.metrics.roas! : item.metrics.cpa!;
    const comparatorValue = metric === 'OUTBOUND_CTR' ? comparator.metrics.outboundCtr! : metric === 'ROAS' ? comparator.metrics.roas! : comparator.metrics.cpa!;
    const difference = metric === 'CPA' ? relative(comparatorValue, value) : relative(value, comparatorValue);
    item.evidence = {
      metric, value, comparatorValue, comparatorAdId: comparator.adId, comparatorAdName: comparator.adName,
      relativeDifference: difference,
      sample: { impressions: item.metrics.impressions, clicks: item.metrics.clicks, purchases: item.metrics.purchases },
      comparatorSample: { impressions: comparator.metrics.impressions, clicks: comparator.metrics.clicks, purchases: comparator.metrics.purchases },
      confidence,
      explanation: `${metric} ${value} versus ${comparatorValue} for ${comparator.adName}; relative difference ${(difference * 100).toFixed(1)}%. This is a ${item.state.toLowerCase().replaceAll('_', ' ')}, not a winner/loser claim.`,
    };
    item.reasons = [trackingBlock, item.evidence.explanation].filter(Boolean) as string[];
    if (comparisonMode === 'CONVERSION' && !economicsReady.has(item.campaignId)) item.reasons.push('Phase 2 exact Shopify economics is not READY; no profit claim is made.');
  }
  const cellState: CreativeEvidenceState = enoughDifference ? 'INCONCLUSIVE' : 'COMPARABLE';
  return { id: `${basis}:${name}`, basis, name, state: cellState, confidence, comparable: true, comparisonMode, confounders: trackingBlock ? [trackingBlock] : [], rollup: rollupCreativeMetrics(items.map(item => item.metrics)), items };
}

export function buildCreativeMatrix(input: {
  accountId: string; datePreset: DatePreset; period: { start: string; end: string };
  trackingStatus: TrackingHealthStatus; items: CreativeMatrixInputItem[]; economicsReadyCampaigns?: string[]; evaluatedAt?: string;
}): CreativeMatrixResult {
  const labeled = input.items.filter(item => item.label);
  const ungrouped = input.items.filter(item => !item.label).map(baseItem);
  const groups = new Map<string, CreativeMatrixInputItem[]>();
  for (const item of labeled) {
    const testGroup = item.label!.testGroup;
    const product = item.label!.productIdentity ?? item.productIdentity ?? 'UNDECLARED_PRODUCT';
    const key = testGroup ? `test:${testGroup}` : `campaign:${item.campaignId}:product:${product}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }
  const ready = new Set(input.economicsReadyCampaigns ?? []);
  const cells = [...groups.values()].map(group => evaluateCell(group, input.trackingStatus, ready));
  const states = [...cells.map(cell => cell.state), ...ungrouped.map(item => item.state)];
  const state: CreativeEvidenceState = input.items.length === 0 ? 'NOT_ENOUGH_DATA'
    : states.includes('UNLABELED') ? 'UNLABELED'
    : states.includes('NOT_COMPARABLE') ? 'NOT_COMPARABLE'
    : states.includes('COLLECTING_DATA') ? 'COLLECTING_DATA'
    : states.includes('LEADING_SIGNAL') || states.includes('LAGGING_SIGNAL') ? 'INCONCLUSIVE'
    : 'COMPARABLE';
  return {
    accountId: input.accountId, datePreset: input.datePreset, period: input.period,
    trackingStatus: input.trackingStatus,
    trackingNote: input.trackingStatus === 'HEALTHY' ? 'Conversion comparison may proceed when item-level samples pass.' : input.trackingStatus === 'NOT_ENOUGH_DATA' ? 'Only sufficient upper-funnel evidence is shown, with LOW confidence.' : `Conversion comparison blocked because tracking is ${input.trackingStatus}.`,
    coverage: { total: input.items.length, labeled: labeled.length, unlabeled: ungrouped.length },
    state, cells, ungrouped, evaluatedAt: input.evaluatedAt ?? new Date().toISOString(),
    economicsReadyCampaigns: [...ready], automationPolicy: AUTOMATION_POLICY,
    phaseBoundary: 'Phase 5 structures experiments and reports neutral evidence. Phase 6 may later produce confidence-rated recommendations; no action is authorized here.',
  };
}
