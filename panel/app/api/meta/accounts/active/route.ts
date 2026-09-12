import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

// POST /api/meta/accounts/active
// Body: { account_id }
// Bumps last_used_at on the picked account so the switcher preselects it
// next time. Returns the updated active id.
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { account_id } = await req.json() as { account_id?: string };
  if (!account_id) return NextResponse.json({ error: 'account_id required' }, { status: 400 });

  const cleanId = account_id.trim().replace(/^act_/i, '');
  const result = await execute(
    'UPDATE meta_accounts SET last_used_at = datetime(\'now\') WHERE account_id = ?',
    [cleanId],
  );
  if (result.rowsAffected === 0) {
    return NextResponse.json({ error: 'Unknown account_id' }, { status: 404 });
  }
  return NextResponse.json({ ok: true, activeAccountId: cleanId });
}
