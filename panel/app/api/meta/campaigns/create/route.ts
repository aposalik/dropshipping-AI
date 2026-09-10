import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSetting } from '@/lib/db';
import { CAMPAIGN_BUILDER_POLICY, campaignReviewDigest } from '@/lib/campaign-builder';
import { loadCampaignDraftReadiness } from '@/lib/campaign-builder-server';
import {
  assertReviewedDraft, checkpointCampaignMaterialization, getCampaignDraft,
  recordCampaignMaterialization, reserveCampaignMaterialization,
} from '@/lib/campaign-draft-store';
import { materializePausedCampaign, postMetaCreationObject } from '@/lib/campaign-materializer';

function requestError(error: unknown, status = 400) {
  return NextResponse.json({ error: error instanceof Error ? error.message : 'Campaign creation failed' }, { status });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  let input: Record<string, unknown>;
  try {
    const parsed = await req.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw new Error('Request body must be an object');
    input = parsed as Record<string, unknown>;
    const unknown = Object.keys(input).filter(key => !['draftId', 'version', 'reviewDigest', 'confirmation'].includes(key));
    if (unknown.length) throw new Error(`Unknown request field(s): ${unknown.sort().join(', ')}`);
    if (input.confirmation !== CAMPAIGN_BUILDER_POLICY.confirmation) throw new Error(`Exact confirmation ${CAMPAIGN_BUILDER_POLICY.confirmation} is required`);
  } catch (error: unknown) { return requestError(error); }

  const draftId = String(input.draftId ?? '');
  const version = Number(input.version);
  const reviewDigest = String(input.reviewDigest ?? '');
  const draft = await getCampaignDraft(draftId).catch(() => null);
  if (!draft) return NextResponse.json({ error: 'Draft not found' }, { status: 404 });

  if (draft.status !== 'REVIEWED') {
    return NextResponse.json({
      error: draft.status === 'MATERIALIZING'
        ? 'Meta materialization is already reserved. No retry was attempted.'
        : `Draft has already reached ${draft.status}. No duplicate Meta hierarchy was created.`,
      draft, alreadyProcessed: true,
    }, { status: draft.status === 'MATERIALIZING' ? 409 : 200 });
  }

  try { assertReviewedDraft(draft, { version, reviewDigest }); } catch (error: unknown) { return requestError(error, 409); }

  const currentReadiness = await loadCampaignDraftReadiness(draft.normalized);
  const currentDigest = campaignReviewDigest(draft.normalized, currentReadiness, draft.version);
  if (currentReadiness.status !== 'READY' || currentReadiness.blockers.length) {
    return NextResponse.json({ error: 'Current economics or tracking readiness blocks Meta materialization.', blockers: currentReadiness.blockers }, { status: 409 });
  }
  if (currentDigest !== draft.reviewDigest) {
    return NextResponse.json({ error: 'Economics, tracking, account, or reviewed content changed after final review. Save and review the draft again.' }, { status: 409 });
  }

  const [rawAccountId, token] = await Promise.all([getSetting('meta_account_id'), getSetting('meta_system_user_token')]);
  const accountId = (rawAccountId ?? '').replace(/^act_/, '').trim();
  const accessToken = (token ?? '').trim();
  if (!accountId || !accessToken) return NextResponse.json({ error: 'Meta account and system-user token must be configured' }, { status: 400 });
  if (!draft.normalized.conversionSourceId) return NextResponse.json({ error: 'Pixel/Dataset ID is required for PURCHASE optimization' }, { status: 400 });

  const reservation = await reserveCampaignMaterialization({ id: draft.id, version, reviewDigest });
  if (!reservation.reserved) {
    return NextResponse.json({ error: 'Meta materialization was already reserved. No retry was attempted.', draft: reservation.draft }, { status: 409 });
  }

  const shopifyProduct = draft.normalized.product.source === 'SHOPIFY' ? draft.normalized.product : null;
  const result = await materializePausedCampaign({
    draft: draft.normalized, accountId,
    post: (path, payload) => postMetaCreationObject(path, accessToken, payload),
    checkpoint: async (state, ids) => { await checkpointCampaignMaterialization({ id: draft.id, meta: ids, state }); },
    saveShopifyMapping: shopifyProduct ? async campaignId => {
      await execute(`INSERT INTO meta_campaign_product_mappings (
        account_id, campaign_id, campaign_name, store_id, product_id, variant_id,
        product_title, match_method, confirmed, created_at, updated_at
      ) VALUES (?, ?, ?, ?, ?, ?, ?, 'campaign_created', 1, datetime('now'), datetime('now'))
      ON CONFLICT(account_id, campaign_id) DO UPDATE SET
        campaign_name=excluded.campaign_name, store_id=excluded.store_id, product_id=excluded.product_id,
        variant_id=excluded.variant_id, product_title=excluded.product_title,
        match_method='campaign_created', confirmed=1, updated_at=datetime('now')`,
      [accountId, campaignId, draft.normalized.campaignName, shopifyProduct.storeId, shopifyProduct.productId, shopifyProduct.variantId, shopifyProduct.title]);
    } : undefined,
  });

  const saved = await recordCampaignMaterialization({ id: draft.id, status: result.status, meta: result.ids, error: result.error });
  const response = {
    ok: result.status === 'CREATED_PAUSED', status: result.status, draft: saved,
    campaign_id: result.ids.campaignId, adset_id: result.ids.adSetId, creative_id: result.ids.creativeId, ad_id: result.ids.adId,
    product_mapping_saved: result.productMappingSaved, error: result.error,
    tracking: 'utm_campaign=campaign_id&utm_content=ad_id', warning: CAMPAIGN_BUILDER_POLICY.warning,
  };
  return NextResponse.json(response, { status: result.status === 'CREATED_PAUSED' ? 200 : 502 });
}
