import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

const META_API = 'https://graph.facebook.com/v21.0';

function getSetting(key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? '';
}

async function metaPost<T>(path: string, token: string, body: Record<string, unknown>): Promise<T> {
  const url = new URL(`${META_API}${path}`);
  url.searchParams.set('access_token', token);
  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json?.error?.message ?? `Meta API error ${res.status}`);
  }
  return json as T;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rawAccountId = getSetting('meta_account_id').replace(/^act_/, '').trim();
  const token = getSetting('meta_system_user_token').trim();

  if (!rawAccountId || !token) {
    return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  }

  const body = await req.json();
  const {
    campaignName,
    dailyBudget,
    countries,
    ageMin,
    ageMax,
    placements,
    pageId,
    imageUrl,
    adCopy,
    ctaButton,
    destinationUrl,
  } = body as {
    campaignName: string;
    dailyBudget: number;
    countries: string[];
    ageMin: number;
    ageMax: number;
    placements: string[];
    pageId: string;
    imageUrl: string;
    adCopy: string;
    ctaButton: string;
    destinationUrl: string;
  };

  if (!campaignName?.trim()) return NextResponse.json({ error: 'Campaign name is required' }, { status: 400 });
  if (!dailyBudget || dailyBudget < 1) return NextResponse.json({ error: 'Daily budget must be at least $1' }, { status: 400 });
  if (!pageId?.trim()) return NextResponse.json({ error: 'Facebook Page ID is required' }, { status: 400 });
  if (!imageUrl?.trim()) return NextResponse.json({ error: 'Ad image URL is required' }, { status: 400 });
  if (!destinationUrl?.trim()) return NextResponse.json({ error: 'Destination URL is required' }, { status: 400 });

  const actId = `act_${rawAccountId}`;

  try {
    // 1 — Campaign
    const campaign = await metaPost<{ id: string }>(`/${actId}/campaigns`, token, {
      name: campaignName.trim(),
      objective: 'OUTCOME_SALES',
      status: 'PAUSED',
      special_ad_categories: [],
    });

    // 2 — Ad Set targeting
    const fbPositions: string[] = [];
    const igPositions: string[] = [];
    if (placements?.includes('feed'))    { fbPositions.push('feed');   igPositions.push('stream'); }
    if (placements?.includes('reels'))   { fbPositions.push('reels');  igPositions.push('reels'); }
    if (placements?.includes('stories')) { fbPositions.push('story');  igPositions.push('story'); }

    const targeting: Record<string, unknown> = {
      geo_locations: { countries: (countries?.length ? countries : ['US']) },
      age_min: ageMin ?? 18,
      age_max: ageMax ?? 65,
    };
    if (fbPositions.length > 0 || igPositions.length > 0) {
      targeting.publisher_platforms = ['facebook', 'instagram'];
      if (fbPositions.length > 0) targeting.facebook_positions = fbPositions;
      if (igPositions.length > 0) targeting.instagram_positions = igPositions;
    }

    const adSet = await metaPost<{ id: string }>(`/${actId}/adsets`, token, {
      name: `${campaignName.trim()} — Ad Set`,
      campaign_id: campaign.id,
      daily_budget: Math.round(dailyBudget * 100),
      billing_event: 'IMPRESSIONS',
      optimization_goal: 'OFFSITE_CONVERSIONS',
      status: 'PAUSED',
      targeting,
    });

    // 3 — Creative
    const creative = await metaPost<{ id: string }>(`/${actId}/adcreatives`, token, {
      name: `${campaignName.trim()} Creative`,
      object_story_spec: {
        page_id: pageId.trim(),
        link_data: {
          image_url: imageUrl.trim(),
          message: adCopy ?? '',
          link: destinationUrl.trim(),
          call_to_action: {
            type: ctaButton ?? 'SHOP_NOW',
            value: { link: destinationUrl.trim() },
          },
        },
      },
    });

    // 4 — Ad
    const ad = await metaPost<{ id: string }>(`/${actId}/ads`, token, {
      name: `${campaignName.trim()} — Ad`,
      adset_id: adSet.id,
      creative: { creative_id: creative.id },
      status: 'PAUSED',
    });

    return NextResponse.json({
      ok: true,
      campaign_id: campaign.id,
      adset_id: adSet.id,
      ad_id: ad.id,
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Campaign creation failed' },
      { status: 500 },
    );
  }
}
