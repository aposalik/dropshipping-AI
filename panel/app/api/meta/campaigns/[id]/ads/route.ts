import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSetting } from '@/lib/db';
import { enrichAd, getAds, parseDatePreset } from '@/lib/meta-ads';
import { saveAdSnapshots } from '@/lib/meta-snapshots';

export async function GET(
  req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rawAccountId = ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim();
  const token = ((await getSetting('meta_system_user_token')) ?? '').trim();
  if (!rawAccountId || !token) {
    return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  }

  const { id } = await params;
  const datePreset = parseDatePreset(req.nextUrl.searchParams.get('date_preset'));

  try {
    const raw = await getAds(id, token, datePreset);
    const ads = raw.map(enrichAd);
    let snapshotSaved = true;
    try {
      await saveAdSnapshots(rawAccountId, datePreset, ads);
    } catch (snapshotError) {
      snapshotSaved = false;
      console.error('[meta] ad snapshot failed:', snapshotError);
    }
    return NextResponse.json({ ads, date_preset: datePreset, snapshot_saved: snapshotSaved });
  } catch (error: unknown) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Failed to fetch ads' },
      { status: 500 },
    );
  }
}
