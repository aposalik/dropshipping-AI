import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSetting } from '@/lib/db';
import { enrichCampaign, getCampaigns, parseDatePreset } from '@/lib/meta-ads';
import { saveCampaignSnapshots } from '@/lib/meta-snapshots';
import { loadCampaignEconomics } from '@/lib/economics-store';
import { loadCurrentTrackingSnapshot } from '@/lib/tracking-health-store';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rawAccountId = ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim();
  const token = ((await getSetting('meta_system_user_token')) ?? '').trim();

  if (!rawAccountId || !token) {
    return NextResponse.json(
      { error: 'Meta Ads not configured. Add your Account ID and System User Token in Settings.' },
      { status: 400 },
    );
  }

  const datePreset = parseDatePreset(req.nextUrl.searchParams.get('date_preset'));

  try {
    const raw = await getCampaigns(rawAccountId, token, datePreset);
    const campaigns = raw.map(enrichCampaign);
    let snapshotSaved = true;
    try {
      await saveCampaignSnapshots(rawAccountId, datePreset, campaigns);
    } catch (snapshotError) {
      snapshotSaved = false;
      console.error('[meta] campaign snapshot failed:', snapshotError);
    }
    const trackingHealth = await loadCurrentTrackingSnapshot(rawAccountId, datePreset);
    const economics = await loadCampaignEconomics(rawAccountId, campaigns, trackingHealth?.status ?? null);
    return NextResponse.json({
      campaigns: campaigns.map(campaign => ({ ...campaign, economics: economics[campaign.id] })),
      date_preset: datePreset,
      snapshot_saved: snapshotSaved,
      tracking_health: trackingHealth,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to fetch campaigns' },
      { status: 500 },
    );
  }
}
