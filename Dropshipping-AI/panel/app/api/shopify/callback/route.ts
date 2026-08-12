import { NextRequest, NextResponse } from 'next/server';
import db from '@/lib/db';

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const shop = searchParams.get('shop');

  if (!code || !state || !shop) {
    return NextResponse.redirect(new URL('/settings?error=missing_params', req.url));
  }

  // Verify state
  const storedRaw = db.prepare('SELECT value FROM settings WHERE key = ?').get(`oauth_state_${state}`) as { value: string } | undefined;
  if (!storedRaw) {
    return NextResponse.redirect(new URL('/settings?error=invalid_state', req.url));
  }

  const stored = JSON.parse(storedRaw.value) as { shop: string; storeName: string; redirectUri: string };
  if (stored.shop !== shop) {
    return NextResponse.redirect(new URL('/settings?error=shop_mismatch', req.url));
  }

  // Clean up state
  db.prepare('DELETE FROM settings WHERE key = ?').run(`oauth_state_${state}`);

  // Exchange code for access token
  const settings = getSettings();
  const clientId = settings['shopify_client_id'];
  const clientSecret = settings['shopify_client_secret'];

  if (!clientId || !clientSecret) {
    return NextResponse.redirect(new URL('/settings?error=missing_credentials', req.url));
  }

  try {
    const tokenRes = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
    });

    if (!tokenRes.ok) {
      const text = await tokenRes.text();
      console.error('Token exchange failed:', tokenRes.status, text);
      return NextResponse.redirect(new URL(`/settings?error=token_exchange_${tokenRes.status}`, req.url));
    }

    const tokenData = await tokenRes.json() as { access_token: string; scope: string };
    const accessToken = tokenData.access_token;

    // Save to shopify_stores
    const existing = db.prepare('SELECT id FROM shopify_stores WHERE shop_domain = ?').get(shop) as { id: number } | undefined;
    if (existing) {
      db.prepare('UPDATE shopify_stores SET access_token = ?, active = 1 WHERE id = ?').run(accessToken, existing.id);
    } else {
      db.prepare(
        'INSERT INTO shopify_stores (name, shop_domain, access_token, api_key, api_secret) VALUES (?, ?, ?, ?, ?)'
      ).run(stored.storeName, shop, accessToken, clientId, clientSecret);
    }

    return NextResponse.redirect(new URL('/settings?success=connected', req.url));
  } catch (e) {
    console.error('OAuth callback error:', e);
    return NextResponse.redirect(new URL('/settings?error=exception', req.url));
  }
}
