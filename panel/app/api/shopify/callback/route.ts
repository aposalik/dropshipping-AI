import { NextRequest, NextResponse } from 'next/server';
import { execute, getSettings } from '@/lib/db';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const shop = searchParams.get('shop');

  if (!code || !state || !shop) {
    return NextResponse.redirect(new URL('/settings?error=missing_params', req.url));
  }

  // Verify state
  const storedRaw = (await execute('SELECT value FROM settings WHERE key = ?', [`oauth_state_${state}`])).rows[0] as unknown as { value: string } | undefined;
  if (!storedRaw) {
    return NextResponse.redirect(new URL('/settings?error=invalid_state', req.url));
  }

  const stored = JSON.parse(storedRaw.value) as { shop: string; storeName: string; redirectUri: string };
  if (stored.shop !== shop) {
    return NextResponse.redirect(new URL('/settings?error=shop_mismatch', req.url));
  }

  // Clean up state
  await execute('DELETE FROM settings WHERE key = ?', [`oauth_state_${state}`]);

  // Exchange code for access token
  const settings = await getSettings();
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
    const existing = (await execute('SELECT id FROM shopify_stores WHERE shop_domain = ?', [shop])).rows[0] as unknown as { id: number } | undefined;
    if (existing) {
      await execute('UPDATE shopify_stores SET access_token = ?, active = 1 WHERE id = ?', [accessToken, existing.id]);
    } else {
      await execute(
        'INSERT INTO shopify_stores (name, shop_domain, access_token, api_key, api_secret) VALUES (?, ?, ?, ?, ?)',
        [stored.storeName, shop, accessToken, clientId, clientSecret]
      );
    }

    return NextResponse.redirect(new URL('/settings?success=connected', req.url));
  } catch (e) {
    console.error('OAuth callback error:', e);
    return NextResponse.redirect(new URL('/settings?error=exception', req.url));
  }
}
