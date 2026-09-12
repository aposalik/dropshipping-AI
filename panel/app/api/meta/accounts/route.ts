import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

// GET /api/meta/accounts
// Returns all Meta ad accounts sorted by most-recently-used first.
// Also returns the currently active account id (= the top of the sorted list).
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const result = await execute(
    `SELECT id, account_id, name, created_at, last_used_at
     FROM meta_accounts
     ORDER BY COALESCE(last_used_at, created_at) DESC, id DESC`,
  );
  const accounts = result.rows;
  const activeAccountId = accounts.length > 0 ? (accounts[0] as unknown as { account_id: string }).account_id : null;

  return NextResponse.json({ accounts, activeAccountId });
}

// POST /api/meta/accounts
// Body: { account_id, name?, token }
// Adds or upserts a Meta ad account into the switcher.
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { account_id, name, token } = await req.json() as {
    account_id?: string;
    name?: string;
    token?: string;
  };
  if (!account_id || !token) {
    return NextResponse.json({ error: 'account_id and token are required' }, { status: 400 });
  }

  const cleanId = account_id.trim().replace(/^act_/i, '');
  const existing = (await execute(
    'SELECT id FROM meta_accounts WHERE account_id = ?',
    [cleanId],
  )).rows[0] as unknown as { id: number } | undefined;

  if (existing) {
    await execute(
      'UPDATE meta_accounts SET token = ?, name = COALESCE(?, name), last_used_at = datetime(\'now\') WHERE id = ?',
      [token, name ?? null, existing.id],
    );
    return NextResponse.json({ id: existing.id, updated: true });
  }

  const result = await execute(
    'INSERT INTO meta_accounts (account_id, token, name, last_used_at) VALUES (?, ?, ?, datetime(\'now\'))',
    [cleanId, token, name ?? null],
  );
  return NextResponse.json({ id: result.lastInsertRowid });
}

// DELETE /api/meta/accounts?id=<n>
export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

  await execute('DELETE FROM meta_accounts WHERE id = ?', [id]);
  return NextResponse.json({ ok: true });
}
