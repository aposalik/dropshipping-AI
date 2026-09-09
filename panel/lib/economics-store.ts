import { execute, executeBatch } from '@/lib/db';
import {
  applyTrackingHealthGate,
  reconcileCampaignEconomics,
  type CampaignEconomicsResult,
  type CampaignProductMapping,
  type NormalizedOrderLine,
  type ProductEconomicsProfile,
  type ReconciliationOrder,
} from '@/lib/economics';
import type { EnrichedCampaign } from '@/lib/meta-ads';
import type { ShopifyOrderRecord, ShopifyStoreCredential } from '@/lib/shopify-admin';

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
}

function rowToProfile(row: Record<string, unknown>): ProductEconomicsProfile {
  return {
    store_id: Number(row.store_id),
    product_id: String(row.product_id),
    variant_id: String(row.variant_id ?? ''),
    product_title: String(row.product_title),
    currency: String(row.currency ?? 'USD'),
    selling_price: numberOrNull(row.selling_price),
    supplier_cost: numberOrNull(row.supplier_cost),
    inbound_freight: numberOrNull(row.inbound_freight),
    prep_receiving: numberOrNull(row.prep_receiving),
    pick_pack: numberOrNull(row.pick_pack),
    outbound_shipping: numberOrNull(row.outbound_shipping),
    payment_fee_percent: numberOrNull(row.payment_fee_percent),
    payment_fee_fixed: numberOrNull(row.payment_fee_fixed),
    refund_reserve_percent: numberOrNull(row.refund_reserve_percent),
    average_discount_percent: numberOrNull(row.average_discount_percent),
    other_variable_cost: numberOrNull(row.other_variable_cost),
    target_profit_margin_percent: numberOrNull(row.target_profit_margin_percent),
  };
}

function rowToMapping(row: Record<string, unknown>): CampaignProductMapping {
  return {
    account_id: String(row.account_id),
    campaign_id: String(row.campaign_id),
    campaign_name: String(row.campaign_name),
    store_id: Number(row.store_id),
    product_id: String(row.product_id),
    variant_id: String(row.variant_id ?? ''),
    product_title: String(row.product_title),
    match_method: (String(row.match_method) || 'manual') as CampaignProductMapping['match_method'],
    confirmed: Number(row.confirmed) === 1,
  };
}

function rowToOrder(row: Record<string, unknown>): ReconciliationOrder {
  let lineItems: NormalizedOrderLine[] = [];
  try { lineItems = JSON.parse(String(row.line_items_json ?? '[]')) as NormalizedOrderLine[]; } catch { /* invalid legacy row */ }
  return {
    order_id: String(row.order_id),
    order_name: String(row.order_name),
    store_id: Number(row.store_id),
    created_at: String(row.created_at),
    currency: String(row.currency),
    financial_status: String(row.financial_status),
    cancelled_at: row.cancelled_at ? String(row.cancelled_at) : null,
    landing_site: String(row.landing_site ?? ''),
    referring_site: String(row.referring_site ?? ''),
    gross_revenue: Number(row.gross_revenue) || 0,
    discounts: Number(row.discounts) || 0,
    refunds: Number(row.refunds) || 0,
    net_revenue: Number(row.net_revenue) || 0,
    line_items: lineItems,
  };
}

export function normalizeShopifyOrder(storeId: number, order: ShopifyOrderRecord): ReconciliationOrder {
  const refundByLine = new Map<string, { quantity: number; amount: number }>();
  for (const refund of order.refunds ?? []) {
    for (const item of refund.refund_line_items ?? []) {
      const key = String(item.line_item_id);
      const current = refundByLine.get(key) ?? { quantity: 0, amount: 0 };
      current.quantity += Number(item.quantity) || 0;
      current.amount += Number(item.subtotal) || 0;
      refundByLine.set(key, current);
    }
  }

  const lineItems: NormalizedOrderLine[] = (order.line_items ?? []).map(line => {
    const refunded = refundByLine.get(String(line.id)) ?? { quantity: 0, amount: 0 };
    return {
      line_item_id: String(line.id),
      product_id: line.product_id == null ? '' : String(line.product_id),
      variant_id: line.variant_id == null ? '' : String(line.variant_id),
      title: line.title,
      quantity: Number(line.quantity) || 0,
      refunded_quantity: refunded.quantity,
      unit_price: Number(line.price) || 0,
      total_discount: Number(line.total_discount) || 0,
      refund_amount: refunded.amount,
    };
  });
  const gross = lineItems.reduce((sum, line) => sum + line.unit_price * line.quantity, 0);
  const discounts = lineItems.reduce((sum, line) => sum + line.total_discount, 0);
  const refunds = lineItems.reduce((sum, line) => sum + line.refund_amount, 0);

  return {
    order_id: String(order.id),
    order_name: order.name,
    store_id: storeId,
    created_at: order.created_at,
    currency: order.currency,
    financial_status: order.financial_status,
    cancelled_at: order.cancelled_at,
    landing_site: order.landing_site ?? '',
    referring_site: order.referring_site ?? '',
    gross_revenue: Number(gross.toFixed(2)),
    discounts: Number(discounts.toFixed(2)),
    refunds: Number(refunds.toFixed(2)),
    net_revenue: Number(Math.max(0, gross - discounts - refunds).toFixed(2)),
    line_items: lineItems,
  };
}

export async function saveShopifyOrders(store: ShopifyStoreCredential, orders: ShopifyOrderRecord[]): Promise<number> {
  const normalized = orders.map(order => normalizeShopifyOrder(store.id, order));
  const statements = normalized.map((order, index) => ({
    sql: `INSERT INTO shopify_order_snapshots (
      store_id, order_id, order_name, created_at, currency, financial_status, cancelled_at,
      landing_site, referring_site, source_name, gross_revenue, discounts, refunds,
      net_revenue, line_items_json, synced_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
    ON CONFLICT(store_id, order_id) DO UPDATE SET
      order_name=excluded.order_name, created_at=excluded.created_at, currency=excluded.currency,
      financial_status=excluded.financial_status, cancelled_at=excluded.cancelled_at,
      landing_site=excluded.landing_site, referring_site=excluded.referring_site,
      source_name=excluded.source_name, gross_revenue=excluded.gross_revenue,
      discounts=excluded.discounts, refunds=excluded.refunds, net_revenue=excluded.net_revenue,
      line_items_json=excluded.line_items_json, synced_at=excluded.synced_at`,
    args: [
      order.store_id, order.order_id, order.order_name, order.created_at, order.currency,
      order.financial_status, order.cancelled_at, order.landing_site, order.referring_site,
      orders[index]?.source_name ?? '', order.gross_revenue, order.discounts, order.refunds,
      order.net_revenue, JSON.stringify(order.line_items),
    ],
  }));
  if (statements.length > 0) await executeBatch(statements);
  return normalized.length;
}

export async function loadMappings(accountId: string): Promise<CampaignProductMapping[]> {
  const result = await execute('SELECT * FROM meta_campaign_product_mappings WHERE account_id = ?', [accountId]);
  return result.rows.map(row => rowToMapping(row as Record<string, unknown>));
}

export async function loadProfiles(): Promise<ProductEconomicsProfile[]> {
  const result = await execute('SELECT * FROM shopify_product_economics');
  return result.rows.map(row => rowToProfile(row as Record<string, unknown>));
}

export async function loadCampaignEconomics(
  accountId: string,
  campaigns: EnrichedCampaign[],
  trackingStatus: 'HEALTHY' | 'WARNING' | 'CRITICAL' | 'NOT_ENOUGH_DATA' | null = null,
): Promise<Record<string, CampaignEconomicsResult>> {
  const mappings = await loadMappings(accountId);
  const profiles = await loadProfiles();
  const mappingByCampaign = new Map(mappings.map(mapping => [mapping.campaign_id, mapping]));
  const profileByProduct = new Map(profiles.map(profile => [
    `${profile.store_id}:${profile.product_id}:${profile.variant_id}`,
    profile,
  ]));
  const earliestDate = campaigns.map(campaign => campaign.date_start).filter(Boolean).sort()[0]
    ?? new Date(Date.now() - 30 * 86_400_000).toISOString().slice(0, 10);
  const orderResult = await execute('SELECT * FROM shopify_order_snapshots WHERE created_at >= ?', [earliestDate]);
  const orders = orderResult.rows.map(row => rowToOrder(row as Record<string, unknown>));

  return Object.fromEntries(campaigns.map(campaign => {
    const mapping = mappingByCampaign.get(campaign.id) ?? null;
    const profile = mapping
      ? profileByProduct.get(`${mapping.store_id}:${mapping.product_id}:${mapping.variant_id}`)
        ?? profileByProduct.get(`${mapping.store_id}:${mapping.product_id}:`)
        ?? null
      : null;
    const storeOrders = mapping ? orders.filter(order => order.store_id === mapping.store_id) : [];
    return [campaign.id, applyTrackingHealthGate(reconcileCampaignEconomics({
      mapping,
      profile,
      orders: storeOrders,
      meta: {
        purchases: campaign.purchases,
        purchase_value: Number(campaign.purchase_value) || 0,
        spend: Number(campaign.spend) || 0,
      },
    }), trackingStatus)];
  }));
}
