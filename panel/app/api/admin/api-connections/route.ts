import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { parseApiConnectionProvider } from '@/lib/api-connections/providers';
import { jsonSafeInsertId } from '@/lib/api-connections/serialization';
import {
  decryptApiConnectionSecret,
  encryptApiConnectionSecret,
  maskApiConnectionSecret,
} from '@/lib/api-connections/secrets';

interface ApiConnectionRow {
  id: number;
  provider: string;
  label: string;
  api_key: string;
  top_up_usd: number | null;
  balance: number | null;
  balance_unit: string | null;
  last_checked: string | null;
  added_at: string;
}

export async function GET() {
  const session = await getSession();
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const result = await execute(`
    SELECT id, provider, label, api_key, top_up_usd, balance, balance_unit, last_checked, added_at
    FROM api_connections
    ORDER BY added_at DESC, id DESC
  `);
  const rows = result.rows as unknown as ApiConnectionRow[];

  // Never let one un-decryptable row poison the whole list. A row encrypted
  // in a different environment (local dev fallback, rotated JWT_SECRET, or
  // manual DB edit) is surfaced with a sentinel mask so the operator can
  // delete or replace it from the UI.
  const connections = rows.map(({ api_key, ...row }) => {
    let plaintext: string | null = null;
    let unreadable = false;
    try {
      plaintext = row.provider === 'trendtrack'
        ? decryptApiConnectionSecret(api_key)
        : api_key;
    } catch {
      unreadable = true;
    }
    const api_key_masked = unreadable
      ? '[unreadable — remove and re-add]'
      : maskApiConnectionSecret(plaintext ?? '');
    return { ...row, api_key_masked, unreadable };
  });
  return NextResponse.json({ connections });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  const provider = parseApiConnectionProvider(body?.provider);
  const label = typeof body?.label === 'string' ? body.label.trim() : '';
  const apiKey = typeof body?.api_key === 'string' ? body.api_key.trim() : '';
  if (!provider) {
    return NextResponse.json({ error: 'Unsupported API provider.' }, { status: 400 });
  }
  if (!label || !apiKey) {
    return NextResponse.json({ error: 'provider, label and api_key are required' }, { status: 400 });
  }

  let storedKey = apiKey;
  if (provider === 'trendtrack') {
    try {
      storedKey = encryptApiConnectionSecret(apiKey);
    } catch {
      return NextResponse.json({ error: 'TrendTrack key encryption is not configured on the server.' }, { status: 500 });
    }
  }

  const result = await execute(
    'INSERT INTO api_connections (provider, label, api_key) VALUES (?, ?, ?)',
    [provider, label, storedKey]
  );

  return NextResponse.json({ id: jsonSafeInsertId(result.lastInsertRowid) }, { status: 201 });
}
