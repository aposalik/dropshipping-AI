export type SalesBucket = 'day' | 'week' | 'month';

export interface ShopifyDiscountAllocation { amount: string }
export interface ShopifyLineItem { id: string | number; product_id: string | number | null; quantity: number; price: string; discount_allocations?: ShopifyDiscountAllocation[] }
export interface ShopifyRefundLineItem { line_item_id?: string | number; quantity: number; subtotal?: string; line_item?: ShopifyLineItem }
export interface ShopifyRefund { created_at: string; refund_line_items: ShopifyRefundLineItem[] }
export interface ShopifyOrder {
  id: string | number; created_at: string; updated_at: string; currency: string;
  financial_status: string | null; cancelled_at?: string | null; test?: boolean;
  line_items: ShopifyLineItem[]; refunds?: ShopifyRefund[];
}
export interface ProductSalesRow {
  storeId: number; shopifyProductId: string; salesDate: string; currency: string;
  grossRevenue: number; discounts: number; refunds: number; netRevenue: number;
  unitsSold: number; orderCount: number;
}

const PAID = new Set(['paid', 'partially_paid', 'partially_refunded', 'refunded']);
export const toMinorUnits = (value: string | number): number => Math.round(Number(value || 0) * 100);
const dateOnly = (value: string): string => new Date(value).toISOString().slice(0, 10);
const rowKey = (r: Pick<ProductSalesRow, 'storeId' | 'shopifyProductId' | 'salesDate' | 'currency'>) => `${r.storeId}|${r.shopifyProductId}|${r.salesDate}|${r.currency}`;

function emptyRow(storeId: number, productId: string, salesDate: string, currency: string): ProductSalesRow {
  return { storeId, shopifyProductId: productId, salesDate, currency, grossRevenue: 0, discounts: 0, refunds: 0, netRevenue: 0, unitsSold: 0, orderCount: 0 };
}

export function aggregateOrders(orders: ShopifyOrder[], storeId = 1): ProductSalesRow[] {
  const latest = new Map<string, ShopifyOrder>();
  for (const order of orders) {
    const key = String(order.id);
    const previous = latest.get(key);
    if (!previous || Date.parse(order.updated_at) >= Date.parse(previous.updated_at)) latest.set(key, order);
  }
  const rows = new Map<string, ProductSalesRow>();
  for (const order of latest.values()) {
    if (order.test || order.cancelled_at || !order.financial_status || !PAID.has(order.financial_status)) continue;
    const saleDate = dateOnly(order.created_at);
    const orderProducts = new Set<string>();
    const items = new Map(order.line_items.map(item => [String(item.id), item]));
    for (const item of order.line_items) {
      if (item.product_id == null || item.quantity <= 0) continue;
      const productId = String(item.product_id);
      const key = `${storeId}|${productId}|${saleDate}|${order.currency}`;
      const row = rows.get(key) ?? emptyRow(storeId, productId, saleDate, order.currency);
      row.grossRevenue += toMinorUnits(item.price) * item.quantity;
      row.discounts += (item.discount_allocations ?? []).reduce((sum, allocation) => sum + toMinorUnits(allocation.amount), 0);
      row.unitsSold += item.quantity;
      orderProducts.add(productId);
      rows.set(key, row);
    }
    for (const productId of orderProducts) rows.get(`${storeId}|${productId}|${saleDate}|${order.currency}`)!.orderCount += 1;

    for (const refund of order.refunds ?? []) {
      const refundDate = dateOnly(refund.created_at);
      for (const refunded of refund.refund_line_items ?? []) {
        const item = refunded.line_item ?? (refunded.line_item_id == null ? undefined : items.get(String(refunded.line_item_id)));
        if (!item?.product_id || refunded.quantity <= 0) continue;
        const productId = String(item.product_id);
        const key = `${storeId}|${productId}|${refundDate}|${order.currency}`;
        const row = rows.get(key) ?? emptyRow(storeId, productId, refundDate, order.currency);
        const itemGross = toMinorUnits(item.price) * item.quantity;
        const itemDiscount = (item.discount_allocations ?? []).reduce((sum, allocation) => sum + toMinorUnits(allocation.amount), 0);
        const allocatedNet = item.quantity > 0
          ? Math.round(((itemGross - itemDiscount) * refunded.quantity) / item.quantity)
          : 0;
        const refundAmount = refunded.subtotal == null ? allocatedNet : toMinorUnits(refunded.subtotal);
        row.refunds += refundAmount;
        row.unitsSold -= refunded.quantity;
        rows.set(key, row);
      }
    }
  }
  for (const row of rows.values()) row.netRevenue = row.grossRevenue - row.discounts - row.refunds;
  return [...rows.values()].sort((a, b) => rowKey(a).localeCompare(rowKey(b)));
}

function bucketStart(isoDate: string, bucket: SalesBucket): string {
  if (bucket === 'day') return isoDate;
  const date = new Date(`${isoDate}T00:00:00Z`);
  if (bucket === 'month') return `${isoDate.slice(0, 7)}-01`;
  const day = date.getUTCDay() || 7;
  date.setUTCDate(date.getUTCDate() - day + 1);
  return date.toISOString().slice(0, 10);
}

export function bucketSalesRows(rows: ProductSalesRow[], bucket: SalesBucket): ProductSalesRow[] {
  const result = new Map<string, ProductSalesRow>();
  for (const source of rows) {
    const salesDate = bucketStart(source.salesDate, bucket);
    const key = rowKey({ ...source, salesDate });
    const row = result.get(key) ?? emptyRow(source.storeId, source.shopifyProductId, salesDate, source.currency);
    row.grossRevenue += source.grossRevenue; row.discounts += source.discounts; row.refunds += source.refunds;
    row.netRevenue += source.netRevenue; row.unitsSold += source.unitsSold; row.orderCount += source.orderCount;
    result.set(key, row);
  }
  return [...result.values()].sort((a, b) => rowKey(a).localeCompare(rowKey(b)));
}
