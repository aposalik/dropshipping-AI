import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSetting } from '@/lib/db';

const META_API = 'https://graph.facebook.com/v21.0';

async function metaPost<T>(path: string, token: string, body: Record<string, unknown>): Promise<T> {
  const url = new URL(`${META_API}${path}`);
  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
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

  const rawAccountId = ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim();
  const token = ((await getSetting('meta_system_user_token')) ?? '').trim();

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
    shopifyStoreId,
    shopifyProductId,
    shopifyProductTitle,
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
    shopifyStoreId?: number;
    shopifyProductId?: string | number;
    shopifyProductTitle?: string;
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
      url_tags: `utm_source=facebook&utm_medium=paid_social&utm_campaign=${encodeURIComponent(campaign.id)}&utm_content={{ad.id}}`,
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

    let mappingSaved = false;
    if (Number.isInteger(Number(shopifyStoreId)) && shopifyProductId && shopifyProductTitle) {
      try {
        await execute(`INSERT INTO meta_campaign_product_mappings (
          account_id, campaign_id, campaign_name, store_id, product_id, variant_id,
          product_title, match_method, confirmed, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, '', ?, 'campaign_created', 1, datetime('now'), datetime('now'))
        ON CONFLICT(account_id, campaign_id) DO UPDATE SET
          campaign_name=excluded.campaign_name, store_id=excluded.store_id,
          product_id=excluded.product_id, product_title=excluded.product_title,
          match_method='campaign_created', confirmed=1, updated_at=datetime('now')`, [
          rawAccountId, campaign.id, campaignName.trim(), Number(shopifyStoreId),
          String(shopifyProductId), String(shopifyProductTitle),
        ]);
        mappingSaved = true;
      } catch (mappingError) {
        console.error('[meta] campaign created but product mapping failed:', mappingError);
      }
    }

    return NextResponse.json({
      ok: true,
      campaign_id: campaign.id,
      adset_id: adSet.id,
      ad_id: ad.id,
      product_mapping_saved: mappingSaved,
      tracking: 'utm_campaign=campaign_id&utm_content=ad_id',
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Campaign creation failed' },
      { status: 500 },
    );
  }
}
