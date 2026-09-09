import assert from 'node:assert/strict';
import test from 'node:test';

import {
  applyTrackingHealthGate,
  calculateProjectedEconomics,
  isOrderAttributedToCampaign,
  reconcileCampaignEconomics,
  type CampaignProductMapping,
  type ProductEconomicsProfile,
  type ReconciliationOrder,
} from '../lib/economics.ts';

const profile: ProductEconomicsProfile = {
  store_id: 1,
  product_id: '100',
  variant_id: '',
  product_title: 'Test Product',
  currency: 'USD',
  selling_price: 50,
  supplier_cost: 11,
  inbound_freight: 2.5,
  prep_receiving: 1,
  pick_pack: 3,
  outbound_shipping: 6,
  payment_fee_percent: 2.9,
  payment_fee_fixed: 0.3,
  refund_reserve_percent: 5,
  average_discount_percent: 0,
  other_variable_cost: 1,
  target_profit_margin_percent: 10,
};

const mapping: CampaignProductMapping = {
  account_id: 'act-1',
  campaign_id: '123',
  campaign_name: 'US Test Campaign',
  store_id: 1,
  product_id: '100',
  variant_id: '',
  product_title: 'Test Product',
  match_method: 'manual',
  confirmed: true,
};

const order: ReconciliationOrder = {
  order_id: '1',
  order_name: '#1001',
  store_id: 1,
  created_at: '2026-09-09T10:00:00Z',
  currency: 'USD',
  financial_status: 'paid',
  cancelled_at: null,
  landing_site: '/products/test?utm_source=facebook&utm_campaign=123&utm_content=456',
  referring_site: 'https://facebook.com',
  gross_revenue: 50,
  discounts: 0,
  refunds: 0,
  net_revenue: 50,
  line_items: [{
    line_item_id: '10', product_id: '100', variant_id: '101', title: 'Test Product',
    quantity: 1, refunded_quantity: 0, unit_price: 50, total_discount: 0, refund_amount: 0,
  }],
};

test('calculates break-even and target advertising thresholds', () => {
  const result = calculateProjectedEconomics(profile);
  assert.equal(result.complete, true);
  assert.equal(result.expected_net_revenue, 50);
  assert.equal(result.variable_cost_before_ads, 28.75);
  assert.equal(result.contribution_before_ads, 21.25);
  assert.equal(result.break_even_cpa, 21.25);
  assert.equal(result.target_cpa, 16.25);
  assert.equal(result.break_even_roas, 2.35);
  assert.equal(result.target_roas, 3.08);
});

test('fails closed when any cost field is missing', () => {
  const result = calculateProjectedEconomics({ ...profile, outbound_shipping: null });
  assert.equal(result.complete, false);
  assert.deepEqual(result.missing_fields, ['outbound_shipping']);
  assert.equal(result.break_even_cpa, null);
});

test('requires an exact campaign attribution parameter', () => {
  assert.equal(isOrderAttributedToCampaign(order, mapping), true);
  assert.equal(isOrderAttributedToCampaign({ ...order, landing_site: '/products/test?utm_source=facebook' }, mapping), false);
  assert.equal(isOrderAttributedToCampaign({ ...order, landing_site: '/products/test?utm_campaign=US%20Test%20Campaign' }, mapping), true);
});

test('reconciles Shopify net revenue and real contribution profit', () => {
  const result = reconcileCampaignEconomics({
    mapping,
    profile,
    orders: [order],
    meta: { purchases: 1, purchase_value: 50, spend: 15 },
  });

  assert.equal(result.status, 'READY');
  assert.equal(result.shopify.attributed_orders, 1);
  assert.equal(result.shopify.net_revenue, 50);
  assert.equal(result.actual.product_and_fulfillment_cost, 24.5);
  assert.equal(result.actual.payment_cost, 1.75);
  assert.equal(result.actual.refund_reserve, 2.5);
  assert.equal(result.actual.contribution_before_ads, 21.25);
  assert.equal(result.actual.contribution_profit, 6.25);
  assert.equal(result.actual.actual_roas, 3.33);
  assert.equal(result.safe_to_scale, true);
});

test('does not mark profit safe when matching product orders lack campaign UTM', () => {
  const result = reconcileCampaignEconomics({
    mapping,
    profile,
    orders: [{ ...order, landing_site: '/products/test' }],
    meta: { purchases: 1, purchase_value: 50, spend: 15 },
  });
  assert.equal(result.status, 'ATTRIBUTION_INCOMPLETE');
  assert.equal(result.shopify.unattributed_product_orders, 1);
  assert.equal(result.safe_to_scale, false);
});

test('tracking health is a fail-closed scaling gate', () => {
  const profitable = reconcileCampaignEconomics({ mapping, profile, orders: [order], meta: { purchases: 1, purchase_value: 50, spend: 15 } });
  assert.equal(applyTrackingHealthGate(profitable, 'HEALTHY').safe_to_scale, true);
  assert.equal(applyTrackingHealthGate(profitable, 'WARNING').safe_to_scale, false);
  assert.equal(applyTrackingHealthGate(profitable, null).tracking_health, 'NOT_ENOUGH_DATA');
});

test('does not count cancelled or fully refunded orders', () => {
  const cancelled = { ...order, cancelled_at: '2026-09-09T11:00:00Z' };
  const refunded = { ...order, order_id: '2', financial_status: 'refunded' };
  const result = reconcileCampaignEconomics({
    mapping,
    profile,
    orders: [cancelled, refunded],
    meta: { purchases: 0, purchase_value: 0, spend: 10 },
  });
  assert.equal(result.status, 'READY');
  assert.equal(result.shopify.attributed_orders, 0);
  assert.equal(result.actual.contribution_profit, -10);
  assert.equal(result.safe_to_scale, false);
});
