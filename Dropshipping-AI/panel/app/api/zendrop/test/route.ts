import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

const ZENDROP_BASE = 'https://api.zendrop.com/v1';

function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value?.trim() || null;
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const token = getSetting('zendrop_api_key');
  if (!token) return NextResponse.json({ ok: false, error: 'No Zendrop API token configured' });

  try {
    // Hit the catalog endpoint with a minimal query to verify the token works
    const res = await fetch(`${ZENDROP_BASE}/catalog?limit=1&page=1`, {
      headers: {
        'Authorization': `Bearer ${token}`,
        'Content-Type': 'application/json',
        'Accept': 'application/json',
      },
      signal: AbortSignal.timeout(10000),
    });

    const body = await res.json().catch(() => ({}));

    if (!res.ok) {
      return NextResponse.json({
        ok: false,
        error: body?.message ?? body?.error ?? `HTTP ${res.status}`,
        httpStatus: res.status,
      });
    }

    const total = body?.meta?.total ?? body?.total ?? body?.data?.length ?? '?';
    return NextResponse.json({
      ok: true,
      message: `Connected — ${total} catalog products available`,
    });
  } catch (e: unknown) {
    return NextResponse.json({ ok: false, error: e instanceof Error ? e.message : 'Request failed' });
  }
}
