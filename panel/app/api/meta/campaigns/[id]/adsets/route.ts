import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { getAdSets, enrichAdSet, type DatePreset } from '@/lib/meta-ads';

function getSetting(key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? '';
}

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const token = getSetting('meta_system_user_token').trim();
  if (!token) {
    return NextResponse.json(
      { error: 'Meta Ads not configured' },
      { status: 400 },
    );
  }

  const { id } = await params;
  const datePreset = (req.nextUrl.searchParams.get('date_preset') ?? 'last_7d') as DatePreset;

  try {
    const raw = await getAdSets(id, token, datePreset);
    const adsets = raw.map(enrichAdSet);
    return NextResponse.json({ adsets, date_preset: datePreset });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to fetch ad sets' },
      { status: 500 },
    );
  }
}
