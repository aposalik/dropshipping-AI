import type { CampaignEconomicsResult } from './economics';
import type { DatePreset, EnrichedCampaign, EnrichedMetaMetrics } from './meta-ads';
import type { TrackingHealthSnapshot, TrackingHealthStatus } from './tracking-health';

export type FunnelDiagnosis =
  | 'NOT_ENOUGH_DATA'
  | 'TRACKING_PROBLEM'
  | 'CREATIVE_PROBLEM'
  | 'TRAFFIC_OR_SITE_HANDOFF_PROBLEM'
  | 'PRODUCT_PAGE_OR_OFFER_PROBLEM'
  | 'CHECKOUT_PROBLEM'
  | 'ECONOMICS_PROBLEM'
  | 'NO_CLEAR_BOTTLENECK'
  | 'HEALTHY_FUNNEL';
export type DiagnosisSeverity = 'INFO' | 'WARNING' | 'CRITICAL';
export type DiagnosisConfidence = 'LOW' | 'MEDIUM' | 'HIGH';
export type DiagnosisScopeLevel = 'account' | 'campaign';

export const FUNNEL_DIAGNOSIS_THRESHOLDS = {
  creative: {
    minimumImpressions: 1_000,
    badBelowOutboundCtr: 0.008,
    healthyAtOrAboveOutboundCtr: 0.012,
  },
  handoff: {
    minimumOutboundClicks: 30,
    badBelowClickToLpv: 0.65,
    healthyAtOrAboveClickToLpv: 0.75,
  },
  productPage: {
    minimumLandingPageViews: 50,
    badBelowLpvToAtc: 0.05,
    healthyAtOrAboveLpvToAtc: 0.08,
  },
  checkoutStart: {
    minimumAddToCarts: 10,
    badBelowAtcToCheckout: 0.30,
    healthyAtOrAboveAtcToCheckout: 0.40,
  },
  checkoutComplete: {
    minimumCheckouts: 5,
    badBelowCheckoutToPurchase: 0.25,
    healthyAtOrAboveCheckoutToPurchase: 0.35,
  },
  economics: {
    minimumAttributedOrders: 5,
  },
  staleAfterHours: 36,
} as const;

export const FUNNEL_DIAGNOSIS_PRECEDENCE = [
  'zero_delivery',
  'tracking_prerequisite',
  'creative',
  'traffic_or_site_handoff',
  'product_page_or_offer',
  'checkout_start',
  'checkout_complete',
  'economics',
  'healthy_or_no_clear',
] as const;

export interface FunnelDiagnosisMetricsInput {
  spend: number;
  impressions: number;
  linkClicks: number;
  outboundClicks: number;
  landingPageViews: number;
  addToCart: number;
  initiateCheckout: number;
  purchases: number;
  purchaseValue: number;
}

export interface FunnelDiagnosisInput {
  scope: { level: DiagnosisScopeLevel; id: string; name: string };
  period: { preset: DatePreset; start: string; end: string; sourceCollectedAt: string };
  evaluatedAt?: string;
  tracking: { status: TrackingHealthStatus; diagnosisEligible: boolean; checkedAt: string; reasons: string[] };
  metrics: FunnelDiagnosisMetricsInput;
  economics: {
    status: CampaignEconomicsResult['status'];
    attributionReliable: boolean;
    attributedOrders: number;
    contributionProfit: number | null;
    targetCpa: number | null;
    actualCpa: number | null;
    actualRoas: number | null;
  } | null;
}

export interface FunnelStageMetrics {
  linkCtr: number | null;
  outboundCtr: number | null;
  creativeCtr: number | null;
  creativeCtrSource: 'outbound_clicks' | 'link_clicks';
  clickToLandingPageViewRate: number | null;
  landingPageViewToAddToCartRate: number | null;
  addToCartToCheckoutRate: number | null;
  checkoutToPurchaseRate: number | null;
  cpa: number | null;
  roas: number | null;
}

export interface DiagnosisEvidence {
  key: string;
  label: string;
  value: number | string | null;
  unit: 'count' | 'ratio' | 'currency' | 'status' | 'hours';
  numerator?: number;
  denominator?: number;
  minimumSample?: number;
  badBelow?: number;
  healthyAtOrAbove?: number;
  sampleSufficient: boolean;
  interpretation: 'HEALTHY' | 'PROBLEM' | 'INCONCLUSIVE' | 'PREREQUISITE';
}

export interface FunnelDiagnosisResult {
  scope: FunnelDiagnosisInput['scope'];
  primaryDiagnosis: FunnelDiagnosis;
  severity: DiagnosisSeverity;
  confidence: DiagnosisConfidence;
  metrics: FunnelStageMetrics;
  evidence: DiagnosisEvidence[];
  reasons: string[];
  recommendations: string[];
  evaluatedAt: string;
  period: FunnelDiagnosisInput['period'];
  freshness: { hours: number; stale: boolean };
  automationPolicy: {
    mode: 'ADVICE_ONLY';
    actionTaken: false;
    campaignMutationAllowed: false;
    spendingActionAllowed: false;
  };
}

const AUTOMATION_POLICY = {
  mode: 'ADVICE_ONLY',
  actionTaken: false,
  campaignMutationAllowed: false,
  spendingActionAllowed: false,
} as const;

function finiteNonNegative(value: number): number {
  return Number.isFinite(value) && value > 0 ? value : 0;
}

function guardedRatio(numerator: number, denominator: number): number | null {
  return denominator > 0 ? Number((numerator / denominator).toFixed(4)) : null;
}

function hoursBetween(later: string, earlier: string): number {
  const value = (Date.parse(later) - Date.parse(earlier)) / 3_600_000;
  return Number.isFinite(value) ? Number(Math.max(0, value).toFixed(2)) : 0;
}

function rateInterpretation(value: number | null, sample: number, minimum: number, badBelow: number, healthyAt: number): DiagnosisEvidence['interpretation'] {
  if (sample < minimum || value === null) return 'INCONCLUSIVE';
  if (value < badBelow) return 'PROBLEM';
  if (value >= healthyAt) return 'HEALTHY';
  return 'INCONCLUSIVE';
}

function confidenceForProblem(value: number, badBelow: number, sample: number, minimum: number): DiagnosisConfidence {
  return sample >= minimum * 2 && value <= badBelow * 0.6 ? 'HIGH' : 'MEDIUM';
}

function recommendationFor(diagnosis: FunnelDiagnosis): string[] {
  switch (diagnosis) {
    case 'TRACKING_PROBLEM':
      return ['Audit Pixel/Dataset assignment, CAPI diagnostics, currency, and Meta-to-Shopify reconciliation before judging ads or changing spend.'];
    case 'CREATIVE_PROBLEM':
      return ['Review the hook, first-frame message, offer framing, and audience-message fit; test a distinct creative concept while holding the offer constant.'];
    case 'TRAFFIC_OR_SITE_HANDOFF_PROBLEM':
      return ['Inspect destination URL correctness, mobile load time, redirects, consent behavior, and message continuity from ad to landing page.'];
    case 'PRODUCT_PAGE_OR_OFFER_PROBLEM':
      return ['Review product-page clarity, price/offer, proof, shipping promise, variant UX, and mobile add-to-cart usability.'];
    case 'CHECKOUT_PROBLEM':
      return ['Inspect cart and checkout friction, unexpected shipping/tax costs, payment failures, trust signals, and mobile checkout completion.'];
    case 'ECONOMICS_PROBLEM':
      return ['Use Shopify contribution economics to review price, COGS, fulfillment, fees, refunds, and target CPA; do not scale from Meta ROAS alone.'];
    case 'HEALTHY_FUNNEL':
      return ['Keep monitoring with the same attribution window; this verdict is diagnostic advice, not authorization to change budget.'];
    case 'NO_CLEAR_BOTTLENECK':
      return ['Keep collecting evidence and segment by ad, device, placement, and landing page before selecting a single cause.'];
    case 'NOT_ENOUGH_DATA':
      return ['Keep monitoring until prerequisite evidence and stage-specific sample minimums are available.'];
  }
}

export function evaluateFunnelDiagnosis(input: FunnelDiagnosisInput): FunnelDiagnosisResult {
  const evaluatedAt = input.evaluatedAt ?? new Date().toISOString();
  const m = Object.fromEntries(Object.entries(input.metrics).map(([key, value]) => [key, finiteNonNegative(value)])) as unknown as FunnelDiagnosisMetricsInput;
  const clickSource = m.outboundClicks > 0 ? 'outbound_clicks' : 'link_clicks';
  const diagnosticClicks = clickSource === 'outbound_clicks' ? m.outboundClicks : m.linkClicks;
  const metrics: FunnelStageMetrics = {
    linkCtr: guardedRatio(m.linkClicks, m.impressions),
    outboundCtr: guardedRatio(m.outboundClicks, m.impressions),
    creativeCtr: guardedRatio(diagnosticClicks, m.impressions),
    creativeCtrSource: clickSource,
    clickToLandingPageViewRate: guardedRatio(m.landingPageViews, diagnosticClicks),
    landingPageViewToAddToCartRate: guardedRatio(m.addToCart, m.landingPageViews),
    addToCartToCheckoutRate: guardedRatio(m.initiateCheckout, m.addToCart),
    checkoutToPurchaseRate: guardedRatio(m.purchases, m.initiateCheckout),
    cpa: m.purchases > 0 ? Number((m.spend / m.purchases).toFixed(2)) : null,
    roas: m.spend > 0 ? Number((m.purchaseValue / m.spend).toFixed(2)) : null,
  };
  const t = FUNNEL_DIAGNOSIS_THRESHOLDS;
  const evidence: DiagnosisEvidence[] = [
    { key: 'tracking_health', label: 'Tracking prerequisite', value: input.tracking.status, unit: 'status', sampleSufficient: input.tracking.diagnosisEligible, interpretation: 'PREREQUISITE' },
    { key: 'impressions', label: 'Impressions', value: m.impressions, unit: 'count', minimumSample: t.creative.minimumImpressions, sampleSufficient: m.impressions >= t.creative.minimumImpressions, interpretation: m.impressions >= t.creative.minimumImpressions ? 'HEALTHY' : 'INCONCLUSIVE' },
    { key: 'link_ctr', label: 'Link CTR', value: metrics.linkCtr, unit: 'ratio', numerator: m.linkClicks, denominator: m.impressions, minimumSample: t.creative.minimumImpressions, sampleSufficient: m.impressions >= t.creative.minimumImpressions, interpretation: rateInterpretation(metrics.linkCtr, m.impressions, t.creative.minimumImpressions, t.creative.badBelowOutboundCtr, t.creative.healthyAtOrAboveOutboundCtr) },
    { key: 'outbound_ctr', label: 'Outbound CTR (creative gate uses outbound when available, otherwise link)', value: metrics.outboundCtr, unit: 'ratio', numerator: m.outboundClicks, denominator: m.impressions, minimumSample: t.creative.minimumImpressions, badBelow: t.creative.badBelowOutboundCtr, healthyAtOrAbove: t.creative.healthyAtOrAboveOutboundCtr, sampleSufficient: m.impressions >= t.creative.minimumImpressions, interpretation: rateInterpretation(metrics.creativeCtr, m.impressions, t.creative.minimumImpressions, t.creative.badBelowOutboundCtr, t.creative.healthyAtOrAboveOutboundCtr) },
    { key: 'click_to_lpv', label: 'Outbound/link click → landing-page view', value: metrics.clickToLandingPageViewRate, unit: 'ratio', numerator: m.landingPageViews, denominator: diagnosticClicks, minimumSample: t.handoff.minimumOutboundClicks, badBelow: t.handoff.badBelowClickToLpv, healthyAtOrAbove: t.handoff.healthyAtOrAboveClickToLpv, sampleSufficient: diagnosticClicks >= t.handoff.minimumOutboundClicks, interpretation: rateInterpretation(metrics.clickToLandingPageViewRate, diagnosticClicks, t.handoff.minimumOutboundClicks, t.handoff.badBelowClickToLpv, t.handoff.healthyAtOrAboveClickToLpv) },
    { key: 'lpv_to_atc', label: 'Landing-page view → add to cart', value: metrics.landingPageViewToAddToCartRate, unit: 'ratio', numerator: m.addToCart, denominator: m.landingPageViews, minimumSample: t.productPage.minimumLandingPageViews, badBelow: t.productPage.badBelowLpvToAtc, healthyAtOrAbove: t.productPage.healthyAtOrAboveLpvToAtc, sampleSufficient: m.landingPageViews >= t.productPage.minimumLandingPageViews, interpretation: rateInterpretation(metrics.landingPageViewToAddToCartRate, m.landingPageViews, t.productPage.minimumLandingPageViews, t.productPage.badBelowLpvToAtc, t.productPage.healthyAtOrAboveLpvToAtc) },
    { key: 'atc_to_checkout', label: 'Add to cart → checkout', value: metrics.addToCartToCheckoutRate, unit: 'ratio', numerator: m.initiateCheckout, denominator: m.addToCart, minimumSample: t.checkoutStart.minimumAddToCarts, badBelow: t.checkoutStart.badBelowAtcToCheckout, healthyAtOrAbove: t.checkoutStart.healthyAtOrAboveAtcToCheckout, sampleSufficient: m.addToCart >= t.checkoutStart.minimumAddToCarts, interpretation: rateInterpretation(metrics.addToCartToCheckoutRate, m.addToCart, t.checkoutStart.minimumAddToCarts, t.checkoutStart.badBelowAtcToCheckout, t.checkoutStart.healthyAtOrAboveAtcToCheckout) },
    { key: 'checkout_to_purchase', label: 'Checkout → purchase', value: metrics.checkoutToPurchaseRate, unit: 'ratio', numerator: m.purchases, denominator: m.initiateCheckout, minimumSample: t.checkoutComplete.minimumCheckouts, badBelow: t.checkoutComplete.badBelowCheckoutToPurchase, healthyAtOrAbove: t.checkoutComplete.healthyAtOrAboveCheckoutToPurchase, sampleSufficient: m.initiateCheckout >= t.checkoutComplete.minimumCheckouts, interpretation: rateInterpretation(metrics.checkoutToPurchaseRate, m.initiateCheckout, t.checkoutComplete.minimumCheckouts, t.checkoutComplete.badBelowCheckoutToPurchase, t.checkoutComplete.healthyAtOrAboveCheckoutToPurchase) },
    { key: 'cpa', label: 'Meta CPA (descriptive only)', value: metrics.cpa, unit: 'currency', numerator: m.spend, denominator: m.purchases, sampleSufficient: m.purchases > 0, interpretation: 'INCONCLUSIVE' },
    { key: 'roas', label: 'Meta ROAS (descriptive only)', value: metrics.roas, unit: 'ratio', numerator: m.purchaseValue, denominator: m.spend, sampleSufficient: m.spend > 0, interpretation: 'INCONCLUSIVE' },
    { key: 'shopify_contribution_profit', label: 'Shopify contribution profit after ads', value: input.economics?.contributionProfit ?? null, unit: 'currency', minimumSample: t.economics.minimumAttributedOrders, sampleSufficient: Boolean(input.economics?.status === 'READY' && input.economics.attributionReliable && input.economics.attributedOrders >= t.economics.minimumAttributedOrders), interpretation: input.economics?.status === 'READY' && input.economics.attributionReliable && input.economics.attributedOrders >= t.economics.minimumAttributedOrders ? (input.economics.contributionProfit !== null && input.economics.contributionProfit < 0 ? 'PROBLEM' : 'HEALTHY') : 'INCONCLUSIVE' },
  ];

  let primaryDiagnosis: FunnelDiagnosis;
  let severity: DiagnosisSeverity = 'INFO';
  let confidence: DiagnosisConfidence = 'LOW';
  let reasons: string[];
  const noDelivery = m.impressions === 0 && m.spend === 0;

  if (noDelivery) {
    primaryDiagnosis = 'NOT_ENOUGH_DATA';
    reasons = ['No delivery exists in this period, so there is no funnel performance to diagnose.'];
  } else if (input.tracking.status === 'CRITICAL' || input.tracking.status === 'WARNING') {
    primaryDiagnosis = 'TRACKING_PROBLEM';
    severity = input.tracking.status === 'CRITICAL' ? 'CRITICAL' : 'WARNING';
    confidence = input.tracking.status === 'CRITICAL' ? 'HIGH' : 'MEDIUM';
    reasons = input.tracking.reasons.length ? input.tracking.reasons : [`Tracking health is ${input.tracking.status}; downstream conversion diagnosis is not reliable.`];
  } else if (!input.tracking.diagnosisEligible) {
    primaryDiagnosis = 'NOT_ENOUGH_DATA';
    reasons = ['Tracking evidence is incomplete, so downstream funnel stages are intentionally not diagnosed.', ...input.tracking.reasons];
  } else if (m.impressions < t.creative.minimumImpressions || metrics.creativeCtr === null) {
    primaryDiagnosis = 'NOT_ENOUGH_DATA';
    reasons = [`Creative diagnosis requires at least ${t.creative.minimumImpressions} impressions.`];
  } else if (metrics.creativeCtr < t.creative.badBelowOutboundCtr) {
    primaryDiagnosis = 'CREATIVE_PROBLEM'; severity = 'WARNING';
    confidence = confidenceForProblem(metrics.creativeCtr, t.creative.badBelowOutboundCtr, m.impressions, t.creative.minimumImpressions);
    reasons = [`${clickSource === 'outbound_clicks' ? 'Outbound' : 'Link'} CTR ${(metrics.creativeCtr * 100).toFixed(2)}% is below the conservative ${(t.creative.badBelowOutboundCtr * 100).toFixed(2)}% problem threshold with ${m.impressions} impressions.`];
  } else if (metrics.creativeCtr < t.creative.healthyAtOrAboveOutboundCtr) {
    primaryDiagnosis = 'NO_CLEAR_BOTTLENECK';
    reasons = ['Creative click-through rate is in the conservative grey zone, so later-stage attribution would overstate certainty.'];
  } else if (diagnosticClicks < t.handoff.minimumOutboundClicks || metrics.clickToLandingPageViewRate === null) {
    primaryDiagnosis = 'NOT_ENOUGH_DATA';
    reasons = [`Traffic/site handoff diagnosis requires at least ${t.handoff.minimumOutboundClicks} outbound or link clicks.`];
  } else if (metrics.clickToLandingPageViewRate < t.handoff.badBelowClickToLpv) {
    primaryDiagnosis = 'TRAFFIC_OR_SITE_HANDOFF_PROBLEM'; severity = 'WARNING';
    confidence = confidenceForProblem(metrics.clickToLandingPageViewRate, t.handoff.badBelowClickToLpv, diagnosticClicks, t.handoff.minimumOutboundClicks);
    reasons = [`Only ${(metrics.clickToLandingPageViewRate * 100).toFixed(1)}% of ${diagnosticClicks} measured clicks became landing-page views, below ${(t.handoff.badBelowClickToLpv * 100).toFixed(0)}%.`];
  } else if (metrics.clickToLandingPageViewRate < t.handoff.healthyAtOrAboveClickToLpv) {
    primaryDiagnosis = 'NO_CLEAR_BOTTLENECK';
    reasons = ['Click-to-landing-page-view rate is neither clearly weak nor clearly healthy at the configured conservative thresholds.'];
  } else if (m.landingPageViews < t.productPage.minimumLandingPageViews || metrics.landingPageViewToAddToCartRate === null) {
    primaryDiagnosis = 'NOT_ENOUGH_DATA';
    reasons = [`Product-page diagnosis requires at least ${t.productPage.minimumLandingPageViews} landing-page views.`];
  } else if (metrics.landingPageViewToAddToCartRate < t.productPage.badBelowLpvToAtc) {
    primaryDiagnosis = 'PRODUCT_PAGE_OR_OFFER_PROBLEM'; severity = 'WARNING';
    confidence = confidenceForProblem(metrics.landingPageViewToAddToCartRate, t.productPage.badBelowLpvToAtc, m.landingPageViews, t.productPage.minimumLandingPageViews);
    reasons = [`Landing-page-view to add-to-cart rate ${(metrics.landingPageViewToAddToCartRate * 100).toFixed(1)}% is below ${(t.productPage.badBelowLpvToAtc * 100).toFixed(0)}% with ${m.landingPageViews} landing-page views.`];
  } else if (metrics.landingPageViewToAddToCartRate < t.productPage.healthyAtOrAboveLpvToAtc) {
    primaryDiagnosis = 'NO_CLEAR_BOTTLENECK';
    reasons = ['Product-page conversion is in the conservative grey zone; the evidence does not isolate a page or offer problem.'];
  } else if (m.addToCart < t.checkoutStart.minimumAddToCarts || metrics.addToCartToCheckoutRate === null) {
    primaryDiagnosis = 'NOT_ENOUGH_DATA';
    reasons = [`Checkout-start diagnosis requires at least ${t.checkoutStart.minimumAddToCarts} add-to-cart events.`];
  } else if (metrics.addToCartToCheckoutRate < t.checkoutStart.badBelowAtcToCheckout) {
    primaryDiagnosis = 'CHECKOUT_PROBLEM'; severity = 'WARNING';
    confidence = confidenceForProblem(metrics.addToCartToCheckoutRate, t.checkoutStart.badBelowAtcToCheckout, m.addToCart, t.checkoutStart.minimumAddToCarts);
    reasons = [`Only ${(metrics.addToCartToCheckoutRate * 100).toFixed(1)}% of add-to-cart events reached checkout, below ${(t.checkoutStart.badBelowAtcToCheckout * 100).toFixed(0)}%.`];
  } else if (metrics.addToCartToCheckoutRate < t.checkoutStart.healthyAtOrAboveAtcToCheckout) {
    primaryDiagnosis = 'NO_CLEAR_BOTTLENECK';
    reasons = ['Add-to-cart to checkout rate is in the conservative grey zone.'];
  } else if (m.initiateCheckout < t.checkoutComplete.minimumCheckouts || metrics.checkoutToPurchaseRate === null) {
    primaryDiagnosis = 'NOT_ENOUGH_DATA';
    reasons = [`Checkout-completion diagnosis requires at least ${t.checkoutComplete.minimumCheckouts} checkout events.`];
  } else if (metrics.checkoutToPurchaseRate < t.checkoutComplete.badBelowCheckoutToPurchase) {
    primaryDiagnosis = 'CHECKOUT_PROBLEM'; severity = 'WARNING';
    confidence = confidenceForProblem(metrics.checkoutToPurchaseRate, t.checkoutComplete.badBelowCheckoutToPurchase, m.initiateCheckout, t.checkoutComplete.minimumCheckouts);
    reasons = [`Checkout-to-purchase rate ${(metrics.checkoutToPurchaseRate * 100).toFixed(1)}% is below ${(t.checkoutComplete.badBelowCheckoutToPurchase * 100).toFixed(0)}%.`];
  } else if (metrics.checkoutToPurchaseRate < t.checkoutComplete.healthyAtOrAboveCheckoutToPurchase) {
    primaryDiagnosis = 'NO_CLEAR_BOTTLENECK';
    reasons = ['Checkout completion is in the conservative grey zone.'];
  } else if (input.economics?.status === 'READY' && input.economics.attributionReliable
    && input.economics.attributedOrders >= t.economics.minimumAttributedOrders
    && input.economics.contributionProfit !== null && input.economics.contributionProfit < 0) {
    primaryDiagnosis = 'ECONOMICS_PROBLEM'; severity = 'CRITICAL'; confidence = 'HIGH';
    reasons = [`Reliable Shopify reconciliation shows ${input.economics.attributedOrders} attributed orders and negative contribution profit after ads (${input.economics.contributionProfit.toFixed(2)}).`];
  } else {
    const allStagesHealthy = evidence.filter(item => ['outbound_ctr', 'click_to_lpv', 'lpv_to_atc', 'atc_to_checkout', 'checkout_to_purchase'].includes(item.key)).every(item => item.interpretation === 'HEALTHY');
    primaryDiagnosis = allStagesHealthy ? 'HEALTHY_FUNNEL' : 'NO_CLEAR_BOTTLENECK';
    confidence = allStagesHealthy ? 'MEDIUM' : 'LOW';
    reasons = [allStagesHealthy
      ? 'All measured funnel stages clear the configured conservative healthy thresholds; this does not independently prove profitability.'
      : 'No single stage has enough evidence to be isolated as the primary bottleneck.'];
  }

  if (input.tracking.status !== 'HEALTHY' && input.tracking.diagnosisEligible
    && primaryDiagnosis !== 'NOT_ENOUGH_DATA' && primaryDiagnosis !== 'TRACKING_PROBLEM') {
    if (confidence === 'HIGH') confidence = 'MEDIUM';
    reasons = [...reasons, 'Observable Meta and Shopify evidence is sufficient for advice-only diagnosis, but advanced tracking diagnostics remain incomplete; scaling stays blocked.'];
  }

  const freshnessHours = hoursBetween(evaluatedAt, input.period.sourceCollectedAt);
  return {
    scope: input.scope,
    primaryDiagnosis,
    severity,
    confidence,
    metrics,
    evidence,
    reasons,
    recommendations: recommendationFor(primaryDiagnosis),
    evaluatedAt,
    period: input.period,
    freshness: { hours: freshnessHours, stale: freshnessHours > t.staleAfterHours },
    automationPolicy: AUTOMATION_POLICY,
  };
}

export function diagnosisInputFromCampaign(input: {
  accountId: string;
  campaign: EnrichedCampaign;
  datePreset: DatePreset;
  tracking: TrackingHealthSnapshot;
  economics: CampaignEconomicsResult | null;
}): FunnelDiagnosisInput {
  const { campaign, economics, tracking } = input;
  return {
    scope: { level: 'campaign', id: campaign.id, name: campaign.name },
    period: {
      preset: input.datePreset,
      start: campaign.date_start ?? tracking.periodStart,
      end: campaign.date_stop ?? tracking.periodEnd,
      sourceCollectedAt: tracking.sourceCollectedAt,
    },
    tracking: {
      status: tracking.status,
      diagnosisEligible: tracking.diagnosisEligible ?? tracking.status === 'HEALTHY',
      checkedAt: tracking.checkedAt,
      reasons: tracking.reasons,
    },
    metrics: metricsInput(campaign),
    economics: economics ? {
      status: economics.status,
      attributionReliable: economics.status === 'READY',
      attributedOrders: economics.shopify.attributed_orders,
      contributionProfit: economics.actual.contribution_profit,
      targetCpa: economics.projected?.target_cpa ?? null,
      actualCpa: economics.actual.actual_cpa,
      actualRoas: economics.actual.actual_roas,
    } : null,
  };
}

export function metricsInput(metrics: EnrichedMetaMetrics): FunnelDiagnosisMetricsInput {
  return {
    spend: Number(metrics.spend) || 0,
    impressions: metrics.impressions,
    linkClicks: metrics.link_clicks,
    outboundClicks: metrics.outbound_clicks,
    landingPageViews: metrics.landing_page_views,
    addToCart: metrics.add_to_cart,
    initiateCheckout: metrics.initiate_checkout,
    purchases: metrics.purchases,
    purchaseValue: Number(metrics.purchase_value) || 0,
  };
}

export function aggregateMetrics(campaigns: EnrichedCampaign[]): FunnelDiagnosisMetricsInput {
  return campaigns.reduce((total, campaign) => {
    const current = metricsInput(campaign);
    for (const key of Object.keys(total) as Array<keyof FunnelDiagnosisMetricsInput>) total[key] += current[key];
    return total;
  }, { spend: 0, impressions: 0, linkClicks: 0, outboundClicks: 0, landingPageViews: 0, addToCart: 0, initiateCheckout: 0, purchases: 0, purchaseValue: 0 });
}

export function evaluateFunnelDiagnosisSet(input: {
  accountId: string;
  accountName?: string;
  datePreset: DatePreset;
  campaigns: EnrichedCampaign[];
  tracking: TrackingHealthSnapshot;
  economics: Record<string, CampaignEconomicsResult>;
  evaluatedAt?: string;
}): { account: FunnelDiagnosisResult; campaigns: FunnelDiagnosisResult[] } {
  const evaluatedAt = input.evaluatedAt ?? new Date().toISOString();
  const period = {
    preset: input.datePreset,
    start: input.tracking.periodStart,
    end: input.tracking.periodEnd,
    sourceCollectedAt: input.tracking.sourceCollectedAt,
  };
  const tracking = {
    status: input.tracking.status,
    diagnosisEligible: input.tracking.diagnosisEligible ?? input.tracking.status === 'HEALTHY',
    checkedAt: input.tracking.checkedAt,
    reasons: input.tracking.reasons,
  };
  const account = evaluateFunnelDiagnosis({
    scope: { level: 'account', id: input.accountId, name: input.accountName ?? 'Meta ad account' },
    period,
    evaluatedAt,
    tracking,
    metrics: aggregateMetrics(input.campaigns),
    economics: null,
  });
  const campaigns = input.campaigns.map(campaign => evaluateFunnelDiagnosis({
    ...diagnosisInputFromCampaign({
      accountId: input.accountId,
      campaign,
      datePreset: input.datePreset,
      tracking: input.tracking,
      economics: input.economics[campaign.id] ?? null,
    }),
    evaluatedAt,
  }));
  return { account, campaigns };
}
