import { execute, executeBatch } from '@/lib/db';
import { aggregateOrders, type ShopifyOrder } from '@/lib/shopify-sales';

const API_VERSION = '2026-07';
const MAX_PAGES = 3;

export interface ShopifyStoreForSync {
  id: number;
  shop_domain: string;
  access_token: string;
  granted_scopes: string | null;
}

export interface SalesSyncResult {
  storeId: number;
  state: 'reconnect_required' | 'backfilling' | 'ready' | 'rate_limited' | 'error';
  pages: number;
  orders: number;
  hasMore: boolean;
  retryAfter?: number;
  error?: string;
}

function hasHistoricalAccess(scopes: string | null): boolean {
  return (scopes ?? '').split(',').map(scope => scope.trim()).includes('read_all_orders');
}

export function nextLink(header: string | null): string | null {
  if (!header) return null;
  for (const part of header.split(',')) {
    const match = part.match(/<([^>]+)>;\s*rel="([^"]+)"/);
    if (match?.[2] === 'next') return match[1];
  }
  return null;
}

function initialUrl(store: ShopifyStoreForSync, lastSuccessful: string | null, backfillComplete: boolean): string {
  const url = new URL(`https://${store.shop_domain}/admin/api/${API_VERSION}/orders.json`);
  url.searchParams.set('limit', '250');
  url.searchParams.set('status', 'any');
  url.searchParams.set('fields', 'id,created_at,updated_at,currency,financial_status,cancelled_at,test,line_items,refunds');
  if (backfillComplete && lastSuccessful) url.searchParams.set('updated_at_min', lastSuccessful);
  else url.searchParams.set('updated_at_min', new Date(Date.now() - 180 * 86400000).toISOString());
  return url.toString();
}

export async function syncShopifyStore(store: ShopifyStoreForSync, fetcher: typeof fetch = fetch): Promise<SalesSyncResult> {
  if (!hasHistoricalAccess(store.granted_scopes)) {
    await execute(
      `INSERT INTO shopify_order_sync_state (store_id, historical_access, last_error) VALUES (?, 0, ?)
       ON CONFLICT(store_id) DO UPDATE SET historical_access = 0, last_error = excluded.last_error`,
      [store.id, 'Reconnect Shopify to grant read_all_orders']
    );
    return { storeId: store.id, state: 'reconnect_required', pages: 0, orders: 0, hasMore: false };
  }

  const stateResult = await execute(
    'SELECT backfill_completed_at, last_successful_sync_at, last_cursor FROM shopify_order_sync_state WHERE store_id = ?',
    [store.id]
  );
  const syncState = stateResult.rows[0] as unknown as { backfill_completed_at?: string | null; last_successful_sync_at?: string | null; last_cursor?: string | null } | undefined;
  const backfillComplete = Boolean(syncState?.backfill_completed_at);
  let url: string | null = syncState?.last_cursor || initialUrl(store, syncState?.last_successful_sync_at ?? null, backfillComplete);
  const incoming: ShopifyOrder[] = [];
  let pages = 0;

  try {
    while (url && pages < MAX_PAGES) {
      const response = await fetcher(url, { headers: { 'X-Shopify-Access-Token': store.access_token, Accept: 'application/json' } });
      if (response.status === 429) {
        const retryAfter = Math.max(1, Number(response.headers.get('retry-after') ?? 1));
        return { storeId: store.id, state: 'rate_limited', pages, orders: incoming.length, hasMore: true, retryAfter };
      }
      if (!response.ok) throw new Error(`Shopify orders request failed (${response.status})`);
      const body = await response.json() as { orders?: ShopifyOrder[] };
      incoming.push(...(body.orders ?? []));
      url = nextLink(response.headers.get('link'));
      pages += 1;
    }

    const existing = await execute('SELECT order_json FROM shopify_synced_orders WHERE store_id = ?', [store.id]);
    const allOrders = new Map<string, ShopifyOrder>();
    for (const row of existing.rows) {
      const order = JSON.parse(String(row['order_json'])) as ShopifyOrder;
      allOrders.set(String(order.id), order);
    }
    for (const order of incoming) allOrders.set(String(order.id), order);
    const aggregates = aggregateOrders([...allOrders.values()], store.id);
    const now = new Date().toISOString();
    const newestUpdate = incoming.reduce<string | null>((latest, order) => !latest || order.updated_at > latest ? order.updated_at : latest, null);
    const completedAt = !url && !backfillComplete ? now : syncState?.backfill_completed_at ?? null;

    const statements: Array<{ sql: string; args?: Array<string | number | null> }> = [];
    for (const order of incoming) statements.push({
      sql: `INSERT INTO shopify_synced_orders (store_id, shopify_order_id, order_json, order_updated_at, synced_at)
            VALUES (?, ?, ?, ?, ?) ON CONFLICT(store_id, shopify_order_id) DO UPDATE SET
            order_json = excluded.order_json, order_updated_at = excluded.order_updated_at, synced_at = excluded.synced_at`,
      args: [store.id, String(order.id), JSON.stringify(order), order.updated_at, now],
    });
    statements.push({ sql: 'DELETE FROM shopify_product_sales_daily WHERE store_id = ?', args: [store.id] });
    for (const row of aggregates) statements.push({
      sql: `INSERT INTO shopify_product_sales_daily
            (store_id, shopify_product_id, sales_date, currency, gross_revenue, discounts, refunds, net_revenue, units_sold, order_count, synced_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      args: [row.storeId, row.shopifyProductId, row.salesDate, row.currency, row.grossRevenue, row.discounts, row.refunds, row.netRevenue, row.unitsSold, row.orderCount, now],
    });
    statements.push({
      sql: `INSERT INTO shopify_order_sync_state
            (store_id, historical_access, backfill_started_at, backfill_completed_at, last_successful_sync_at, last_order_updated_at, last_cursor, last_error)
            VALUES (?, 1, ?, ?, ?, ?, ?, NULL)
            ON CONFLICT(store_id) DO UPDATE SET historical_access = 1,
            backfill_started_at = COALESCE(shopify_order_sync_state.backfill_started_at, excluded.backfill_started_at),
            backfill_completed_at = COALESCE(shopify_order_sync_state.backfill_completed_at, excluded.backfill_completed_at),
            last_successful_sync_at = excluded.last_successful_sync_at,
            last_order_updated_at = COALESCE(excluded.last_order_updated_at, shopify_order_sync_state.last_order_updated_at),
            last_cursor = excluded.last_cursor, last_error = NULL`,
      args: [store.id, now, completedAt, now, newestUpdate, url],
    });
    await executeBatch(statements);
    return { storeId: store.id, state: completedAt ? 'ready' : 'backfilling', pages, orders: incoming.length, hasMore: Boolean(url) };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await execute(
      `INSERT INTO shopify_order_sync_state (store_id, historical_access, last_error) VALUES (?, 1, ?)
       ON CONFLICT(store_id) DO UPDATE SET last_error = excluded.last_error`,
      [store.id, message]
    );
    return { storeId: store.id, state: 'error', pages, orders: incoming.length, hasMore: true, error: message };
  }
}
