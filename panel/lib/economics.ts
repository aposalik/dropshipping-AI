export interface ProductEconomicsProfile {
  store_id: number;
  product_id: string;
  variant_id: string;
  product_title: string;
  currency: string;
  selling_price: number | null;
  supplier_cost: number | null;
  inbound_freight: number | null;
  prep_receiving: number | null;
  pick_pack: number | null;
  outbound_shipping: number | null;
  payment_fee_percent: number | null;
  payment_fee_fixed: number | null;
  refund_reserve_percent: number | null;
  average_discount_percent: number | null;
  other_variable_cost: number | null;
  target_profit_margin_percent: number | null;
}

export interface CampaignProductMapping {
  account_id: string;
  campaign_id: string;
  campaign_name: string;
  store_id: number;
  product_id: string;
  variant_id: string;
  product_title: string;
  match_method: 'manual' | 'campaign_created' | 'destination_url';
  confirmed: boolean;
}

export interface NormalizedOrderLine {
  line_item_id: string;
  product_id: string;
  variant_id: string;
  title: string;
  quantity: number;
  refunded_quantity: number;
  unit_price: number;
  total_discount: number;
  refund_amount: number;
}

export interface ReconciliationOrder {
  order_id: string;
  order_name: string;
  store_id: number;
  created_at: string;
  currency: string;
  financial_status: string;
  cancelled_at: string | null;
  landing_site: string;
  referring_site: string;
  gross_revenue: number;
  discounts: number;
  refunds: number;
  net_revenue: number;
  line_items: NormalizedOrderLine[];
}

export interface ProjectedEconomics {
  complete: boolean;
  missing_fields: string[];
  expected_net_revenue: number | null;
  variable_cost_before_ads: number | null;
  contribution_before_ads: number | null;
  break_even_cpa: number | null;
  target_cpa: number | null;
  break_even_roas: number | null;
  target_roas: number | null;
}

export interface CampaignEconomicsResult {
  status: 'NOT_LINKED' | 'COST_DATA_INCOMPLETE' | 'ATTRIBUTION_INCOMPLETE' | 'READY';
  safe_to_scale: boolean;
  tracking_health?: 'HEALTHY' | 'WARNING' | 'CRITICAL' | 'NOT_ENOUGH_DATA';
  reasons: string[];
  mapping: CampaignProductMapping | null;
  projected: ProjectedEconomics | null;
  shopify: {
    attributed_orders: number;
    attributed_units: number;
    gross_revenue: number;
    discounts: number;
    refunds: number;
    net_revenue: number;
    unattributed_product_orders: number;
  };
  meta: { purchases: number; purchase_value: number; spend: number };
  reconciliation: {
    purchase_difference: number;
    revenue_difference: number;
    purchase_match_rate: number | null;
  };
  actual: {
    product_and_fulfillment_cost: number | null;
    payment_cost: number | null;
    refund_reserve: number | null;
    contribution_before_ads: number | null;
    contribution_profit: number | null;
    margin_percent: number | null;
    actual_cpa: number | null;
    actual_roas: number | null;
  };
}

export function applyTrackingHealthGate(
  economics: CampaignEconomicsResult,
  trackingStatus: 'HEALTHY' | 'WARNING' | 'CRITICAL' | 'NOT_ENOUGH_DATA' | null,
): CampaignEconomicsResult {
  const status = trackingStatus ?? 'NOT_ENOUGH_DATA';
  if (status === 'HEALTHY') return { ...economics, tracking_health: status };
  return {
    ...economics,
    safe_to_scale: false,
    tracking_health: status,
    reasons: [...economics.reasons, `Scaling blocked: tracking health is ${status}.`],
  };
}

const REQUIRED_PROFILE_FIELDS: Array<keyof ProductEconomicsProfile> = [
  'selling_price', 'supplier_cost', 'inbound_freight', 'prep_receiving',
  'pick_pack', 'outbound_shipping', 'payment_fee_percent', 'payment_fee_fixed',
  'refund_reserve_percent', 'average_discount_percent', 'other_variable_cost',
  'target_profit_margin_percent',
];

function money(value: number): number {
  return Number(value.toFixed(2));
}

function percentage(value: number | null): number {
  return (value ?? 0) / 100;
}

export function calculateProjectedEconomics(profile: ProductEconomicsProfile): ProjectedEconomics {
  const missing = REQUIRED_PROFILE_FIELDS.filter(field => {
    const value = profile[field];
    return value === null || typeof value !== 'number' || !Number.isFinite(value) || value < 0;
  }).map(String);

  if (missing.length > 0) {
    return {
      complete: false,
      missing_fields: missing,
      expected_net_revenue: null,
      variable_cost_before_ads: null,
      contribution_before_ads: null,
      break_even_cpa: null,
      target_cpa: null,
      break_even_roas: null,
      target_roas: null,
    };
  }

  const sellingPrice = profile.selling_price!;
  const expectedNetRevenue = sellingPrice * (1 - percentage(profile.average_discount_percent));
  const paymentCost = expectedNetRevenue * percentage(profile.payment_fee_percent) + profile.payment_fee_fixed!;
  const refundReserve = expectedNetRevenue * percentage(profile.refund_reserve_percent);
  const variableCost = profile.supplier_cost! + profile.inbound_freight! + profile.prep_receiving!
    + profile.pick_pack! + profile.outbound_shipping! + profile.other_variable_cost!
    + paymentCost + refundReserve;
  const contribution = expectedNetRevenue - variableCost;
  const targetProfit = expectedNetRevenue * percentage(profile.target_profit_margin_percent);
  const targetCpa = Math.max(0, contribution - targetProfit);

  return {
    complete: true,
    missing_fields: [],
    expected_net_revenue: money(expectedNetRevenue),
    variable_cost_before_ads: money(variableCost),
    contribution_before_ads: money(contribution),
    break_even_cpa: contribution > 0 ? money(contribution) : 0,
    target_cpa: money(targetCpa),
    break_even_roas: contribution > 0 ? money(expectedNetRevenue / contribution) : null,
    target_roas: targetCpa > 0 ? money(expectedNetRevenue / targetCpa) : null,
  };
}

function attributionValues(landingSite: string): { campaign: string[]; content: string[] } {
  if (!landingSite) return { campaign: [], content: [] };
  try {
    const url = new URL(landingSite, 'https://shop.invalid');
    return {
      campaign: [
        url.searchParams.get('utm_campaign'),
        url.searchParams.get('campaign_id'),
        url.searchParams.get('fb_campaign_id'),
      ].filter((value): value is string => Boolean(value)).map(value => value.trim().toLowerCase()),
      content: [url.searchParams.get('utm_content'), url.searchParams.get('ad_id')]
        .filter((value): value is string => Boolean(value)).map(value => value.trim().toLowerCase()),
    };
  } catch {
    return { campaign: [], content: [] };
  }
}

export function isOrderAttributedToCampaign(order: ReconciliationOrder, mapping: CampaignProductMapping): boolean {
  const values = attributionValues(order.landing_site);
  const campaignId = mapping.campaign_id.toLowerCase();
  const campaignName = mapping.campaign_name.trim().toLowerCase();
  return values.campaign.includes(campaignId) || (campaignName.length > 0 && values.campaign.includes(campaignName));
}

function matchingLines(order: ReconciliationOrder, mapping: CampaignProductMapping): NormalizedOrderLine[] {
  return order.line_items.filter(line =>
    line.product_id === mapping.product_id
    && (!mapping.variant_id || line.variant_id === mapping.variant_id),
  );
}

function isValidOrder(order: ReconciliationOrder): boolean {
  if (order.cancelled_at) return false;
  return !['voided', 'refunded'].includes(order.financial_status.toLowerCase());
}

export function reconcileCampaignEconomics(input: {
  mapping: CampaignProductMapping | null;
  profile: ProductEconomicsProfile | null;
  orders: ReconciliationOrder[];
  meta: { purchases: number; purchase_value: number; spend: number };
}): CampaignEconomicsResult {
  const { mapping, profile, meta } = input;
  const emptyShopify = {
    attributed_orders: 0, attributed_units: 0, gross_revenue: 0,
    discounts: 0, refunds: 0, net_revenue: 0, unattributed_product_orders: 0,
  };
  const emptyActual = {
    product_and_fulfillment_cost: null, payment_cost: null, refund_reserve: null,
    contribution_before_ads: null, contribution_profit: null, margin_percent: null,
    actual_cpa: null, actual_roas: null,
  };

  if (!mapping || !mapping.confirmed) {
    return {
      status: 'NOT_LINKED', safe_to_scale: false,
      reasons: [mapping ? 'Suggested product mapping requires human confirmation.' : 'Campaign is not linked to a Shopify product.'],
      mapping, projected: null, shopify: emptyShopify, meta,
      reconciliation: { purchase_difference: -meta.purchases, revenue_difference: -meta.purchase_value, purchase_match_rate: null },
      actual: emptyActual,
    };
  }

  const projected = profile ? calculateProjectedEconomics(profile) : null;
  if (!projected?.complete || !profile) {
    return {
      status: 'COST_DATA_INCOMPLETE', safe_to_scale: false,
      reasons: ['Product economics are incomplete.', ...(projected?.missing_fields ?? ['cost_profile']).map(field => `Missing ${field}.`)],
      mapping, projected, shopify: emptyShopify, meta,
      reconciliation: { purchase_difference: -meta.purchases, revenue_difference: -meta.purchase_value, purchase_match_rate: null },
      actual: emptyActual,
    };
  }

  const productOrders = input.orders.filter(order => isValidOrder(order) && matchingLines(order, mapping).length > 0);
  const attributedOrders = productOrders.filter(order => isOrderAttributedToCampaign(order, mapping));
  const unattributedProductOrders = productOrders.length - attributedOrders.length;

  let units = 0;
  let grossRevenue = 0;
  let discounts = 0;
  let refunds = 0;
  let perUnitCosts = 0;
  let perOrderCosts = 0;

  for (const order of attributedOrders) {
    const lines = matchingLines(order, mapping);
    for (const line of lines) {
      const netQuantity = Math.max(0, line.quantity - line.refunded_quantity);
      units += netQuantity;
      grossRevenue += line.unit_price * line.quantity;
      discounts += line.total_discount;
      refunds += line.refund_amount;
      // Refunded units still incurred acquisition/inbound/prep costs. Keep them in
      // contribution costs even though they no longer count as retained units.
      perUnitCosts += line.quantity * (profile.supplier_cost! + profile.inbound_freight! + profile.prep_receiving!);
    }
    perOrderCosts += profile.pick_pack! + profile.outbound_shipping! + profile.other_variable_cost!;
  }

  const netRevenue = Math.max(0, grossRevenue - discounts - refunds);
  // Processing fees are generally charged on the captured amount and are not
  // reliably returned after a refund, so use gross less discounts—not net sales.
  const capturedRevenue = Math.max(0, grossRevenue - discounts);
  const paymentCost = capturedRevenue * percentage(profile.payment_fee_percent)
    + (attributedOrders.length > 0 ? attributedOrders.length * profile.payment_fee_fixed! : 0);
  const reserve = netRevenue * percentage(profile.refund_reserve_percent);
  const productAndFulfillmentCost = perUnitCosts + perOrderCosts;
  const contributionBeforeAds = netRevenue - productAndFulfillmentCost - paymentCost - reserve;
  const contributionProfit = contributionBeforeAds - meta.spend;
  const attributionIncomplete = unattributedProductOrders > 0 || (meta.purchases > 0 && attributedOrders.length === 0);
  const purchaseDifference = attributedOrders.length - meta.purchases;
  const revenueDifference = netRevenue - meta.purchase_value;

  const reasons: string[] = [];
  if (unattributedProductOrders > 0) reasons.push(`${unattributedProductOrders} product order(s) have no exact campaign UTM match.`);
  if (meta.purchases > 0 && attributedOrders.length === 0) reasons.push('Meta reports purchases but Shopify has no exactly attributed order.');
  if (projected.contribution_before_ads !== null && projected.contribution_before_ads <= 0) reasons.push('Product contribution before ads is not positive.');
  if (!attributionIncomplete && contributionProfit < 0) reasons.push('Reconciled contribution profit is negative.');

  const status = attributionIncomplete ? 'ATTRIBUTION_INCOMPLETE' : 'READY';
  const safeToScale = status === 'READY'
    && projected.contribution_before_ads! > 0
    && attributedOrders.length > 0
    && contributionProfit > 0;

  return {
    status,
    safe_to_scale: safeToScale,
    reasons,
    mapping,
    projected,
    shopify: {
      attributed_orders: attributedOrders.length,
      attributed_units: units,
      gross_revenue: money(grossRevenue),
      discounts: money(discounts),
      refunds: money(refunds),
      net_revenue: money(netRevenue),
      unattributed_product_orders: unattributedProductOrders,
    },
    meta,
    reconciliation: {
      purchase_difference: purchaseDifference,
      revenue_difference: money(revenueDifference),
      purchase_match_rate: meta.purchases > 0 ? money(attributedOrders.length / meta.purchases) : null,
    },
    actual: {
      product_and_fulfillment_cost: money(productAndFulfillmentCost),
      payment_cost: money(paymentCost),
      refund_reserve: money(reserve),
      contribution_before_ads: money(contributionBeforeAds),
      contribution_profit: money(contributionProfit),
      margin_percent: netRevenue > 0 ? money((contributionProfit / netRevenue) * 100) : null,
      actual_cpa: attributedOrders.length > 0 ? money(meta.spend / attributedOrders.length) : null,
      actual_roas: meta.spend > 0 ? money(netRevenue / meta.spend) : null,
    },
  };
}
