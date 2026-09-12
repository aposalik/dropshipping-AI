import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { bucketSalesRows, type ProductSalesRow, type SalesBucket } from '@/lib/shopify-sales';

const DAY = 86400000;
function bucketStartFor(date: Date, bucket: SalesBucket): string {
  const d = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth(), date.getUTCDate()));
  if (bucket === 'month') return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, '0')}-01`;
  if (bucket === 'week') d.setUTCDate(d.getUTCDate() - (d.getUTCDay() || 7) + 1);
  return d.toISOString().slice(0, 10);
}
function timeline(from: Date, to: Date, bucket: SalesBucket): string[] {
  const out: string[] = [];
  const cursor = new Date(`${bucketStartFor(from, bucket)}T00:00:00Z`);
  while (cursor <= to) {
    out.push(cursor.toISOString().slice(0, 10));
    if (bucket === 'month') cursor.setUTCMonth(cursor.getUTCMonth() + 1);
    else cursor.setUTCDate(cursor.getUTCDate() + (bucket === 'week' ? 7 : 1));
  }
  return out;
}

export async function GET(req: NextRequest) {
  if (!await getSession()) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const productKey = req.nextUrl.searchParams.get('productKey')?.trim();
  const range = req.nextUrl.searchParams.get('range') ?? '180d';
  const bucket = (req.nextUrl.searchParams.get('bucket') ?? 'week') as SalesBucket;
  const storeParam = req.nextUrl.searchParams.get('storeId');
  if (!productKey || range !== '180d' || !['day', 'week', 'month'].includes(bucket)) return NextResponse.json({ error: 'Invalid productKey, range, or bucket' }, { status: 400 });
  const storeId = storeParam == null ? null : Number(storeParam);
  if (storeParam != null && (!Number.isInteger(storeId) || storeId! <= 0)) return NextResponse.json({ error: 'Invalid storeId' }, { status: 400 });

  const linksResult = storeId
    ? await execute(`SELECT l.*, s.name store_name, s.currency, s.granted_scopes FROM niche_product_shopify_links l JOIN shopify_stores s ON s.id=l.store_id WHERE l.niche_product_key=? AND l.status='confirmed' AND l.store_id=?`, [productKey, storeId])
    : await execute(`SELECT l.*, s.name store_name, s.currency, s.granted_scopes FROM niche_product_shopify_links l JOIN shopify_stores s ON s.id=l.store_id WHERE l.niche_product_key=? AND l.status='confirmed' ORDER BY l.store_id`, [productKey]);
  if (!linksResult.rows.length) return NextResponse.json({ state: 'unlinked', series: [], summary: null }, { status: 404 });
  const links = linksResult.rows;
  const configuredCurrencies = new Set(links.map(row => String(row['currency'] || '')).filter(Boolean));
  if (configuredCurrencies.size > 1) return NextResponse.json({ state: 'multi_currency', error: 'Choose one store/currency before combining totals', stores: links.map(row => ({ id: Number(row['store_id']), name: row['store_name'], currency: row['currency'] })) }, { status: 409 });

  const rows: ProductSalesRow[] = [];
  const syncStates = [];
  for (const link of links) {
    const state = (await execute('SELECT * FROM shopify_order_sync_state WHERE store_id=?', [Number(link['store_id'])])).rows[0] ?? null;
    syncStates.push(state);
    const sales = await execute(`SELECT * FROM shopify_product_sales_daily WHERE store_id=? AND shopify_product_id=? AND sales_date>=date('now','-180 days') ORDER BY sales_date`, [Number(link['store_id']), String(link['shopify_product_id'])]);
    for (const row of sales.rows) rows.push({
      storeId: Number(row['store_id']), shopifyProductId: String(row['shopify_product_id']), salesDate: String(row['sales_date']), currency: String(row['currency']),
      grossRevenue: Number(row['gross_revenue']), discounts: Number(row['discounts']), refunds: Number(row['refunds']), netRevenue: Number(row['net_revenue']), unitsSold: Number(row['units_sold']), orderCount: Number(row['order_count']),
    });
  }
  const rowCurrencies = new Set(rows.map(row => row.currency).filter(Boolean));
  const currencies = rowCurrencies.size ? rowCurrencies : configuredCurrencies;
  if (currencies.size > 1) return NextResponse.json({ state: 'multi_currency', error: 'Choose one store/currency before combining totals', stores: links.map(row => ({ id: Number(row['store_id']), name: row['store_name'], currency: row['currency'] })) }, { status: 409 });
  const lacksScope = links.some(row => !String(row['granted_scopes'] ?? '').split(',').map(v => v.trim()).includes('read_all_orders'));
  const lastError = syncStates.find(state => state?.['last_error'])?.['last_error'] as string | undefined;
  const backfillComplete = syncStates.length === links.length && syncStates.every(state => Boolean(state?.['backfill_completed_at']));
  const freshness = syncStates.map(state => state?.['last_successful_sync_at'] ? String(state['last_successful_sync_at']) : null).filter(Boolean).sort()[0] ?? null;
  const stale = freshness ? Date.now() - Date.parse(freshness) > 2 * 60 * 60 * 1000 : false;
  const state = lacksScope ? 'reconnect_required' : lastError ? 'error' : !backfillComplete ? 'backfilling' : stale ? 'stale' : 'ready';

  const bucketed = bucketSalesRows(rows, bucket);
  const byDate = new Map<string, { netRevenue: number; orders: number; units: number }>();
  for (const row of bucketed) {
    const value = byDate.get(row.salesDate) ?? { netRevenue: 0, orders: 0, units: 0 };
    value.netRevenue += row.netRevenue; value.orders += row.orderCount; value.units += row.unitsSold; byDate.set(row.salesDate, value);
  }
  const now = new Date();
  const from = new Date(now.getTime() - 179 * DAY);
  const availableFrom = rows.map(row => row.salesDate).sort()[0] ?? null;
  const series = timeline(from, now, bucket).map(date => {
    const value = byDate.get(date);
    const synchronized = backfillComplete || (availableFrom != null && date >= bucketStartFor(new Date(`${availableFrom}T00:00:00Z`), bucket));
    return { date, netRevenue: synchronized ? value?.netRevenue ?? 0 : null, orders: synchronized ? value?.orders ?? 0 : null, units: synchronized ? value?.units ?? 0 : null };
  });
  const synchronizedSeries = series.filter(point => point.netRevenue != null);
  const total = synchronizedSeries.reduce((sum, point) => ({ netRevenue: sum.netRevenue + (point.netRevenue ?? 0), orders: sum.orders + (point.orders ?? 0), units: sum.units + (point.units ?? 0) }), { netRevenue: 0, orders: 0, units: 0 });
  const half = Math.floor(synchronizedSeries.length / 2);
  const prior = synchronizedSeries.slice(0, half).reduce((sum, point) => sum + (point.netRevenue ?? 0), 0);
  const current = synchronizedSeries.slice(half).reduce((sum, point) => sum + (point.netRevenue ?? 0), 0);
  const previousPeriodChange = prior === 0 ? null : ((current - prior) / Math.abs(prior)) * 100;
  return NextResponse.json({
    state, currency: [...currencies][0] || rows[0]?.currency || null, series,
    summary: { ...total, averageRevenuePerOrder: total.orders ? Math.round(total.netRevenue / total.orders) : 0, previousPeriodChange },
    availableRange: { from: availableFrom, to: rows.map(row => row.salesDate).sort().at(-1) ?? null, complete: backfillComplete },
    freshness, error: lastError ?? null,
    stores: links.map(row => ({ id: Number(row['store_id']), name: row['store_name'], currency: row['currency'] })),
  });
}
