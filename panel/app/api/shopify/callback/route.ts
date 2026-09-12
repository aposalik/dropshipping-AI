import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { execute, getSettings } from '@/lib/db';

// Shopify signs OAuth callbacks with HMAC-SHA256 over the sorted query string
// (excluding the `hmac` and `signature` params themselves) using the app secret
// as the key. Return true iff the signature matches.
function verifyShopifyHmac(searchParams: URLSearchParams, secret: string): boolean {
  const hmac = searchParams.get('hmac');
  if (!hmac) return false;
  const pairs: string[] = [];
  searchParams.forEach((value, key) => {
    if (key === 'hmac' || key === 'signature') return;
    pairs.push(`${key}=${value}`);
  });
  pairs.sort();
  const message = pairs.join('&');
  const computed = crypto.createHmac('sha256', secret).update(message).digest('hex');
  try {
    return crypto.timingSafeEqual(Buffer.from(hmac, 'hex'), Buffer.from(computed, 'hex'));
  } catch { return false; }
}

// Redirect back to Settings with a machine-readable error code + message.
function fail(req: NextRequest, code: string, message: string) {
  const url = new URL('/settings', req.url);
  url.searchParams.set('shopify_error', code);
  url.searchParams.set('shopify_error_msg', message);
  return NextResponse.redirect(url);
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const code = searchParams.get('code');
  const state = searchParams.get('state');
  const shop = searchParams.get('shop');

  if (!code || !state || !shop) {
    return fail(req, 'missing_params', 'Shopify redirect was missing required params (code/state/shop).');
  }

  // Verify state (CSRF)
  const storedRaw = (await execute(
    'SELECT value FROM settings WHERE key = ?',
    [`oauth_state_${state}`],
  )).rows[0] as unknown as { value: string } | undefined;
  if (!storedRaw) {
    return fail(req, 'invalid_state', 'OAuth state token not found. Restart the connect flow.');
  }
  const stored = JSON.parse(storedRaw.value) as { shop: string; storeName: string; redirectUri: string; ts?: number };
  if (stored.shop !== shop.toLowerCase()) {
    return fail(req, 'shop_mismatch', `Shop mismatch: expected ${stored.shop}, got ${shop}.`);
  }

  // Load credentials for HMAC verification and token exchange
  const settings = await getSettings();
  const clientId = settings['shopify_client_id'];
  const clientSecret = settings['shopify_client_secret'];
  if (!clientId || !clientSecret) {
    return fail(req, 'missing_credentials', 'Shopify Client ID / Client Secret are not saved in Settings.');
  }

  // Verify HMAC signature (required by Shopify OAuth spec)
  if (!verifyShopifyHmac(searchParams, clientSecret)) {
    return fail(req, 'invalid_hmac', 'Shopify HMAC signature did not verify. Client Secret may be wrong, or the callback was tampered with.');
  }

  // Clean up state (only after HMAC passes, so replayed states without valid HMAC still fail cleanly)
  await execute('DELETE FROM settings WHERE key = ?', [`oauth_state_${state}`]);

  // Exchange code for access token
  try {
    const tokenRes = await fetch(`https://${shop}/admin/oauth/access_token`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ client_id: clientId, client_secret: clientSecret, code }),
    });

    if (!tokenRes.ok) {
      const text = await tokenRes.text();
      // Common cause: redirect_uri mismatch between install and Shopify Partners app config
      const hint = tokenRes.status === 400
        ? ' — most common cause: Redirect URI in Shopify Partners app config does not exactly match the panel URL.'
        : '';
      return fail(req, `token_exchange_${tokenRes.status}`,
        `Shopify token exchange failed (HTTP ${tokenRes.status}): ${text.slice(0, 200)}${hint}`);
    }

    const tokenData = await tokenRes.json() as { access_token: string; scope: string };
    const accessToken = tokenData.access_token;

    // Save to shopify_stores (upsert by shop_domain)
    const existing = (await execute(
      'SELECT id FROM shopify_stores WHERE shop_domain = ?',
      [shop],
    )).rows[0] as unknown as { id: number } | undefined;
    if (existing) {
      await execute(
        'UPDATE shopify_stores SET access_token = ?, active = 1 WHERE id = ?',
        [accessToken, existing.id],
      );
    } else {
      await execute(
        'INSERT INTO shopify_stores (name, shop_domain, access_token, api_key, api_secret) VALUES (?, ?, ?, ?, ?)',
        [stored.storeName, shop, accessToken, clientId, clientSecret],
      );
    }

    const url = new URL('/settings', req.url);
    url.searchParams.set('shopify_success', shop);
    return NextResponse.redirect(url);
  } catch (e) {
    return fail(req, 'exception', e instanceof Error ? e.message : 'Unknown error during token exchange.');
  }
}
