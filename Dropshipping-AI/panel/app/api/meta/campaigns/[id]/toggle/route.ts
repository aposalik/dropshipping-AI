import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { setObjectStatus } from '@/lib/meta-ads';

function getSetting(key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? '';
}

export async function POST(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const token = getSetting('meta_system_user_token').trim();
  if (!token) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });

  const { id } = await params;
  const body = await req.json() as { status: 'ACTIVE' | 'PAUSED' };
  if (body.status !== 'ACTIVE' && body.status !== 'PAUSED') {
    return NextResponse.json({ error: 'status must be ACTIVE or PAUSED' }, { status: 400 });
  }

  try {
    await setObjectStatus(id, body.status, token);
    return NextResponse.json({ ok: true, id, status: body.status });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to update status' },
      { status: 500 },
    );
  }
}
