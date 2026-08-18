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
    return NextResponse.json({
      ok: false,
      step: 'settings',
      error: 'No CJ credentials in DB. Save your API Key (or email + password) in Settings first.',
    });
  }

  let token: string | null = null;
  let authMethod = '';

  // Try API key first
  if (apiKey) {
    authMethod = 'api_key';
    token = apiKey;
  } else {
    // Try email+password auth
    authMethod = 'email_password';
    db.prepare("DELETE FROM buffer_cache WHERE cache_key = 'cj_token'").run();

    const authRes = await fetch(`${CJ_BASE}/v1/authentication/getAccessToken`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email, password }),
    });
    const authText = await authRes.text();
    let authData: Record<string, unknown>;
    try { authData = JSON.parse(authText); } catch {
      return NextResponse.json({ ok: false, step: 'auth_parse', httpStatus: authRes.status, raw: authText.slice(0, 300) });
    }
    if (!authRes.ok || String(authData.code) !== '200') {
      return NextResponse.json({ ok: false, step: 'auth', httpStatus: authRes.status, code: authData.code, message: authData.message });
    }
    token = (authData.data as Record<string, string>)?.accessToken ?? null;
    if (!token) return NextResponse.json({ ok: false, step: 'auth_token', error: 'No accessToken in response', raw: authData });
  }

  // Test product search
  const searchRes = await fetch(`${CJ_BASE}/v1/product/list?productName=pet&pageNum=1&pageSize=3`, {
    headers: { 'CJ-Access-Token': token },
  });
  const searchText = await searchRes.text();
  let searchData: Record<string, unknown>;
  try { searchData = JSON.parse(searchText); } catch {
    return NextResponse.json({ ok: false, step: 'search_parse', authMethod, httpStatus: searchRes.status, raw: searchText.slice(0, 300) });
  }

  if (!searchRes.ok || String(searchData.code) !== '200') {
    return NextResponse.json({ ok: false, step: 'search', authMethod, httpStatus: searchRes.status, code: searchData.code, message: searchData.message });
  }

  const list = (searchData.data as Record<string, unknown>)?.list as { productNameEn: string; sellPrice: string }[] ?? [];
  return NextResponse.json({
    ok: true,
    authMethod,
    tokenPreview: token.slice(0, 20) + '...',
    searchTotal: (searchData.data as Record<string, number>)?.total ?? 0,
    sample: list.slice(0, 2).map(p => ({ name: p.productNameEn?.slice(0, 50), price: p.sellPrice })),
  });
}
