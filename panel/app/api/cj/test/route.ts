import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

const CJ_BASE = 'https://developers.cjdropshipping.com/api2.0';

function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value?.trim() || null;
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const apiKey = getSetting('cj_api_key');
  const email = getSetting('cj_email');
  const password = getSetting('cj_password');

  if (!apiKey && (!email || !password)) {
    return NextResponse.json({ ok: false, step: 'settings', error: 'No CJ credentials found in DB. Save your API Key in Settings first.' });
  }

  // Clear cached token to force a fresh auth
  db.prepare("DELETE FROM buffer_cache WHERE cache_key = 'cj_access_token'").run();

  // Build auth body
  const authBody = apiKey ? { apiKey } : { email, password };
  const authMethod = apiKey ? 'apiKey' : 'email+password';

  const authRes = await fetch(`${CJ_BASE}/v1/authentication/getAccessToken`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(authBody),
  });

  const authText = await authRes.text();
  let authData: Record<string, unknown>;
  try { authData = JSON.parse(authText); } catch {
    return NextResponse.json({ ok: false, step: 'auth_parse', httpStatus: authRes.status, raw: authText.slice(0, 400) });
  }

  if (!authRes.ok || (authData.code !== 200 && String(authData.code) !== '200')) {
    return NextResponse.json({ ok: false, step: 'auth', authMethod, httpStatus: authRes.status, code: authData.code, message: authData.message });
  }

  const tokenData = authData.data as Record<string, string>;
  const token = tokenData?.accessToken;
  const expiry = tokenData?.accessTokenExpiryDate;

  if (!token) return NextResponse.json({ ok: false, step: 'token_missing', authData });

  // Test product search
  const searchRes = await fetch(`${CJ_BASE}/v1/product/list?productName=pet&pageNum=1&pageSize=3`, {
    headers: { 'CJ-Access-Token': token },
  });
  const searchData = await searchRes.json();

  if (!searchRes.ok || (searchData.code !== 200 && String(searchData.code) !== '200')) {
    return NextResponse.json({ ok: false, step: 'search', authMethod, httpStatus: searchRes.status, code: searchData.code, message: searchData.message });
  }

  const list = (searchData.data?.list ?? []) as { productNameEn: string; sellPrice: string }[];
  return NextResponse.json({
    ok: true,
    authMethod,
    tokenExpiry: expiry,
    searchTotal: searchData.data?.total ?? 0,
    sample: list.slice(0, 3).map((p) => ({ name: p.productNameEn?.slice(0, 50), price: `$${p.sellPrice}` })),
  });
}
