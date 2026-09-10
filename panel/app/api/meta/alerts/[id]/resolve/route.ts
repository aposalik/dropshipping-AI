import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSetting } from '@/lib/db';
import { recordAlertResolution } from '@/lib/safe-action-store';
import { assertExactKeys, assertPlainObject, strictRequestKey, strictString } from '@/lib/safe-actions';

/** Compatibility route: resolution remains local, but cannot bypass the Safe Action audit log. */
export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const { id } = await params;
    if (!/^\d+$/.test(id) || Number(id) < 1) throw new Error('Alert ID is invalid');
    const accountId = ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim();
    if (!accountId) throw new Error('Meta Ads not configured');
    let input: Record<string, unknown> = {};
    if (req.headers.get('content-length') !== '0') {
      const text = await req.text();
      if (text.trim()) { const value: unknown = JSON.parse(text); assertPlainObject(value); input = value; }
    }
    assertExactKeys(input, ['requestKey', 'note']);
    const requestKey = input.requestKey === undefined
      ? `legacy-alert-${id}-${randomUUID()}`
      : strictRequestKey(input.requestKey);
    const note = input.note === undefined ? 'Resolved by a human from the Ad Manager alert surface.' : strictString(input.note, 'note', { max: 1000 })!;
    const result = await recordAlertResolution({
      id: `safe_${randomUUID().replaceAll('-', '')}`, requestKey, accountId, alertId: Number(id), note, actorUserId: session.userId,
    });
    return NextResponse.json({ ok: true, ...result, externalWrite: false, auditedBy: 'SAFE_ACTION_ENGINE' });
  } catch (error: unknown) {
    const message = error instanceof Error ? error.message : 'Alert resolution failed';
    return NextResponse.json({ error: message }, { status: /not found/i.test(message) ? 404 : 400 });
  }
}
