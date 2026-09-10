const META_API = 'https://graph.facebook.com/v21.0';

export type DatePreset = 'today' | 'last_7d' | 'last_30d';
export type MetaObjectLevel = 'campaign' | 'adset' | 'ad';

export interface MetaObjectIdentity {
  id: string;
  type: MetaObjectLevel;
  name: string;
  status: string;
  accountId: string;
  campaignId: string | null;
  adSetId: string | null;
}

export class MetaStatusMutationError extends Error {
  readonly certainty: 'DEFINITE_REJECTION' | 'AMBIGUOUS_EXTERNAL_STATE';
  readonly httpStatus: number | null;
  constructor(message: string, certainty: MetaStatusMutationError['certainty'], httpStatus: number | null = null) {
    super(message);
    this.name = 'MetaStatusMutationError';
    this.certainty = certainty;
    this.httpStatus = httpStatus;
  }
}

const DATE_PRESETS = new Set<DatePreset>(['today', 'last_7d', 'last_30d']);

export function parseDatePreset(value: string | null): DatePreset {
  return DATE_PRESETS.has(value as DatePreset) ? value as DatePreset : 'last_7d';
}

export interface MetaActionMetric {
  action_type: string;
  value: string;
}

export interface MetaInsights {
  date_start?: string;
  date_stop?: string;
  spend: string;
  impressions: string;
  reach: string;
  clicks: string;
  inline_link_clicks?: string;
  ctr: string;
  cpc: string;
  cpm?: string;
  frequency: string;
  actions?: MetaActionMetric[];
  action_values?: MetaActionMetric[];
  outbound_clicks?: MetaActionMetric[];
  outbound_clicks_ctr?: MetaActionMetric[];
  cost_per_outbound_click?: MetaActionMetric[];
}

export interface MetaCampaign {
  id: string;
  name: string;
  status: string;
  objective?: string;
  daily_budget?: string;
  insights?: { data: MetaInsights[] };
}

export interface MetaAdSet {
  id: string;
  campaign_id?: string;
  name: string;
  status: string;
  daily_budget?: string;
  targeting?: {
    geo_locations?: { countries?: string[] };
    age_min?: number;
    age_max?: number;
    flexible_spec?: { interests?: { id: string; name: string }[] }[];
  };
  insights?: { data: MetaInsights[] };
}

export interface MetaCreative {
  id: string;
  name?: string;
  thumbnail_url?: string;
  image_url?: string;
  object_story_spec?: {
    link_data?: {
      link?: string;
      message?: string;
      name?: string;
      image_hash?: string;
    };
    video_data?: {
      video_id?: string;
      message?: string;
      title?: string;
      call_to_action?: { value?: { link?: string } };
    };
  };
}

export interface MetaAd {
  id: string;
  campaign_id?: string;
  adset_id?: string;
  name: string;
  status: string;
  effective_status?: string;
  creative?: MetaCreative;
  insights?: { data: MetaInsights[] };
}

export interface EnrichedMetaMetrics {
  spend: string;
  impressions: number;
  reach: number;
  clicks: number;
  link_clicks: number;
  outbound_clicks: number;
  ctr: string;
  outbound_ctr: string;
  cpc: string;
  cpm: string;
  frequency: string;
  landing_page_views: number;
  add_to_cart: number;
  initiate_checkout: number;
  purchases: number;
  purchase_value: string;
  cpa: string;
  roas: string;
  aov: string;
  date_start: string | null;
  date_stop: string | null;
}

export interface EnrichedCampaign extends EnrichedMetaMetrics {
  id: string;
  name: string;
  status: string;
  objective?: string | null;
  daily_budget: string | null;
}

export interface EnrichedAdSet extends EnrichedMetaMetrics {
  id: string;
  campaign_id: string | null;
  name: string;
  status: string;
  daily_budget: string | null;
  targeting: {
    countries: string[];
    age_min?: number;
    age_max?: number;
    interests: string[];
  } | null;
}

export interface EnrichedAd extends EnrichedMetaMetrics {
  id: string;
  campaign_id: string | null;
  adset_id: string | null;
  name: string;
  status: string;
  effective_status: string;
  creative: {
    id: string;
    name: string;
    thumbnail_url: string;
    destination_url: string;
    message: string;
  } | null;
}

export async function metaFetch<T>(path: string, params: Record<string, string>, token: string): Promise<T> {
  const url = new URL(`${META_API}${path}`);
  for (const [key, value] of Object.entries(params)) url.searchParams.set(key, value);

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json?.error?.message || `Meta API error ${res.status}`);
  }
  return json as T;
}

const INSIGHT_FIELDS = [
  'date_start',
  'date_stop',
  'spend',
  'impressions',
  'reach',
  'clicks',
  'inline_link_clicks',
  'ctr',
  'cpc',
  'cpm',
  'frequency',
  'actions',
  'action_values',
  'outbound_clicks',
  'outbound_clicks_ctr',
  'cost_per_outbound_click',
].join(',');

function insightField(datePreset: DatePreset): string {
  return `insights.date_preset(${datePreset}){${INSIGHT_FIELDS}}`;
}

export interface MetaTrackingConfiguration {
  reachable: boolean;
  currency: string | null;
  pixelConfigured: boolean | null;
  pixelCount: number | null;
  configurationExplanation: string;
}

export async function getTrackingConfiguration(accountId: string, token: string): Promise<MetaTrackingConfiguration> {
  const account = await metaFetch<{ currency?: string }>(`/act_${accountId}`, { fields: 'currency' }, token);
  try {
    const pixels = await metaFetch<{ data?: Array<{ id: string; name?: string; last_fired_time?: string }> }>(
      `/act_${accountId}/adspixels`,
      { fields: 'id,name,last_fired_time', limit: '100' },
      token,
    );
    const count = pixels.data?.length ?? 0;
    return {
      reachable: true,
      currency: account.currency ?? null,
      pixelConfigured: count > 0 ? true : null,
      pixelCount: count,
      configurationExplanation: count > 0
        ? `${count} Pixel/dataset source(s) visible through the ad account.`
        : 'No legacy Pixel is visible through the ad account endpoint. Shopify may still be connected through Meta Dataset; verify the Dataset ID and asset assignment before launch.',
    };
  } catch {
    return {
      reachable: true,
      currency: account.currency ?? null,
      pixelConfigured: null,
      pixelCount: null,
      configurationExplanation: 'Pixel/dataset configuration is not visible with the current token permissions.',
    };
  }
}

export async function getCampaigns(
  accountId: string,
  token: string,
  datePreset: DatePreset = 'last_7d',
): Promise<MetaCampaign[]> {
  const data = await metaFetch<{ data: MetaCampaign[] }>(
    `/act_${accountId}/campaigns`,
    {
      fields: `id,name,status,objective,daily_budget,${insightField(datePreset)}`,
      limit: '100',
    },
    token,
  );
  return data.data ?? [];
}

export async function getAdSets(
  campaignId: string,
  token: string,
  datePreset: DatePreset = 'last_7d',
): Promise<MetaAdSet[]> {
  const data = await metaFetch<{ data: MetaAdSet[] }>(
    `/${campaignId}/adsets`,
    {
      fields: `id,campaign_id,name,status,daily_budget,targeting,${insightField(datePreset)}`,
      limit: '100',
    },
    token,
  );
  return data.data ?? [];
}

export async function getAds(
  campaignId: string,
  token: string,
  datePreset: DatePreset = 'last_7d',
): Promise<MetaAd[]> {
  const data = await metaFetch<{ data: MetaAd[] }>(
    `/${campaignId}/ads`,
    {
      fields: `id,campaign_id,adset_id,name,status,effective_status,creative{id,name,thumbnail_url,image_url,object_story_spec},${insightField(datePreset)}`,
      limit: '200',
    },
    token,
  );
  return data.data ?? [];
}

/** @deprecated Status writes are orchestrated only by the Safe Action Engine. */
export async function setObjectStatus(
  objectId: string,
  status: 'ACTIVE' | 'PAUSED',
  token: string,
): Promise<{ success: boolean }> {
  return postMetaObjectStatus(objectId, status, token);
}

export async function getMetaObjectIdentity(
  objectId: string,
  objectType: MetaObjectLevel,
  token: string,
): Promise<MetaObjectIdentity> {
  // Each level includes a type-specific field so a polymorphic Graph ID cannot be
  // mislabeled by the client (campaign objective, ad-set optimization goal, ad parent ID).
  const fields = objectType === 'campaign'
    ? 'id,name,status,account_id,objective'
    : objectType === 'adset'
      ? 'id,name,status,account_id,campaign_id,optimization_goal'
      : 'id,name,status,effective_status,account_id,campaign_id,adset_id';
  const object = await metaFetch<{
    id?: string; name?: string; status?: string; account_id?: string;
    campaign_id?: string; adset_id?: string; objective?: string; optimization_goal?: string;
  }>(`/${objectId}`, { fields }, token);
  if (!object.id || !object.name || !object.status || !object.account_id) {
    throw new Error('Meta object identity response is incomplete');
  }
  if (object.id !== objectId) throw new Error('Meta returned a different object ID');
  if (objectType === 'campaign' && !object.objective) throw new Error('Meta object type does not identify a campaign');
  if (objectType === 'adset' && (!object.campaign_id || !object.optimization_goal)) throw new Error('Meta object type does not identify an ad set');
  if (objectType === 'ad' && (!object.campaign_id || !object.adset_id)) throw new Error('Meta object type does not identify an ad');
  return {
    id: object.id,
    type: objectType,
    name: object.name,
    status: object.status,
    accountId: object.account_id,
    campaignId: object.campaign_id ?? null,
    adSetId: object.adset_id ?? null,
  };
}

export async function postMetaObjectStatus(
  objectId: string,
  status: 'ACTIVE' | 'PAUSED',
  token: string,
  request: typeof fetch = fetch,
): Promise<{ success: boolean }> {
  const url = new URL(`${META_API}/${objectId}`);
  let response: Response;
  try {
    response = await request(url.toString(), {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status }),
    });
  } catch (error: unknown) {
    throw new MetaStatusMutationError(
      error instanceof Error ? error.message : 'Meta status request transport failed',
      'AMBIGUOUS_EXTERNAL_STATE',
    );
  }
  let payload: unknown;
  try {
    payload = await response.json();
  } catch {
    throw new MetaStatusMutationError('Meta returned an unreadable mutation response', 'AMBIGUOUS_EXTERNAL_STATE', response.status);
  }
  if (!response.ok) {
    const message = typeof payload === 'object' && payload && 'error' in payload
      ? String((payload as { error?: { message?: string } }).error?.message ?? `Meta API rejected status mutation (${response.status})`)
      : `Meta API rejected status mutation (${response.status})`;
    const certainty = response.status >= 400 && response.status < 500
      ? 'DEFINITE_REJECTION'
      : 'AMBIGUOUS_EXTERNAL_STATE';
    throw new MetaStatusMutationError(message, certainty, response.status);
  }
  if ((payload as { success?: unknown })?.success !== true) {
    throw new MetaStatusMutationError('Meta response did not confirm status mutation success', 'AMBIGUOUS_EXTERNAL_STATE', response.status);
  }
  return { success: true };
}

export function getInsights(object: MetaCampaign | MetaAdSet | MetaAd): MetaInsights | undefined {
  return object.insights?.data?.[0];
}

const ACTION_ALIASES = {
  landingPageView: ['landing_page_view'],
  addToCart: ['add_to_cart', 'omni_add_to_cart', 'offsite_conversion.fb_pixel_add_to_cart'],
  initiateCheckout: ['initiate_checkout', 'omni_initiated_checkout', 'offsite_conversion.fb_pixel_initiate_checkout'],
  purchase: ['purchase', 'omni_purchase', 'offsite_conversion.fb_pixel_purchase'],
  linkClick: ['link_click'],
} as const;

function firstActionValue(actions: MetaActionMetric[] | undefined, aliases: readonly string[]): number {
  if (!actions) return 0;
  for (const alias of aliases) {
    const match = actions.find(action => action.action_type === alias);
    if (match) return Number.parseFloat(match.value) || 0;
  }
  return 0;
}

function ratio(numerator: number, denominator: number): number {
  return denominator > 0 ? numerator / denominator : 0;
}

export function computeROAS(insights: MetaInsights | undefined): number {
  const spend = Number.parseFloat(insights?.spend ?? '0') || 0;
  return ratio(getPurchaseValue(insights), spend);
}

export function getPurchaseCount(insights: MetaInsights | undefined): number {
  return firstActionValue(insights?.actions, ACTION_ALIASES.purchase);
}

export function getPurchaseValue(insights: MetaInsights | undefined): number {
  return firstActionValue(insights?.action_values, ACTION_ALIASES.purchase);
}

export function enrichMetrics(insights: MetaInsights | undefined): EnrichedMetaMetrics {
  const spend = Number.parseFloat(insights?.spend ?? '0') || 0;
  const purchases = getPurchaseCount(insights);
  const purchaseValue = getPurchaseValue(insights);
  const linkClicks = Number.parseInt(insights?.inline_link_clicks ?? '0', 10)
    || firstActionValue(insights?.actions, ACTION_ALIASES.linkClick);
  const outboundClicks = firstActionValue(insights?.outbound_clicks, ['outbound_click']);
  const outboundCtr = firstActionValue(insights?.outbound_clicks_ctr, ['outbound_click']);

  return {
    spend: spend.toFixed(2),
    impressions: Number.parseInt(insights?.impressions ?? '0', 10) || 0,
    reach: Number.parseInt(insights?.reach ?? '0', 10) || 0,
    clicks: Number.parseInt(insights?.clicks ?? '0', 10) || 0,
    link_clicks: linkClicks,
    outbound_clicks: outboundClicks,
    ctr: (Number.parseFloat(insights?.ctr ?? '0') || 0).toFixed(2),
    outbound_ctr: outboundCtr.toFixed(2),
    cpc: (Number.parseFloat(insights?.cpc ?? '0') || 0).toFixed(2),
    cpm: (Number.parseFloat(insights?.cpm ?? '0') || 0).toFixed(2),
    frequency: (Number.parseFloat(insights?.frequency ?? '0') || 0).toFixed(2),
    landing_page_views: firstActionValue(insights?.actions, ACTION_ALIASES.landingPageView),
    add_to_cart: firstActionValue(insights?.actions, ACTION_ALIASES.addToCart),
    initiate_checkout: firstActionValue(insights?.actions, ACTION_ALIASES.initiateCheckout),
    purchases,
    purchase_value: purchaseValue.toFixed(2),
    cpa: (purchases > 0 ? spend / purchases : 0).toFixed(2),
    roas: ratio(purchaseValue, spend).toFixed(2),
    aov: ratio(purchaseValue, purchases).toFixed(2),
    date_start: insights?.date_start ?? null,
    date_stop: insights?.date_stop ?? null,
  };
}

export function enrichCampaign(campaign: MetaCampaign): EnrichedCampaign {
  return {
    id: campaign.id,
    name: campaign.name,
    status: campaign.status,
    objective: campaign.objective ?? null,
    daily_budget: campaign.daily_budget ? (Number.parseInt(campaign.daily_budget, 10) / 100).toFixed(2) : null,
    ...enrichMetrics(getInsights(campaign)),
  };
}

export function enrichAdSet(adSet: MetaAdSet): EnrichedAdSet {
  return {
    id: adSet.id,
    campaign_id: adSet.campaign_id ?? null,
    name: adSet.name,
    status: adSet.status,
    daily_budget: adSet.daily_budget ? (Number.parseInt(adSet.daily_budget, 10) / 100).toFixed(2) : null,
    targeting: adSet.targeting ? {
      countries: adSet.targeting.geo_locations?.countries ?? [],
      age_min: adSet.targeting.age_min,
      age_max: adSet.targeting.age_max,
      interests: (adSet.targeting.flexible_spec?.[0]?.interests ?? []).map(interest => interest.name),
    } : null,
    ...enrichMetrics(getInsights(adSet)),
  };
}

function creativeDestination(creative: MetaCreative | undefined): string {
  return creative?.object_story_spec?.link_data?.link
    ?? creative?.object_story_spec?.video_data?.call_to_action?.value?.link
    ?? '';
}

function creativeMessage(creative: MetaCreative | undefined): string {
  return creative?.object_story_spec?.link_data?.message
    ?? creative?.object_story_spec?.video_data?.message
    ?? '';
}

export function enrichAd(ad: MetaAd): EnrichedAd {
  return {
    id: ad.id,
    campaign_id: ad.campaign_id ?? null,
    adset_id: ad.adset_id ?? null,
    name: ad.name,
    status: ad.status,
    effective_status: ad.effective_status ?? ad.status,
    creative: ad.creative ? {
      id: ad.creative.id,
      name: ad.creative.name ?? '',
      thumbnail_url: ad.creative.thumbnail_url ?? ad.creative.image_url ?? '',
      destination_url: creativeDestination(ad.creative),
      message: creativeMessage(ad.creative),
    } : null,
    ...enrichMetrics(getInsights(ad)),
  };
}
