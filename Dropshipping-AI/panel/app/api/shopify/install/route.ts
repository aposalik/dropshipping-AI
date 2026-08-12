import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import crypto from 'crypto';

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const shop = searchParams.get('shop');
  const storeName = searchParams.get('name') || shop || 'My Store';

  if (!shop) return NextResponse.json({ error: 'shop param required' }, { status: 400 });

  const settings = getSettings();
  const clientId = settings['shopify_client_id'];
  if (!clientId) return NextResponse.json({ error: 'Shopify Client ID not saved in Settings yet' }, { status: 400 });

  const state = crypto.randomBytes(16).toString('hex');
  const scopes = 'read_orders,read_products,write_themes,read_customers';

  // Detect the panel's host from the request
  const host = req.headers.get('host') || '100.117.235.76:3030';
  const protocol = host.includes('localhost') ? 'http' : 'http';
  const redirectUri = `${protocol}://${host}/api/shopify/callback`;

  // Store state + shop + name temporarily
  db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(`oauth_state_${state}`, JSON.stringify({ shop, storeName, redirectUri }));

  const installUrl = `https://${shop}/admin/oauth/authorize?client_id=${clientId}&scope=${scopes}&redirect_uri=${encodeURIComponent(redirectUri)}&state=${state}`;

  return NextResponse.redirect(installUrl);
}
