const META_API = 'https://graph.facebook.com/v21.0';

export type DatePreset = 'today' | 'last_7d' | 'last_30d';

export interface MetaInsights {
  spend: string;
  impressions: string;
  reach: string;
  clicks: string;
  ctr: string;
  cpc: string;
  frequency: string;
  actions?: { action_type: string; value: string }[];
  action_values?: { action_type: string; value: string }[];
}

export interface MetaCampaign {
  id: string;
  name: string;
  status: string;
  daily_budget?: string;
  insights?: { data: MetaInsights[] };
}

export interface MetaAdSet {
  id: string;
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

async function metaFetch<T>(path: string, params: Record<string, string>, token: string): Promise<T> {
  const url = new URL(`${META_API}${path}`);
  for (const [k, v] of Object.entries(params)) url.searchParams.set(k, v);

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Bearer ${token}` },
  });
  const json = await res.json();
  if (!res.ok) {
    throw new Error(json?.error?.message || `Meta API error ${res.status}`);
  }
  return json as T;
}

const INSIGHT_FIELDS = 'spend,impressions,reach,clicks,ctr,cpc,frequency,actions,action_values';

export async function getCampaigns(
  accountId: string,
  token: string,
  datePreset: DatePreset = 'last_7d',
): Promise<MetaCampaign[]> {
  const data = await metaFetch<{ data: MetaCampaign[] }>(
    `/act_${accountId}/campaigns`,
    {
      fields: `id,name,status,daily_budget,insights.date_preset(${datePreset}){${INSIGHT_FIELDS}}`,
      limit: '50',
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
      fields: `id,name,status,daily_budget,targeting,insights.date_preset(${datePreset}){${INSIGHT_FIELDS}}`,
      limit: '50',
    },
    token,
  );
  return data.data ?? [];
}

export async function setObjectStatus(
  objectId: string,
  status: 'ACTIVE' | 'PAUSED',
  token: string,
): Promise<{ success: boolean }> {
  const url = new URL(`${META_API}/${objectId}`);
  const res = await fetch(url.toString(), {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${token}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ status }),
  });
  const json = await res.json();
  if (!res.ok) throw new Error(json?.error?.message || `Meta API error ${res.status}`);
  return json as { success: boolean };
}

export function getInsights(campaign: MetaCampaign | MetaAdSet): MetaInsights | undefined {
  return campaign.insights?.data?.[0];
}

export function computeROAS(insights: MetaInsights | undefined): number {
  const spend = parseFloat(insights?.spend ?? '0');
  if (spend === 0) return 0;
  const revenue = (insights?.action_values ?? []).find(a => a.action_type === 'purchase');
  return revenue ? parseFloat(revenue.value) / spend : 0;
}

export function getPurchaseCount(insights: MetaInsights | undefined): number {
  const match = (insights?.actions ?? []).find(a => a.action_type === 'purchase');
  return parseFloat(match?.value ?? '0');
}

export function enrichCampaign(c: MetaCampaign) {
  const ins = getInsights(c);
  return {
    id: c.id,
    name: c.name,
    status: c.status,
    daily_budget: c.daily_budget ? (parseInt(c.daily_budget) / 100).toFixed(2) : null,
    spend: parseFloat(ins?.spend ?? '0').toFixed(2),
    impressions: parseInt(ins?.impressions ?? '0'),
    clicks: parseInt(ins?.clicks ?? '0'),
    ctr: parseFloat(ins?.ctr ?? '0').toFixed(2),
    cpc: parseFloat(ins?.cpc ?? '0').toFixed(2),
    frequency: parseFloat(ins?.frequency ?? '0').toFixed(2),
    reach: parseInt(ins?.reach ?? '0'),
    roas: computeROAS(ins).toFixed(2),
    purchases: getPurchaseCount(ins),
  };
}

export function enrichAdSet(a: MetaAdSet) {
  const ins = getInsights(a);
  return {
    id: a.id,
    name: a.name,
    status: a.status,
    daily_budget: a.daily_budget ? (parseInt(a.daily_budget) / 100).toFixed(2) : null,
    spend: parseFloat(ins?.spend ?? '0').toFixed(2),
    impressions: parseInt(ins?.impressions ?? '0'),
    clicks: parseInt(ins?.clicks ?? '0'),
    ctr: parseFloat(ins?.ctr ?? '0').toFixed(2),
    cpc: parseFloat(ins?.cpc ?? '0').toFixed(2),
    frequency: parseFloat(ins?.frequency ?? '0').toFixed(2),
    reach: parseInt(ins?.reach ?? '0'),
    roas: computeROAS(ins).toFixed(2),
    purchases: getPurchaseCount(ins),
    targeting: a.targeting ? {
      countries: a.targeting.geo_locations?.countries ?? [],
      age_min: a.targeting.age_min,
      age_max: a.targeting.age_max,
      interests: (a.targeting.flexible_spec?.[0]?.interests ?? []).map(i => i.name),
    } : null,
  };
}
