import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { bufferQuery, Q_ACCOUNT } from '@/lib/buffer';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const account = db.prepare('SELECT id, name, api_key FROM buffer_accounts WHERE id = ?').get(id) as
    | { id: number; name: string; api_key: string }
    | undefined;
  if (!account) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  try {
    const result = await bufferQuery<{ account: { id: string; email: string; name: string; avatar: string } }>(
      account.api_key,
      Q_ACCOUNT,
    );
    const bufferAccount = result.data?.account;
    return NextResponse.json({ id: account.id, name: account.name, bufferAccount });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 500 });
  }
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  db.prepare('DELETE FROM buffer_accounts WHERE id = ?').run(id);
  return NextResponse.json({ ok: true });
}
