import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSetting } from '@/lib/db';
import { enrichAdSet, getAdSets, parseDatePreset } from '@/lib/meta-ads';
import { saveAdSetSnapshots } from '@/lib/meta-snapshots';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rawAccountId = ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim();
  const token = ((await getSetting('meta_system_user_token')) ?? '').trim();
  if (!rawAccountId || !token) {
    return NextResponse.json(
      { error: 'Meta Ads not configured' },
      { status: 400 },
    );
  }

  const { id } = await params;
  const datePreset = parseDatePreset(req.nextUrl.searchParams.get('date_preset'));

  try {
    const raw = await getAdSets(id, token, datePreset);
    const adsets = raw.map(enrichAdSet);
    let snapshotSaved = true;
    try {
      await saveAdSetSnapshots(rawAccountId, datePreset, adsets);
    } catch (snapshotError) {
      snapshotSaved = false;
      console.error('[meta] ad set snapshot failed:', snapshotError);
    }
    return NextResponse.json({ adsets, date_preset: datePreset, snapshot_saved: snapshotSaved });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to fetch ad sets' },
      { status: 500 },
    );
  }
}
