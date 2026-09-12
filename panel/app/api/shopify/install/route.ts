import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import crypto from 'crypto';

// Normalize whatever the user typed into `foo.myshopify.com`
function normalizeShopDomain(raw: string): string {
  let s = raw.trim().toLowerCase();
  s = s.replace(/^https?:\/\//, '');
  s = s.replace(/\/+$/, '');
  s = s.replace(/\/.+$/, ''); // strip any path
  if (!s.includes('.')) s = `${s}.myshopify.com`;
  return s;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const shopRaw = searchParams.get('shop');
  const storeName = searchParams.get('name') || shopRaw || 'My Store';

  if (!shopRaw) return NextResponse.json({ error: 'shop param required' }, { status: 400 });

  const shop = normalizeShopDomain(shopRaw);
  if (!/^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(shop)) {
    return NextResponse.json(
      { error: `Shop domain "${shop}" is not a valid *.myshopify.com URL. Enter your Shopify subdomain (e.g. "mystore" or "mystore.myshopify.com").` },
      { status: 400 },
    );
  }

  const settings = await getSettings();
  const clientId = settings['shopify_client_id'];
  if (!clientId) return NextResponse.json({ error: 'Shopify Client ID not saved in Settings yet' }, { status: 400 });

  const state = crypto.randomBytes(16).toString('hex');
  // Scopes are admin-editable via Settings; fall back to a working default.
  const scopes = settings['shopify_scopes']
    || 'read_orders,read_products,write_themes,read_customers,read_inventory';

  // Detect the panel's public URL. Prefer X-Forwarded-* (correct behind Vercel /
  // proxy / tunnel), then Host header. HTTPS unless we're clearly on localhost.
  const forwardedProto = req.headers.get('x-forwarded-proto');
  const forwardedHost = req.headers.get('x-forwarded-host');
  const host = forwardedHost || req.headers.get('host') || '';
  if (!host) {
    return NextResponse.json(
      { error: 'Cannot detect panel URL from request headers. Set NEXT_PUBLIC_APP_URL in the panel .env, or make sure your reverse proxy forwards Host.' },
      { status: 500 },
    );
  }
  const isLocalhost = /^(localhost|127\.|0\.0\.0\.0)/i.test(host);
  const protocol = forwardedProto || (isLocalhost ? 'http' : 'https');
  const redirectUri = `${protocol}://${host}/api/shopify/callback`;

  // Store state + shop + name temporarily
  await execute(
    'INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)',
    [`oauth_state_${state}`, JSON.stringify({ shop, storeName, redirectUri, ts: Date.now() })],
  );

  const installUrl = `https://${shop}/admin/oauth/authorize`
    + `?client_id=${encodeURIComponent(clientId)}`
    + `&scope=${encodeURIComponent(scopes)}`
    + `&redirect_uri=${encodeURIComponent(redirectUri)}`
    + `&state=${state}`;

  return NextResponse.redirect(installUrl);
}
