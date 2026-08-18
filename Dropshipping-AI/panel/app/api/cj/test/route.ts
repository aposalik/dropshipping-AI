import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { cacheGet, cacheSet } from '@/lib/buffer-cache';

const CJ_BASE = 'https://developers.cjdropshipping.com/api2.0';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const emailRow = db.prepare("SELECT value FROM settings WHERE key = 'cj_email'").get() as { value: string } | undefined;
  const passRow = db.prepare("SELECT value FROM settings WHERE key = 'cj_password'").get() as { value: string } | undefined;

  if (!emailRow?.value || !passRow?.value) {
    return NextResponse.json({ ok: false, step: 'settings', error: 'cj_email or cj_password not found in DB. Save them in Settings first.' });
  }

  // Clear cached token so we get a fresh auth attempt
  db.prepare("DELETE FROM buffer_cache WHERE cache_key = 'cj_token'").run();

  try {
    const res = await fetch(`${CJ_BASE}/v1/authentication/getAccessToken`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ email: emailRow.value, password: passRow.value }),
    });

    const raw = await res.text();
    let data: Record<string, unknown>;
    try { data = JSON.parse(raw); } catch { return NextResponse.json({ ok: false, step: 'parse', httpStatus: res.status, raw: raw.slice(0, 400) }); }

    if (!res.ok || String(data.code) !== '200') {
      return NextResponse.json({ ok: false, step: 'auth', httpStatus: res.status, code: data.code, message: data.message, data: data.data });
    }

    const token = (data.data as Record<string, string>)?.accessToken;
    const expiry = (data.data as Record<string, string>)?.tokenExpiryDate;
    cacheSet('cj_token', { token, expiry: new Date(expiry ?? 0).getTime() });

    // Quick product search test
    const searchRes = await fetch(`${CJ_BASE}/v1/product/list?productName=pet&pageNum=1&pageSize=3`, {
      headers: { 'CJ-Access-Token': token },
    });
    const searchData = await searchRes.json();

    return NextResponse.json({
      ok: true,
      email: emailRow.value,
      token: token.slice(0, 20) + '...',
      tokenExpiry: expiry,
      searchTest: {
        code: searchData.code,
        total: searchData.data?.total ?? 0,
        sample: (searchData.data?.list ?? []).slice(0, 2).map((p: { productNameEn: string; sellPrice: string }) => ({ name: p.productNameEn?.slice(0, 40), price: p.sellPrice })),
      },
    });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, step: 'fetch', error: e instanceof Error ? e.message : String(e) });
  }
}
