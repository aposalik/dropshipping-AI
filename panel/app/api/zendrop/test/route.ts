import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value?.trim() || null;
}

const CANDIDATE_BASES = [
  'https://api.zendrop.com/v1',
  'https://api.zendrop.com/api/v1',
  'https://api.zendrop.com/public/v1',
  'https://app.zendrop.com/api/v1',
];

async function probe(base: string, token: string) {
  const res = await fetch(`${base}/catalog?limit=1&page=1`, {
    headers: {
      'Authorization': `Bearer ${token}`,
      'Accept': 'application/json',
      'Content-Type': 'application/json',
    },
    signal: AbortSignal.timeout(8000),
  });
  const ct = res.headers.get('content-type') ?? '';
  const isJson = ct.includes('application/json');

  if (!isJson) {
    const text = await res.text();
    return { base, ok: false, status: res.status, ct, snippet: text.slice(0, 100) };
  }

  const body = await res.json().catch(() => ({}));
  return { base, ok: res.ok && !body?.error, status: res.status, ct, body };
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const token = getSetting('zendrop_api_key');
  if (!token) return NextResponse.json({ ok: false, error: 'No Zendrop API token configured' });

  const customBase = getSetting('zendrop_api_base');
  if (customBase) {
    const r = await probe(customBase, token).catch(e => ({ base: customBase, ok: false, error: String(e) }));
    if ('body' in r && r.ok) {
      const total = (r.body as Record<string, unknown>)?.total ?? (r.body as Record<string, unknown>)?.data ?? '?';
      return NextResponse.json({ ok: true, message: `Connected via ${r.base} — ${total} products` });
    }
    return NextResponse.json({ ok: false, error: `${r.base} returned status=${'status' in r ? r.status : 'unknown'}`, details: r });
  }

  // Auto-probe all candidates
  const results = await Promise.all(CANDIDATE_BASES.map(b => probe(b, token).catch(e => ({ base: b, ok: false, error: String(e) }))));
  const winner = results.find(r => 'ok' in r && r.ok);

  if (winner && 'body' in winner) {
    const total = (winner.body as Record<string, unknown>)?.total ?? '?';
    return NextResponse.json({
      ok: true,
      message: `Connected via ${winner.base} — ${total} products`,
      workingBase: winner.base,
    });
  }

  return NextResponse.json({
    ok: false,
    error: 'No working Zendrop API endpoint found. Check Settings → Zendrop → API Base URL.',
    probeResults: results.map(r => ({
      base: 'base' in r ? r.base : '?',
      status: 'status' in r ? r.status : null,
      ct: 'ct' in r ? r.ct : null,
      snippet: 'snippet' in r ? r.snippet : null,
    })),
  });
}
