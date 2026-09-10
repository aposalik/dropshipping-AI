import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSetting } from '@/lib/db';
import { loadCampaignEconomics } from '@/lib/economics-store';
import { evaluateFunnelDiagnosisSet } from '@/lib/funnel-diagnosis';
import {
  loadCurrentFunnelDiagnoses,
  loadFunnelDiagnosisHistory,
  saveFunnelDiagnoses,
} from '@/lib/funnel-diagnosis-store';
import { enrichCampaign, getCampaigns, parseDatePreset, type DatePreset } from '@/lib/meta-ads';
import { evaluateTrackingHealth, type TrackingHealthSnapshot } from '@/lib/tracking-health';
import { loadCurrentTrackingSnapshot } from '@/lib/tracking-health-store';

export const maxDuration = 55;

async function credentials() {
  return {
    accountId: ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim(),
    token: ((await getSetting('meta_system_user_token')) ?? '').trim(),
  };
}

function fallbackTracking(datePreset: DatePreset): TrackingHealthSnapshot {
  const now = new Date();
  const end = now.toISOString().slice(0, 10);
  const startDate = new Date(`${end}T00:00:00.000Z`);
  startDate.setUTCDate(startDate.getUTCDate() - (datePreset === 'today' ? 0 : datePreset === 'last_7d' ? 6 : 29));
  return evaluateTrackingHealth({
    periodStart: startDate.toISOString().slice(0, 10),
    periodEnd: end,
    checkedAt: now.toISOString(),
    sourceCollectedAt: now.toISOString(),
    metaReachable: null,
    pixelConfigured: null,
    meta: {
      impressions: 0,
      landingPageViews: 0,
      addToCart: 0,
      initiateCheckout: 0,
      purchases: 0,
      purchaseValue: 0,
      currency: null,
    },
    shopify: {
      orders: 0,
      netRevenue: 0,
      currency: null,
      refunds: 0,
      cancellations: 0,
      sourceComplete: false,
    },
  });
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId } = await credentials();
  if (!accountId) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });

  const datePreset = parseDatePreset(req.nextUrl.searchParams.get('date_preset'));
  const levelParam = req.nextUrl.searchParams.get('level');
  const level = levelParam === 'account' || levelParam === 'campaign' ? levelParam : undefined;
  const scopeId = req.nextUrl.searchParams.get('scope_id') ?? undefined;
  const limit = Number.parseInt(req.nextUrl.searchParams.get('limit') ?? '30', 10) || 30;
  const [current, history] = await Promise.all([
    loadCurrentFunnelDiagnoses(accountId, datePreset),
    loadFunnelDiagnosisHistory(accountId, datePreset, { level, id: scopeId, limit }),
  ]);
  return NextResponse.json({ current, history, date_preset: datePreset });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId, token } = await credentials();
  if (!accountId || !token) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  const datePreset = parseDatePreset(req.nextUrl.searchParams.get('date_preset'));

  try {
    // Meta is read only here. Shopify financial truth comes from Phase 2's persisted,
    // exactly attributed reconciliation; Phase 3's persisted verdict is the prerequisite.
    const campaigns = (await getCampaigns(accountId, token, datePreset)).map(enrichCampaign);
    const savedTracking = await loadCurrentTrackingSnapshot(accountId, datePreset);
    const tracking = savedTracking ?? fallbackTracking(datePreset);
    const economics = await loadCampaignEconomics(accountId, campaigns, tracking.status);
    const evaluated = evaluateFunnelDiagnosisSet({
      accountId,
      datePreset,
      campaigns,
      tracking,
      economics,
    });
    await saveFunnelDiagnoses(accountId, datePreset, [evaluated.account, ...evaluated.campaigns]);

    return NextResponse.json({
      ok: true,
      date_preset: datePreset,
      account: evaluated.account,
      campaigns: evaluated.campaigns,
      reads: {
        meta_campaigns: campaigns.length,
        tracking_snapshot_available: savedTracking !== null,
        economics_campaigns: Object.keys(economics).length,
      },
      external_write_policy: 'NO_EXTERNAL_WRITES',
      automation_policy: evaluated.account.automationPolicy,
    });
  } catch (error: unknown) {
    return NextResponse.json(
      { error: error instanceof Error ? error.message : 'Funnel diagnosis evaluation failed' },
      { status: 500 },
    );
  }
}
