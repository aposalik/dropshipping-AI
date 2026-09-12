import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import {
  fetchShopifyOrders,
  type ShopifyOrderRecord,
  type ShopifyStoreCredential,
} from '@/lib/shopify-admin';

function orderRevenue(order: ShopifyOrderRecord): number {
  return Number(order.current_total_price ?? order.total_price) || 0;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const requestedDays = Number.parseInt(req.nextUrl.searchParams.get('days') || '30', 10);
  const days = Math.min(60, Math.max(1, Number.isFinite(requestedDays) ? requestedDays : 30));
  const since = new Date(Date.now() - days * 86_400_000).toISOString();
  const stores = (await execute(
    'SELECT id, name, shop_domain, access_token FROM shopify_stores WHERE active = 1',
  )).rows as unknown as ShopifyStoreCredential[];

  if (stores.length === 0) {
    return NextResponse.json({
      totalRevenue: 0, totalOrders: 0, estimatedProfit: null,
      stores: [], revenueByDay: [], recentOrders: [], storeErrors: [],
    });
  }

  const allOrders: Array<ShopifyOrderRecord & { storeName: string; storeDomain: string }> = [];
  const storeErrors: Array<{ store: string; error: string }> = [];

  await Promise.all(stores.map(async store => {
    try {
      const orders = await fetchShopifyOrders(store, since);
      orders.forEach(order => allOrders.push({
        ...order, storeName: store.name, storeDomain: store.shop_domain,
      }));
    } catch (error: unknown) {
      storeErrors.push({
        store: store.name,
        error: error instanceof Error ? error.message : 'Shopify store unreachable',
      });
    }
  }));

  const validOrders = allOrders.filter(order => !order.cancelled_at && order.financial_status !== 'voided');
  const totalRevenue = validOrders.reduce((sum, order) => sum + orderRevenue(order), 0);
  const revenueMap: Record<string, number> = {};
  for (let i = days - 1; i >= 0; i--) {
    const date = new Date();
    date.setDate(date.getDate() - i);
    revenueMap[date.toISOString().split('T')[0]] = 0;
  }
  validOrders.forEach(order => {
    const day = order.created_at.split('T')[0];
    if (day in revenueMap) revenueMap[day] += orderRevenue(order);
  });

  return NextResponse.json({
    totalRevenue: Number(totalRevenue.toFixed(2)),
    totalOrders: validOrders.length,
    // Profit cannot be inferred from a fixed margin. Phase 2 calculates it only
    // for campaigns with complete, explicit product economics.
    estimatedProfit: null,
    stores: stores.map(store => {
      const orders = validOrders.filter(order => order.storeDomain === store.shop_domain);
      return {
        name: store.name,
        domain: store.shop_domain,
        orders: orders.length,
        revenue: Number(orders.reduce((sum, order) => sum + orderRevenue(order), 0).toFixed(2)),
      };
    }),
    revenueByDay: Object.entries(revenueMap).map(([date, revenue]) => ({ date, revenue: Number(revenue.toFixed(2)) })),
    recentOrders: validOrders
      .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
      .slice(0, 20)
      .map(order => ({
        id: order.name,
        store: order.storeName,
        customer: 'Shopify customer',
        amount: Number(orderRevenue(order).toFixed(2)),
        status: order.financial_status,
        fulfillment: order.fulfillment_status || 'unfulfilled',
        date: order.created_at,
      })),
    storeErrors,
  });
}
