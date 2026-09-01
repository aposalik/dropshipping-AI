import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

interface ShopifyStore {
  id: number;
  name: string;
  shop_domain: string;
  access_token: string;
}

async function fetchShopifyOrders(store: ShopifyStore, days = 30) {
  const since = new Date();
  since.setDate(since.getDate() - days);
  const sinceISO = since.toISOString();

  const url = `https://${store.shop_domain}/admin/api/2024-01/orders.json?status=any&created_at_min=${sinceISO}&limit=250`;
  const res = await fetch(url, {
    headers: {
      'X-Shopify-Access-Token': store.access_token,
      'Content-Type': 'application/json',
    },
  });

  if (!res.ok) throw new Error(`Shopify API error for ${store.shop_domain}: ${res.status}`);
  const data = await res.json() as { orders: ShopifyOrder[] };
  return data.orders || [];
}

interface ShopifyOrder {
  id: number;
  name: string;
  created_at: string;
  total_price: string;
  financial_status: string;
  fulfillment_status: string | null;
  customer?: { first_name?: string; last_name?: string; email?: string };
  line_items?: { price: string; quantity: number }[];
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const days = parseInt(searchParams.get('days') || '30');

  const stores = (await execute('SELECT id, name, shop_domain, access_token FROM shopify_stores WHERE active = 1')).rows as unknown as ShopifyStore[];

  if (stores.length === 0) {
    return NextResponse.json({
      totalRevenue: 0,
      totalOrders: 0,
      estimatedProfit: 0,
      stores: [],
      revenueByDay: [],
      recentOrders: [],
    });
  }

  const allOrders: Array<ShopifyOrder & { storeName: string; storeDomain: string }> = [];

  await Promise.all(
    stores.map(async store => {
      try {
        const orders = await fetchShopifyOrders(store, days);
        orders.forEach(o => allOrders.push({ ...o, storeName: store.name, storeDomain: store.shop_domain }));
      } catch {
        // store unreachable - skip
      }
    })
  );

  const totalRevenue = allOrders.reduce((s, o) => s + parseFloat(o.total_price || '0'), 0);
  const totalOrders = allOrders.length;
  const estimatedProfit = totalRevenue * 0.3;

  const revenueMap: Record<string, number> = {};
  for (let i = days - 1; i >= 0; i--) {
    const d = new Date();
    d.setDate(d.getDate() - i);
    revenueMap[d.toISOString().split('T')[0]] = 0;
  }
  allOrders.forEach(o => {
    const day = o.created_at.split('T')[0];
    if (day in revenueMap) revenueMap[day] += parseFloat(o.total_price || '0');
  });
  const revenueByDay = Object.entries(revenueMap).map(([date, revenue]) => ({ date, revenue: parseFloat(revenue.toFixed(2)) }));

  const storeStats = stores.map(store => {
    const storeOrders = allOrders.filter(o => o.storeDomain === store.shop_domain);
    const revenue = storeOrders.reduce((s, o) => s + parseFloat(o.total_price || '0'), 0);
    return { name: store.name, domain: store.shop_domain, orders: storeOrders.length, revenue: parseFloat(revenue.toFixed(2)) };
  });

  const recentOrders = allOrders
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, 20)
    .map(o => ({
      id: o.name,
      store: o.storeName,
      customer: o.customer ? `${o.customer.first_name || ''} ${o.customer.last_name || ''}`.trim() || o.customer.email : 'Guest',
      amount: parseFloat(o.total_price || '0'),
      status: o.financial_status,
      fulfillment: o.fulfillment_status || 'unfulfilled',
      date: o.created_at,
    }));

  return NextResponse.json({
    totalRevenue: parseFloat(totalRevenue.toFixed(2)),
    totalOrders,
    estimatedProfit: parseFloat(estimatedProfit.toFixed(2)),
    stores: storeStats,
    revenueByDay,
    recentOrders,
  });
}
