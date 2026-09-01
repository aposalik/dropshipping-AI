import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

interface ApiConnection {
  id: number;
  provider: string;
  label: string;
  api_key: string;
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
    SELECT id, provider, label,
      substr(api_key, 1, 8) || '••••••••' || substr(api_key, -4) as api_key_masked,
      top_up_usd, balance, balance_unit, last_checked, added_at
    FROM api_connections
    ORDER BY added_at DESC
  `);
  const rows = result.rows as unknown as (Omit<ApiConnection, 'api_key'> & { api_key_masked: string; top_up_usd: number | null })[];

  return NextResponse.json({ connections: rows });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const body = await req.json() as { provider: string; label: string; api_key: string };
  if (!body.provider || !body.label || !body.api_key) {
    return NextResponse.json({ error: 'provider, label and api_key are required' }, { status: 400 });
  }

  const result = await execute(
    'INSERT INTO api_connections (provider, label, api_key) VALUES (?, ?, ?)',
    [body.provider.trim(), body.label.trim(), body.api_key.trim()]
  );

  return NextResponse.json({ id: result.lastInsertRowid }, { status: 201 });
}
