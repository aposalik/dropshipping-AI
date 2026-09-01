import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { bufferQuery, Q_ACCOUNT } from '@/lib/buffer';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const accounts = (await execute('SELECT id, name, created_at FROM buffer_accounts ORDER BY created_at DESC')).rows;
  return NextResponse.json({ accounts });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { name, apiKey } = await req.json();
  if (!name?.trim() || !apiKey?.trim()) {
    return NextResponse.json({ error: 'Name and API key required' }, { status: 400 });
  }

  // Verify the key works before saving
  try {
    const result = await bufferQuery<{ account: { email: string } }>(apiKey, Q_ACCOUNT);
    if (result.errors?.length) throw new Error(result.errors[0].message);
    if (!result.data?.account) throw new Error('Invalid API key — no account returned');
  } catch (e: unknown) {
    return NextResponse.json(
      { error: `API key invalid: ${e instanceof Error ? e.message : 'unknown error'}` },
      { status: 400 },
    );
  }

  const result = await execute('INSERT INTO buffer_accounts (name, api_key) VALUES (?, ?)', [name.trim(), apiKey.trim()]);

  return NextResponse.json({ id: Number(result.lastInsertRowid), name: name.trim() });
}
