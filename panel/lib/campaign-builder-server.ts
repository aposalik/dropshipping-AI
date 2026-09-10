import { getSetting } from './db.ts';
import { loadProfiles } from './economics-store.ts';
import { loadCurrentTrackingSnapshot } from './tracking-health-store.ts';
import { evaluateCampaignDraftReadiness, type CampaignDraftReadiness, type NormalizedCampaignDraft } from './campaign-builder.ts';

export async function loadCampaignDraftReadiness(draft: NormalizedCampaignDraft): Promise<CampaignDraftReadiness> {
  const [rawAccountId, token, configuredDatasetId, configuredPixelId, profiles] = await Promise.all([
    getSetting('meta_account_id'), getSetting('meta_system_user_token'), getSetting('meta_dataset_id'), getSetting('meta_pixel_id'), loadProfiles(),
  ]);
  const accountId = (rawAccountId ?? '').replace(/^act_/, '').trim() || null;
  const tracking = accountId ? await loadCurrentTrackingSnapshot(accountId, 'last_7d') : null;
  const shopifyProduct = draft.product.source === 'SHOPIFY' ? draft.product : null;
  const profile = shopifyProduct
    ? profiles.find(item => item.store_id === shopifyProduct.storeId && item.product_id === shopifyProduct.productId && item.variant_id === shopifyProduct.variantId)
      ?? profiles.find(item => item.store_id === shopifyProduct.storeId && item.product_id === shopifyProduct.productId && item.variant_id === '')
      ?? null
    : null;
  const readiness = evaluateCampaignDraftReadiness({ draft, accountId, profile, tracking });
  const blockers = [...readiness.blockers];
  if (!(token ?? '').trim()) blockers.push('Meta system-user token is not configured.');
  const configuredConversionSource = [configuredDatasetId, configuredPixelId]
    .map(value => (value ?? '').trim())
    .find(Boolean) ?? '';
  if (configuredConversionSource && configuredConversionSource !== draft.conversionSourceId) {
    blockers.push('Draft Pixel/Dataset ID does not match the configured Meta conversion source.');
  }
  const unique = [...new Set(blockers)];
  return { ...readiness, status: unique.length ? 'NOT_READY' : 'READY', blockers: unique };
}
