const SHOPIFY_API_VERSION = '2025-10';

export interface ShopifyStoreCredential {
  id: number;
  name: string;
  shop_domain: string;
  access_token: string;
}

export interface ShopifyVariantRecord {
  id: number;
  title: string;
  price: string;
  compare_at_price: string | null;
  inventory_quantity: number;
  sku: string;
}

export interface ShopifyProductRecord {
  id: number;
  title: string;
  handle: string;
  body_html: string;
  vendor: string;
  product_type: string;
  status: string;
  tags: string;
  created_at: string;
  updated_at: string;
  published_at: string | null;
  variants: ShopifyVariantRecord[];
  images: { src: string; alt: string | null }[];
}

export interface ShopifyRefundLineItem {
  line_item_id: number;
  quantity: number;
  subtotal: number;
  total_tax: number;
}

export interface ShopifyOrderRecord {
  id: number;
  name: string;
  created_at: string;
  updated_at: string;
  currency: string;
  financial_status: string;
  fulfillment_status: string | null;
  cancelled_at: string | null;
  cancel_reason: string | null;
  landing_site: string | null;
  referring_site: string | null;
  source_name: string | null;
  total_price: string;
  subtotal_price: string;
  current_total_price?: string;
  total_discounts: string;
  total_refunded?: string;
  line_items: Array<{
    id: number;
    product_id: number | null;
    variant_id: number | null;
    title: string;
    variant_title: string | null;
    quantity: number;
    current_quantity?: number;
    price: string;
    total_discount: string;
  }>;
  refunds: Array<{
    id: number;
    created_at: string;
    refund_line_items: ShopifyRefundLineItem[];
  }>;
}

async function fetchPaginated<T>(initialUrl: string, token: string, key: string): Promise<T[]> {
  const records: T[] = [];
  let url: string | null = initialUrl;

  while (url) {
    const response: Response = await fetch(url, {
      headers: {
        'X-Shopify-Access-Token': token,
        'Content-Type': 'application/json',
      },
    });
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 240);
      throw new Error(`Shopify Admin API ${response.status}: ${detail || 'request failed'}`);
    }
    const payload = await response.json() as Record<string, unknown>;
    const page = payload[key];
    if (Array.isArray(page)) records.push(...page as T[]);
    const link = response.headers.get('Link') ?? '';
    url = link.match(/<([^>]+)>;\s*rel="next"/)?.[1] ?? null;
  }

  return records;
}

export function fetchShopifyProducts(store: ShopifyStoreCredential): Promise<ShopifyProductRecord[]> {
  const fields = [
    'id', 'title', 'handle', 'body_html', 'vendor', 'product_type', 'status', 'tags',
    'created_at', 'updated_at', 'published_at', 'variants', 'images',
  ].join(',');
  const url = `https://${store.shop_domain}/admin/api/${SHOPIFY_API_VERSION}/products.json?limit=250&fields=${fields}`;
  return fetchPaginated<ShopifyProductRecord>(url, store.access_token, 'products');
}

export function fetchShopifyOrders(store: ShopifyStoreCredential, sinceISO: string): Promise<ShopifyOrderRecord[]> {
  const fields = [
    'id', 'name', 'created_at', 'updated_at', 'currency', 'financial_status',
    'fulfillment_status', 'cancelled_at', 'cancel_reason', 'landing_site',
    'referring_site', 'source_name', 'total_price', 'subtotal_price',
    'current_total_price', 'total_discounts', 'line_items', 'refunds',
  ].join(',');
  const params = new URLSearchParams({
    status: 'any',
    created_at_min: sinceISO,
    limit: '250',
    fields,
  });
  const url = `https://${store.shop_domain}/admin/api/${SHOPIFY_API_VERSION}/orders.json?${params}`;
  return fetchPaginated<ShopifyOrderRecord>(url, store.access_token, 'orders');
}
