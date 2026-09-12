import { buildMetaPayloadPlan, type NormalizedCampaignDraft } from './campaign-builder.ts';

const META_API = 'https://graph.facebook.com/v21.0';

export async function postMetaCreationObject(
  path: string, token: string, payload: Record<string, unknown>, fetchImpl: typeof fetch = fetch,
): Promise<{ id: string }> {
  const response = await fetchImpl(`${META_API}${path}`, {
    method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(payload),
  });
  const json = await response.json() as { id?: string; error?: { message?: string } };
  if (!response.ok || !json.id) throw new Error(json.error?.message ?? `Meta API error ${response.status}`);
  return { id: json.id };
}

export interface MetaMaterializationIds {
  campaignId: string | null;
  adSetId: string | null;
  creativeId: string | null;
  adId: string | null;
}
export interface CampaignMaterializationResult {
  status: 'CREATED_PAUSED' | 'PARTIAL_FAILURE' | 'MATERIALIZATION_FAILED';
  ids: MetaMaterializationIds;
  error: string | null;
  productMappingSaved: boolean;
}
export type MetaPost = (path: string, body: Record<string, unknown>) => Promise<{ id: string }>;

export async function materializePausedCampaign(input: {
  draft: NormalizedCampaignDraft;
  accountId: string;
  post: MetaPost;
  checkpoint?: (state: string, ids: MetaMaterializationIds) => Promise<void>;
  saveShopifyMapping?: (campaignId: string) => Promise<void>;
}): Promise<CampaignMaterializationResult> {
  const ids: MetaMaterializationIds = { campaignId: null, adSetId: null, creativeId: null, adId: null };
  const checkpoint = async (state: string) => input.checkpoint?.(state, { ...ids });
  try {
    const campaignPlan = buildMetaPayloadPlan(input.draft, { accountId: input.accountId });
    const campaign = await input.post(campaignPlan.campaign.path, { ...campaignPlan.campaign.body, status: 'PAUSED' });
    ids.campaignId = campaign.id;
    await checkpoint('CAMPAIGN_CREATED_PAUSED');

    const adSetPlan = buildMetaPayloadPlan(input.draft, { accountId: input.accountId, campaignId: campaign.id });
    const adSet = await input.post(adSetPlan.adSet.path, { ...adSetPlan.adSet.body, status: 'PAUSED' });
    ids.adSetId = adSet.id;
    await checkpoint('ADSET_CREATED_PAUSED');

    const creativePlan = buildMetaPayloadPlan(input.draft, { accountId: input.accountId, campaignId: campaign.id });
    const creative = await input.post(creativePlan.creative.path, creativePlan.creative.body);
    ids.creativeId = creative.id;
    await checkpoint('CREATIVE_CREATED');

    const adPlan = buildMetaPayloadPlan(input.draft, {
      accountId: input.accountId, campaignId: campaign.id, adSetId: adSet.id, creativeId: creative.id,
    });
    const ad = await input.post(adPlan.ad.path, { ...adPlan.ad.body, status: 'PAUSED' });
    ids.adId = ad.id;
    await checkpoint('AD_CREATED_PAUSED');

    if (input.draft.product.source === 'SHOPIFY' && input.saveShopifyMapping) {
      try {
        await input.saveShopifyMapping(campaign.id);
      } catch (error: unknown) {
        return { status: 'PARTIAL_FAILURE', ids, error: `PAUSED Meta hierarchy was created, but Shopify product mapping failed: ${error instanceof Error ? error.message : 'Unknown mapping error'}`, productMappingSaved: false };
      }
    }
    return { status: 'CREATED_PAUSED', ids, error: null, productMappingSaved: input.draft.product.source === 'SHOPIFY' };
  } catch (error: unknown) {
    const anyCreated = Object.values(ids).some(Boolean);
    return {
      status: anyCreated ? 'PARTIAL_FAILURE' : 'MATERIALIZATION_FAILED', ids,
      error: error instanceof Error ? error.message : 'Meta materialization failed', productMappingSaved: false,
    };
  }
}
