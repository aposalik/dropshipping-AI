import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSetting } from '@/lib/db';
import { buildCreativeMatrix, validateCreativeTaxonomy } from '@/lib/creative-matrix';
import {
  loadCreativeLabelHistory, loadCreativeLabels, loadCreativeMatrixHistory,
  loadCurrentCreativeMatrix, saveCreativeLabel, saveCreativeMatrix,
} from '@/lib/creative-matrix-store';
import { loadCampaignEconomics, loadMappings } from '@/lib/economics-store';
import { loadCurrentFunnelDiagnoses } from '@/lib/funnel-diagnosis-store';
import { enrichAd, enrichAdSet, enrichCampaign, getAds, getAdSets, getCampaigns, parseDatePreset } from '@/lib/meta-ads';
import { loadCurrentTrackingSnapshot } from '@/lib/tracking-health-store';

export const maxDuration = 55;
const MAX_CONCURRENCY = 4;

async function credentials() {
  return {
    accountId: ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim(),
    token: ((await getSetting('meta_system_user_token')) ?? '').trim(),
  };
}
function periodFor(datePreset: ReturnType<typeof parseDatePreset>, campaigns: ReturnType<typeof enrichCampaign>[]) {
  const starts = campaigns.map(item => item.date_start).filter((value): value is string => Boolean(value)).sort();
  const ends = campaigns.map(item => item.date_stop).filter((value): value is string => Boolean(value)).sort();
  if (starts.length && ends.length) return { start: starts[0], end: ends.at(-1)! };
  const end = new Date().toISOString().slice(0, 10);
  const date = new Date(`${end}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() - (datePreset === 'today' ? 0 : datePreset === 'last_7d' ? 6 : 29));
  return { start: date.toISOString().slice(0, 10), end };
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId } = await credentials();
  if (!accountId) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  const datePreset = parseDatePreset(req.nextUrl.searchParams.get('date_preset'));
  const includeHistory = req.nextUrl.searchParams.get('history') === 'true';
  const adId = req.nextUrl.searchParams.get('ad_id') ?? undefined;
  const limit = Number.parseInt(req.nextUrl.searchParams.get('limit') ?? '30', 10) || 30;
  const [labels, matrix, matrixHistory, labelHistory] = await Promise.all([
    loadCreativeLabels(accountId), loadCurrentCreativeMatrix(accountId, datePreset),
    includeHistory ? loadCreativeMatrixHistory(accountId, datePreset, limit) : Promise.resolve([]),
    includeHistory ? loadCreativeLabelHistory(accountId, adId, limit) : Promise.resolve([]),
  ]);
  return NextResponse.json({ labels, matrix, matrix_history: matrixHistory, label_history: labelHistory, date_preset: datePreset });
}

async function updateLabel(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId } = await credentials();
  if (!accountId) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  let body: Record<string, unknown>;
  try { body = await req.json() as Record<string, unknown>; } catch { return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 }); }
  const adId = typeof body.adId === 'string' ? body.adId.trim() : '';
  const creativeId = typeof body.creativeId === 'string' && body.creativeId.trim() ? body.creativeId.trim() : null;
  const adName = typeof body.adName === 'string' ? body.adName.trim().slice(0, 200) : '';
  if (!adId || adId.length > 100 || !adName) return NextResponse.json({ error: 'adId and adName are required' }, { status: 400 });
  const validation = validateCreativeTaxonomy(body.taxonomy);
  if (!validation.ok) return NextResponse.json({ error: 'Invalid creative taxonomy', details: validation.errors }, { status: 400 });
  const label = await saveCreativeLabel({ accountId, adId, creativeId, adName, taxonomy: validation.value });
  return NextResponse.json({ ok: true, label, external_write_policy: 'NO_EXTERNAL_WRITES' });
}
export const PUT = updateLabel;
export const PATCH = updateLabel;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId, token } = await credentials();
  if (!accountId || !token) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  const datePreset = parseDatePreset(req.nextUrl.searchParams.get('date_preset'));
  try {
    // All Meta access in Phase 5 is read-only. The only writes are internal labels/snapshots.
    const campaigns = (await getCampaigns(accountId, token, datePreset)).map(enrichCampaign);
    type CampaignDetail = {
      campaign: (typeof campaigns)[number];
      adsets: ReturnType<typeof enrichAdSet>[];
      ads: ReturnType<typeof enrichAd>[];
    };
    const detailSlots: Array<CampaignDetail | null> = Array.from({ length: campaigns.length }, () => null);
    const detailErrors: Array<{ campaign_id: string; message: string }> = [];
    let cursor = 0;
    async function detailWorker() {
      while (cursor < campaigns.length) {
        const index = cursor++;
        const campaign = campaigns[index];
        try {
          const [adsets, ads] = await Promise.all([
            getAdSets(campaign.id, token, datePreset),
            getAds(campaign.id, token, datePreset),
          ]);
          detailSlots[index] = { campaign, adsets: adsets.map(enrichAdSet), ads: ads.map(enrichAd) };
        } catch (error: unknown) {
          detailErrors.push({
            campaign_id: campaign.id,
            message: error instanceof Error ? error.message : 'Creative detail read failed',
          });
        }
      }
    }
    await Promise.all(Array.from(
      { length: Math.min(MAX_CONCURRENCY, Math.max(1, campaigns.length)) },
      () => detailWorker(),
    ));
    const details = detailSlots.filter((detail): detail is CampaignDetail => detail !== null);
    const [labels, tracking, mappings, diagnoses, economics] = await Promise.all([
      loadCreativeLabels(accountId), loadCurrentTrackingSnapshot(accountId, datePreset), loadMappings(accountId),
      loadCurrentFunnelDiagnoses(accountId, datePreset), loadCampaignEconomics(accountId, campaigns),
    ]);
    const labelByAd = new Map(labels.map(label => [label.adId, label]));
    const mappingByCampaign = new Map(mappings.map(mapping => [mapping.campaign_id, mapping]));
    const diagnosisByCampaign = new Map(diagnoses.campaigns.map(diagnosis => [diagnosis.scope.id, diagnosis]));
    const items = details.flatMap(({ campaign, adsets, ads }) => {
      const adsetById = new Map(adsets.map(adset => [adset.id, adset]));
      return ads.map(ad => {
        const adset = ad.adset_id ? adsetById.get(ad.adset_id) : null;
        const audienceKey = adset?.targeting ? JSON.stringify(adset.targeting) : null;
        const mapping = mappingByCampaign.get(campaign.id);
        return {
          accountId, ad, campaignId: campaign.id, campaignName: campaign.name,
          productIdentity: mapping ? `${mapping.store_id}:${mapping.product_id}:${mapping.variant_id}` : null,
          objective: campaign.objective ?? null, audienceKey, label: labelByAd.get(ad.id) ?? null,
          diagnosis: diagnosisByCampaign.get(campaign.id) ?? null,
        };
      });
    });
    const matrix = buildCreativeMatrix({
      accountId, datePreset, period: periodFor(datePreset, campaigns), trackingStatus: tracking?.status ?? 'NOT_ENOUGH_DATA',
      items, economicsReadyCampaigns: Object.entries(economics).filter(([, value]) => value.status === 'READY').map(([id]) => id),
    });
    await saveCreativeMatrix(matrix);
    return NextResponse.json({
      ok: detailErrors.length === 0,
      matrix,
      labels,
      reads: {
        meta_campaigns: campaigns.length,
        meta_ads: items.length,
        tracking_snapshot_available: tracking !== null,
        partial_failures: detailErrors,
      },
      external_write_policy: 'NO_EXTERNAL_WRITES', automation_policy: matrix.automationPolicy,
    });
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Creative matrix evaluation failed' }, { status: 500 });
  }
}
