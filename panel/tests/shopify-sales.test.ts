import test from 'node:test';
import assert from 'node:assert/strict';
import { aggregateOrders, bucketSalesRows } from '../lib/shopify-sales.ts';

const paid = {
  id: 10, created_at: '2026-09-01T10:00:00Z', updated_at: '2026-09-01T10:00:00Z',
  currency: 'USD', financial_status: 'paid', cancelled_at: null, test: false,
  line_items: [{ id: 101, product_id: 55, quantity: 2, price: '12.50', discount_allocations: [{ amount: '5.00' }] }], refunds: [],
};

test('aggregates paid product revenue in minor units and applies discounts', () => {
  assert.deepEqual(aggregateOrders([paid]), [{ storeId: 1, shopifyProductId: '55', salesDate: '2026-09-01', currency: 'USD', grossRevenue: 2500, discounts: 500, refunds: 0, netRevenue: 2000, unitsSold: 2, orderCount: 1 }]);
});

test('refunds reduce revenue and units on refund date', () => {
  const order = { ...paid, refunds: [{ created_at: '2026-09-03T10:00:00Z', refund_line_items: [{ line_item_id: 101, quantity: 1, subtotal: '10.00' }] }] };
  const rows = aggregateOrders([order]);
  assert.equal(rows.length, 2);
  assert.equal(rows[1].salesDate, '2026-09-03');
  assert.equal(rows[1].refunds, 1000);
  assert.equal(rows[1].netRevenue, -1000);
  assert.equal(rows[1].unitsSold, -1);
});

test('excludes cancelled, test and unpaid orders', () => {
  assert.deepEqual(aggregateOrders([
    { ...paid, id: 1, cancelled_at: '2026-09-01T11:00:00Z' },
    { ...paid, id: 2, test: true },
    { ...paid, id: 3, financial_status: 'pending' },
  ]), []);
});

test('deduplicates repeated order IDs using latest update', () => {
  const newer = { ...paid, updated_at: '2026-09-02T10:00:00Z', line_items: [{ ...paid.line_items[0], quantity: 3 }] };
  const rows = aggregateOrders([paid, newer]);
  assert.equal(rows[0].grossRevenue, 3750);
  assert.equal(rows[0].orderCount, 1);
});

test('separates currencies and buckets daily rows into ISO weeks and months', () => {
  const rows = [
    ...aggregateOrders([paid]),
    ...aggregateOrders([{ ...paid, id: 11, created_at: '2026-09-02T10:00:00Z', currency: 'EUR' }]),
  ];
  assert.equal(bucketSalesRows(rows, 'week').length, 2);
  const monthly = bucketSalesRows(rows.filter(r => r.currency === 'USD'), 'month');
  assert.equal(monthly[0].salesDate, '2026-09-01');
  assert.equal(monthly[0].netRevenue, 2000);
});
