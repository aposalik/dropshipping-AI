import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSetting } from '@/lib/db';
import {
  enrichAd,
  enrichAdSet,
  enrichCampaign,
  getAds,
  getAdSets,
  getCampaigns,
  parseDatePreset,
} from '@/lib/meta-ads';
import {
  saveAdSetSnapshots,
  saveAdSnapshots,
  saveCampaignSnapshots,
} from '@/lib/meta-snapshots';

export const maxDuration = 55;
const MAX_CONCURRENCY = 4;

export async function POST(req: Request) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rawAccountId = ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim();
  const token = ((await getSetting('meta_system_user_token')) ?? '').trim();
  if (!rawAccountId || !token) {
    return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  }

  const url = new URL(req.url);
  const datePreset = parseDatePreset(url.searchParams.get('date_preset'));

  try {
    const campaigns = (await getCampaigns(rawAccountId, token, datePreset)).map(enrichCampaign);
    await saveCampaignSnapshots(rawAccountId, datePreset, campaigns);

    let adSetCount = 0;
    let adCount = 0;
    const errors: { campaign_id: string; message: string }[] = [];
    let cursor = 0;

    async function worker() {
      while (cursor < campaigns.length) {
        const campaign = campaigns[cursor++];
        try {
          const [adSetsRaw, adsRaw] = await Promise.all([
            getAdSets(campaign.id, token, datePreset),
            getAds(campaign.id, token, datePreset),
          ]);
          const adSets = adSetsRaw.map(enrichAdSet);
          const ads = adsRaw.map(enrichAd);
          await Promise.all([
            saveAdSetSnapshots(rawAccountId, datePreset, adSets),
            saveAdSnapshots(rawAccountId, datePreset, ads),
          ]);
          adSetCount += adSets.length;
          adCount += ads.length;
        } catch (error: unknown) {
          errors.push({
            campaign_id: campaign.id,
            message: error instanceof Error ? error.message : 'Campaign detail sync failed',
          });
        }
      }
    }

    await Promise.all(
      Array.from({ length: Math.min(MAX_CONCURRENCY, Math.max(1, campaigns.length)) }, () => worker()),
    );

    return NextResponse.json({
      ok: errors.length === 0,
      date_preset: datePreset,
      campaigns: campaigns.length,
      adsets: adSetCount,
      ads: adCount,
      partial_failures: errors,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Meta insight sync failed' },
      { status: 500 },
    );
  }
}
