import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSetting } from '@/lib/db';
import { loadCurrentCreativeMatrix } from '@/lib/creative-matrix-store';
import { loadCampaignEconomics } from '@/lib/economics-store';
import { loadCurrentFunnelDiagnoses } from '@/lib/funnel-diagnosis-store';
import { enrichCampaign, getCampaigns, parseDatePreset } from '@/lib/meta-ads';
import { evaluateRecommendations } from '@/lib/recommendations';
import {
  loadCurrentRecommendations, loadPriorCampaignEvidence, loadRecommendationHistory,
  saveRecommendationEvaluation,
} from '@/lib/recommendations-store';
import { loadCurrentTrackingSnapshot } from '@/lib/tracking-health-store';

export const maxDuration = 55;

async function credentials() {
  return {
    accountId: ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim(),
    token: ((await getSetting('meta_system_user_token')) ?? '').trim(),
  };
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId } = await credentials();
  if (!accountId) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  const datePreset = parseDatePreset(req.nextUrl.searchParams.get('date_preset'));
  const campaignId = req.nextUrl.searchParams.get('campaign_id') ?? undefined;
  const limit = Number.parseInt(req.nextUrl.searchParams.get('limit') ?? '30', 10) || 30;
  const [current, history] = await Promise.all([
    loadCurrentRecommendations(accountId, datePreset),
    loadRecommendationHistory(accountId, datePreset, { campaignId, limit }),
  ]);
  return NextResponse.json({ current: current.account, campaign_snapshots: current.campaigns, history, date_preset: datePreset });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId, token } = await credentials();
  if (!accountId || !token) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  const datePreset = parseDatePreset(req.nextUrl.searchParams.get('date_preset'));
  try {
    // External systems are read-only. This endpoint writes only daily internal evidence snapshots.
    const campaigns = (await getCampaigns(accountId, token, datePreset)).map(enrichCampaign);
    const [tracking, diagnoses, matrix] = await Promise.all([
      loadCurrentTrackingSnapshot(accountId, datePreset),
      loadCurrentFunnelDiagnoses(accountId, datePreset),
      loadCurrentCreativeMatrix(accountId, datePreset),
    ]);
    const economics = await loadCampaignEconomics(accountId, campaigns, tracking?.status ?? null);
    const evaluatedAt = new Date().toISOString();
    const prior = await loadPriorCampaignEvidence(
      accountId, datePreset, campaigns.map(campaign => campaign.id), evaluatedAt.slice(0, 10),
    );
    const evaluation = evaluateRecommendations({
      accountId, datePreset, campaigns, tracking, economics, diagnoses: diagnoses.campaigns,
      creativeMatrix: matrix, priorByCampaign: prior, evaluatedAt,
    });
    await saveRecommendationEvaluation(evaluation, Object.fromEntries(Object.entries(economics)
      .map(([campaignId, value]) => [campaignId, value.actual.contribution_profit])));
    return NextResponse.json({
      ok: true, evaluation,
      reads: {
        meta_campaigns: campaigns.length, tracking_snapshot_available: tracking !== null,
        diagnosis_campaigns: diagnoses.campaigns.length, creative_matrix_available: matrix !== null,
      },
      external_write_policy: 'NO_EXTERNAL_WRITES', automation_policy: evaluation.automationPolicy,
    });
  } catch (error: unknown) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Recommendation evaluation failed' }, { status: 500 });
  }
}
