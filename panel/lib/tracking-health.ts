export type TrackingHealthStatus = 'HEALTHY' | 'WARNING' | 'CRITICAL' | 'NOT_ENOUGH_DATA';
export type TrackingCheckKey =
  | 'meta_reachability' | 'pixel_configuration' | 'funnel_events' | 'purchase_value'
  | 'shopify_meta_count' | 'shopify_meta_revenue' | 'currency'
  | 'browser_server' | 'deduplication' | 'event_match_quality' | 'event_delay' | 'duplicate_events'
  | 'freshness';

export interface TrackingCheck {
  key: TrackingCheckKey;
  status: TrackingHealthStatus;
  explanation: string;
  evidence: Record<string, string | number | boolean | null>;
  observable: boolean;
}

export interface TrackingHealthInput {
  periodStart: string;
  periodEnd: string;
  checkedAt?: string;
  sourceCollectedAt?: string;
  metaReachable: boolean | null;
  pixelConfigured: boolean | null;
  pixelCount?: number | null;
  pixelConfigurationExplanation?: string;
  meta: {
    impressions: number; landingPageViews: number; addToCart: number; initiateCheckout: number;
    purchases: number; purchaseValue: number; currency: string | null;
  };
  shopify: {
    orders: number; netRevenue: number; currency: string | null;
    refunds: number; cancellations: number; sourceComplete: boolean;
  };
  diagnostics?: Partial<Record<'browserServer' | 'deduplication' | 'eventMatchQuality' | 'eventDelay' | 'duplicateEvents', {
    status: Exclude<TrackingHealthStatus, 'NOT_ENOUGH_DATA'>;
    explanation: string;
    value?: string | number | boolean | null;
  }>>;
  minimumPurchases?: number;
  staleAfterHours?: number;
}

export interface TrackingHealthSnapshot {
  status: TrackingHealthStatus;
  diagnosisEligible: boolean;
  scalingEligible: boolean;
  reasons: string[];
  checks: TrackingCheck[];
  periodStart: string;
  periodEnd: string;
  checkedAt: string;
  sourceCollectedAt: string;
  freshnessHours: number;
  source: 'meta_shopify_read_only';
  totals: TrackingHealthInput['meta'] & {
    shopifyOrders: number; shopifyNetRevenue: number; shopifyRefunds: number; shopifyCancellations: number;
  };
}

const rank: Record<TrackingHealthStatus, number> = { NOT_ENOUGH_DATA: 0, HEALTHY: 1, WARNING: 2, CRITICAL: 3 };
const money = (value: number) => Number(value.toFixed(2));
const deltaRate = (a: number, b: number) => Math.abs(a - b) / Math.max(a, b, 1);

function check(key: TrackingCheckKey, status: TrackingHealthStatus, explanation: string,
  evidence: TrackingCheck['evidence'] = {}, observable = true): TrackingCheck {
  return { key, status, explanation, evidence, observable };
}

export function evaluateTrackingHealth(input: TrackingHealthInput): TrackingHealthSnapshot {
  const now = input.checkedAt ?? new Date().toISOString();
  const collected = input.sourceCollectedAt ?? now;
  const freshnessHours = Math.max(0, (Date.parse(now) - Date.parse(collected)) / 3_600_000);
  const minimum = input.minimumPurchases ?? 5;
  const staleAfter = input.staleAfterHours ?? 36;
  const checks: TrackingCheck[] = [];

  checks.push(input.metaReachable === null
    ? check('meta_reachability', 'NOT_ENOUGH_DATA', 'Meta API reachability was not observed.', {}, false)
    : check('meta_reachability', input.metaReachable ? 'HEALTHY' : 'CRITICAL', input.metaReachable ? 'Meta reporting API was reachable.' : 'Meta reporting API could not be reached.', { reachable: input.metaReachable }));
  checks.push(input.pixelConfigured === null
    ? check(
      'pixel_configuration',
      'NOT_ENOUGH_DATA',
      input.pixelConfigurationExplanation ?? 'Pixel/dataset configuration is not visible with the current permissions.',
      { pixel_count: input.pixelCount ?? null },
      false,
    )
    : check(
      'pixel_configuration',
      input.pixelConfigured ? 'HEALTHY' : 'CRITICAL',
      input.pixelConfigurationExplanation ?? (input.pixelConfigured
        ? 'At least one Meta Pixel/dataset is configured.'
        : 'Meta explicitly reports that no Pixel/dataset is configured for this ad account.'),
      { pixel_count: input.pixelCount ?? 0 },
    ));

  const m = input.meta;
  const s = input.shopify;
  const funnelVolume = m.impressions + m.landingPageViews + m.addToCart + m.initiateCheckout + m.purchases;
  if (funnelVolume === 0) {
    checks.push(check('funnel_events', 'NOT_ENOUGH_DATA', 'No campaign delivery or funnel events exist in this period.', { impressions: m.impressions, purchases: m.purchases }));
  } else if (m.purchases > m.initiateCheckout && m.initiateCheckout > 0) {
    checks.push(check('funnel_events', 'WARNING', 'Purchase events exceed checkout events; attribution windows or event instrumentation may differ.', { purchases: m.purchases, checkouts: m.initiateCheckout }));
  } else {
    checks.push(check('funnel_events', 'HEALTHY', 'Observable funnel event counts are internally plausible.', { impressions: m.impressions, landing_page_views: m.landingPageViews, add_to_cart: m.addToCart, checkouts: m.initiateCheckout, purchases: m.purchases }));
  }

  if (m.purchases === 0) checks.push(check('purchase_value', 'NOT_ENOUGH_DATA', 'No Meta purchases are available to validate value reporting.', { purchases: 0 }));
  else if (m.purchaseValue <= 0) checks.push(check('purchase_value', 'CRITICAL', 'Meta reports purchases without positive purchase value.', { purchases: m.purchases, purchase_value: m.purchaseValue }));
  else checks.push(check('purchase_value', 'HEALTHY', 'Meta purchase count and value are positive.', { purchases: m.purchases, purchase_value: money(m.purchaseValue) }));

  const totalSample = Math.max(m.purchases, s.orders);
  if (!s.sourceComplete) {
    checks.push(check('shopify_meta_count', 'NOT_ENOUGH_DATA', 'Shopify source coverage is incomplete; count comparison is not reliable.', { meta_purchases: m.purchases, shopify_orders: s.orders }));
    checks.push(check('shopify_meta_revenue', 'NOT_ENOUGH_DATA', 'Shopify source coverage is incomplete; revenue comparison is not reliable.', { meta_value: money(m.purchaseValue), shopify_net_revenue: money(s.netRevenue) }));
  } else if (m.purchases === 0 && s.orders === 0) {
    checks.push(check('shopify_meta_count', 'NOT_ENOUGH_DATA', 'Both Shopify and Meta have zero purchases in the same period.', { meta_purchases: 0, shopify_orders: 0 }));
    checks.push(check('shopify_meta_revenue', 'NOT_ENOUGH_DATA', 'Both sources have zero purchase revenue in the same period.', { meta_value: 0, shopify_net_revenue: 0 }));
  } else if (totalSample < minimum) {
    checks.push(check('shopify_meta_count', 'NOT_ENOUGH_DATA', `At least ${minimum} purchases are required for discrepancy scoring.`, { meta_purchases: m.purchases, shopify_orders: s.orders, minimum }));
    checks.push(check('shopify_meta_revenue', 'NOT_ENOUGH_DATA', `At least ${minimum} purchases are required for revenue discrepancy scoring.`, { meta_value: money(m.purchaseValue), shopify_net_revenue: money(s.netRevenue), minimum }));
  } else {
    const countDelta = deltaRate(m.purchases, s.orders);
    const revenueDelta = deltaRate(m.purchaseValue, s.netRevenue);
    const countStatus: TrackingHealthStatus = countDelta >= .4 ? 'CRITICAL' : countDelta >= .2 ? 'WARNING' : 'HEALTHY';
    const revenueStatus: TrackingHealthStatus = revenueDelta >= .4 ? 'CRITICAL' : revenueDelta >= .2 ? 'WARNING' : 'HEALTHY';
    checks.push(check('shopify_meta_count', countStatus, countStatus === 'HEALTHY' ? 'Shopify and Meta purchase counts are reasonably aligned.' : 'Shopify and Meta purchase counts differ materially; Shopify remains the financial truth.', { meta_purchases: m.purchases, shopify_orders: s.orders, discrepancy_percent: money(countDelta * 100) }));
    checks.push(check('shopify_meta_revenue', revenueStatus, revenueStatus === 'HEALTHY' ? 'Shopify net revenue and Meta purchase value are reasonably aligned.' : 'Shopify net revenue and Meta attributed value differ materially; refunds, cancellations, and attribution windows can contribute.', { meta_value: money(m.purchaseValue), shopify_net_revenue: money(s.netRevenue), refunds: money(s.refunds), cancellations: s.cancellations, discrepancy_percent: money(revenueDelta * 100) }));
  }

  if (m.currency && s.currency && m.currency !== s.currency) checks.push(check('currency', 'CRITICAL', 'Meta and Shopify currencies do not match, so revenue comparison is unsafe.', { meta_currency: m.currency, shopify_currency: s.currency }));
  else if (!m.currency || !s.currency) checks.push(check('currency', 'NOT_ENOUGH_DATA', 'Currency could not be observed on both sources.', { meta_currency: m.currency, shopify_currency: s.currency }, false));
  else checks.push(check('currency', 'HEALTHY', 'Meta and Shopify report the same currency.', { currency: m.currency }));

  const diagnosticKeys = [
    ['browser_server', 'browserServer'], ['deduplication', 'deduplication'], ['event_match_quality', 'eventMatchQuality'],
    ['event_delay', 'eventDelay'], ['duplicate_events', 'duplicateEvents'],
  ] as const;
  for (const [key, field] of diagnosticKeys) {
    const diagnostic = input.diagnostics?.[field];
    checks.push(diagnostic
      ? check(key, diagnostic.status, diagnostic.explanation, { value: diagnostic.value ?? null })
      : check(key, 'NOT_ENOUGH_DATA', `${key.replaceAll('_', ' ')} diagnostics are not exposed by the available API response.`, {}, false));
  }

  checks.push(check('freshness', freshnessHours > staleAfter ? 'CRITICAL' : freshnessHours > staleAfter / 2 ? 'WARNING' : 'HEALTHY',
    freshnessHours > staleAfter ? 'Tracking evidence is stale and cannot support scaling.' : 'Tracking evidence freshness is within the configured window.',
    { freshness_hours: money(freshnessHours), stale_after_hours: staleAfter }));

  const requiredTrackingChecks: TrackingCheckKey[] = [
    'meta_reachability', 'pixel_configuration', 'browser_server', 'deduplication',
    'event_match_quality', 'event_delay', 'duplicate_events',
  ];
  const observableDecisionChecks = checks.filter(item => item.observable && item.key !== 'meta_reachability');
  const worst = checks.reduce<TrackingHealthStatus>((status, item) => rank[item.status] > rank[status] ? item.status : status, 'NOT_ENOUGH_DATA');
  const hasEvidence = observableDecisionChecks.some(item => item.status === 'HEALTHY' || item.status === 'WARNING' || item.status === 'CRITICAL');
  const requiredEvidenceMissing = checks.some(item => requiredTrackingChecks.includes(item.key) && item.status === 'NOT_ENOUGH_DATA');
  const diagnosisEligible = worst !== 'CRITICAL'
    && worst !== 'WARNING'
    && hasEvidence
    && totalSample >= minimum
    && s.sourceComplete;
  const status = worst === 'CRITICAL'
    ? 'CRITICAL'
    : worst === 'WARNING'
      ? 'WARNING'
      : !requiredEvidenceMissing && diagnosisEligible
        ? 'HEALTHY'
        : 'NOT_ENOUGH_DATA';
  const reasons = checks.filter(item => item.status === 'CRITICAL' || item.status === 'WARNING' || (status === 'NOT_ENOUGH_DATA' && item.status === 'NOT_ENOUGH_DATA')).map(item => item.explanation);

  return {
    status, diagnosisEligible, scalingEligible: status === 'HEALTHY', reasons, checks,
    periodStart: input.periodStart, periodEnd: input.periodEnd, checkedAt: now,
    sourceCollectedAt: collected, freshnessHours: money(freshnessHours), source: 'meta_shopify_read_only',
    totals: { ...m, shopifyOrders: s.orders, shopifyNetRevenue: money(s.netRevenue), shopifyRefunds: money(s.refunds), shopifyCancellations: s.cancellations },
  };
}

export function trackingBlocksScaling(status: TrackingHealthStatus | null | undefined): boolean {
  return status !== 'HEALTHY';
}
