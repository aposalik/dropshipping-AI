import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSetting } from '@/lib/db';
import { loadCurrentCreativeMatrix } from '@/lib/creative-matrix-store';
import { loadCampaignEconomics, loadProfiles } from '@/lib/economics-store';
import { loadCurrentFunnelDiagnoses } from '@/lib/funnel-diagnosis-store';
import { enrichCampaign, getCampaigns, type DatePreset } from '@/lib/meta-ads';
import { loadCurrentRecommendations, loadPriorCampaignEvidence } from '@/lib/recommendations-store';
import { loadCurrentTrackingSnapshot } from '@/lib/tracking-health-store';
import {
  buildOptimizerInputSnapshot, evaluateAutoOptimizer, parseOptimizerPolicy, type OptimizerCampaignInput,
} from '@/lib/auto-optimizer';
import {
  ensureDefaultOptimizerPolicy, getOptimizerEvaluationByRequestKey, listOptimizerArtifacts, listOptimizerAudit,
  listOptimizerQueue, loadCurrentOptimizerEvaluation, loadOptimizerPolicyHistory, saveOptimizerEvaluation,
  saveOptimizerPolicy,
} from '@/lib/auto-optimizer-store';
import { assertExactKeys, assertPlainObject, strictInteger, strictRequestKey, strictString } from '@/lib/safe-actions';

export const maxDuration = 55;

async function credentials() {
  return {
    accountId: ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim(),
    token: ((await getSetting('meta_system_user_token')) ?? '').trim(),
  };
}
async function body(req: NextRequest): Promise<Record<string, unknown>> {
  const input = await req.json();
  assertPlainObject(input);
  return input;
}
function errorResponse(error: unknown) {
  const message = error instanceof Error ? error.message : 'Auto-optimizer request failed';
  const status = /Admin role is required/i.test(message) ? 403
    : /not found/i.test(message) ? 404 : /already used|stale|conflict/i.test(message) ? 409 : 400;
  return NextResponse.json({ error: message }, { status });
}
function adminOnly(role: string) {
  if (role !== 'admin') throw new Error('Admin role is required for optimizer policy or kill-switch changes');
}
function parsePreset(value: unknown): DatePreset {
  if (value !== 'today' && value !== 'last_7d' && value !== 'last_30d') throw new Error('datePreset must be today, last_7d, or last_30d');
  return value;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId } = await credentials();
  if (!accountId) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  try {
    const view = req.nextUrl.searchParams.get('view') ?? 'overview';
    if (!['overview', 'history', 'queue'].includes(view)) throw new Error('view must be overview, history, or queue');
    const requestedPreset = req.nextUrl.searchParams.get('date_preset');
    const datePreset = requestedPreset ? parsePreset(requestedPreset) : undefined;
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.nextUrl.searchParams.get('limit') ?? '50', 10) || 50));
    const policy = await ensureDefaultOptimizerPolicy(accountId);
    if (view === 'history') return NextResponse.json({ policy, policyHistory: await loadOptimizerPolicyHistory(accountId, limit), audit: await listOptimizerAudit(accountId, limit) });
    if (view === 'queue') return NextResponse.json({ policy, queue: await listOptimizerQueue(accountId, limit), artifacts: await listOptimizerArtifacts(accountId, limit) });
    const [evaluation, queue, artifacts, audit] = await Promise.all([
      loadCurrentOptimizerEvaluation(accountId, datePreset), listOptimizerQueue(accountId, 25), listOptimizerArtifacts(accountId, 25), listOptimizerAudit(accountId, 30),
    ]);
    return NextResponse.json({ policy, evaluation: evaluation?.evaluation ?? null, queue, artifacts, audit,
      boundaries: { externalWrites: false, schedulerEnabled: false, budgetMutationAllowed: false, queueExecutionAllowed: false } });
  } catch (error: unknown) { return errorResponse(error); }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId, token } = await credentials();
  if (!accountId) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  try {
    const input = await body(req);
    const action = String(input.action ?? '');
    if (action === 'UPDATE_POLICY') {
      adminOnly(session.role);
      assertExactKeys(input, ['action', 'requestKey', 'policy', 'confirmation', 'expectedPolicyVersion', 'expectedPolicyDigest']);
      const current = await ensureDefaultOptimizerPolicy(accountId);
      const expectedPolicyVersion = strictInteger(input.expectedPolicyVersion, 'expectedPolicyVersion');
      const expectedPolicyDigest = strictString(input.expectedPolicyDigest, 'expectedPolicyDigest', { max: 64, pattern: /^[a-f0-9]{64}$/ })!;
      const policy = parseOptimizerPolicy(input.policy);
      if (policy.killSwitchEngaged !== current.config.killSwitchEngaged) throw new Error('Kill switch can only be changed with SET_KILL_SWITCH');
      const enablingPause = !current.config.approvedAutoPauseEnabled && policy.approvedAutoPauseEnabled;
      const required = enablingPause ? 'ENABLE_APPROVED_AUTO_PAUSE' : 'REVIEW_OPTIMIZER_POLICY';
      if (strictString(input.confirmation, 'confirmation', { max: 50 }) !== required) throw new Error(`Type exactly ${required} to confirm`);
      if (policy.approvedAutoPauseEnabled && (policy.mode !== 'SHADOW' || policy.accountSpendCap === null || policy.productSpendCap === null || !policy.capCurrency)) {
        throw new Error('Approved auto-pause requires SHADOW mode and explicit account/product caps with currency');
      }
      const saved = await saveOptimizerPolicy({ accountId, requestKey: strictRequestKey(input.requestKey), requestKind: 'UPDATE_POLICY',
        config: policy, expectedPolicyVersion, expectedPolicyDigest, actorUserId: session.userId });
      return NextResponse.json({ ok: true, ...saved, externalWrite: false, schedulerStarted: false });
    }
    if (action === 'SET_KILL_SWITCH') {
      adminOnly(session.role);
      assertExactKeys(input, ['action', 'requestKey', 'engaged', 'confirmation', 'expectedPolicyVersion', 'expectedPolicyDigest']);
      if (typeof input.engaged !== 'boolean') throw new Error('engaged must be boolean');
      const required = input.engaged ? 'ENGAGE_GLOBAL_KILL_SWITCH' : 'DISENGAGE_GLOBAL_KILL_SWITCH';
      if (strictString(input.confirmation, 'confirmation', { max: 50 }) !== required) throw new Error(`Type exactly ${required} to confirm`);
      const current = await ensureDefaultOptimizerPolicy(accountId);
      const expectedPolicyVersion = strictInteger(input.expectedPolicyVersion, 'expectedPolicyVersion');
      const expectedPolicyDigest = strictString(input.expectedPolicyDigest, 'expectedPolicyDigest', { max: 64, pattern: /^[a-f0-9]{64}$/ })!;
      if (!input.engaged && current.config.mode !== 'SHADOW') throw new Error('Kill switch cannot be disengaged unless policy mode is SHADOW');
      if (!input.engaged && current.config.approvedAutoPauseEnabled
        && (current.config.accountSpendCap === null || current.config.productSpendCap === null || !current.config.capCurrency)) {
        throw new Error('Kill switch cannot be disengaged for approved auto-pause without complete spend caps');
      }
      const saved = await saveOptimizerPolicy({ accountId, requestKey: strictRequestKey(input.requestKey), requestKind: 'SET_KILL_SWITCH',
        config: { ...current.config, killSwitchEngaged: input.engaged }, expectedPolicyVersion, expectedPolicyDigest,
        actorUserId: session.userId });
      return NextResponse.json({ ok: true, ...saved, externalWrite: false, schedulerStarted: false });
    }
    if (action === 'EVALUATE') {
      assertExactKeys(input, ['action', 'requestKey', 'datePreset']);
      if (!token) throw new Error('Meta Ads token not configured');
      const requestKey = strictRequestKey(input.requestKey);
      const existing = await getOptimizerEvaluationByRequestKey(requestKey);
      if (existing) return NextResponse.json({ ok: true, created: false, evaluation: existing.evaluation, externalWrite: false });
      const datePreset = parsePreset(input.datePreset);
      const policy = await ensureDefaultOptimizerPolicy(accountId);
      // Current Meta is read only. All other evidence comes from persisted Phase 2–6 stores.
      const rawCampaigns = await getCampaigns(accountId, token, datePreset);
      const campaigns = rawCampaigns.map(enrichCampaign);
      const spendAvailableByCampaign = new Map(rawCampaigns.map(item => [item.id,
        typeof item.insights?.data?.[0]?.spend === 'string' && Number.isFinite(Number(item.insights.data[0].spend))
          && Number(item.insights.data[0].spend) >= 0]));
      const [tracking, recommendations, diagnoses, matrix, profiles] = await Promise.all([
        loadCurrentTrackingSnapshot(accountId, datePreset), loadCurrentRecommendations(accountId, datePreset),
        loadCurrentFunnelDiagnoses(accountId, datePreset), loadCurrentCreativeMatrix(accountId, datePreset), loadProfiles(),
      ]);
      const economics = await loadCampaignEconomics(accountId, campaigns, tracking?.status ?? null);
      const evaluatedAt = new Date().toISOString();
      const prior = await loadPriorCampaignEvidence(accountId, datePreset, campaigns.map(item => item.id), evaluatedAt.slice(0, 10));
      const recommendationsByCampaign = new Map(recommendations.campaigns.map(item => [item.campaignId, item]));
      const diagnosesByCampaign = new Map(diagnoses.campaigns.map(item => [item.scope.id, item]));
      const creativeItems = matrix ? [...matrix.cells.flatMap(cell => cell.items), ...matrix.ungrouped] : [];
      const profileCurrency = new Map(profiles.map(profile => [`${profile.store_id}:${profile.product_id}:${profile.variant_id}`, profile.currency]));
      const campaignInputs: OptimizerCampaignInput[] = campaigns.map(campaign => {
        const recommendation = recommendationsByCampaign.get(campaign.id) ?? null;
        const economic = economics[campaign.id] ?? null;
        const mapping = economic?.mapping ?? null;
        const currency = mapping ? profileCurrency.get(`${mapping.store_id}:${mapping.product_id}:${mapping.variant_id}`)
          ?? profileCurrency.get(`${mapping.store_id}:${mapping.product_id}:`) ?? null : null;
        const currentDay = recommendation?.state === 'CONFIRMED_LOSER' ? 1 : 0;
        const priorDays = new Set((prior[campaign.id] ?? []).filter(item => (item.contributionProfit ?? 0) < 0
          && item.state === 'CONFIRMED_LOSER').map(item => item.snapshotDate));
        return {
          campaignId: campaign.id, campaignName: campaign.name, currentStatus: campaign.status,
          currentDailyBudget: campaign.daily_budget == null ? null : Number(campaign.daily_budget), currentSpend: Number(campaign.spend) || 0,
          recommendationState: recommendation?.state ?? null,
          recommendationActionKinds: recommendation?.recommendedActions.map(item => item.kind) ?? [],
          recommendationEvaluatedAt: recommendation?.evaluatedAt ?? null,
          recommendationFreshnessStale: recommendation?.freshness.stale ?? true,
          recommendationBlockers: recommendation?.blockers ?? ['Current Phase 6 recommendation is unavailable.'],
          trackingStatus: tracking?.status ?? null, trackingScalingEligible: tracking?.scalingEligible ?? false,
          trackingSourceCollectedAt: tracking?.sourceCollectedAt ?? null,
          economicsStatus: economic?.status ?? null, mappingConfirmed: mapping?.confirmed ?? false,
          productId: mapping?.product_id ?? null,
          productKey: mapping ? `${mapping.store_id}:${mapping.product_id}` : null,
          economicsCurrency: currency, spendEvidenceAvailable: spendAvailableByCampaign.get(campaign.id) === true,
          exactAttributedOrders: economic?.shopify.attributed_orders ?? 0,
          contributionProfit: economic?.actual.contribution_profit ?? null,
          funnelDiagnosis: diagnosesByCampaign.get(campaign.id)?.primaryDiagnosis ?? null,
          funnelEvaluatedAt: diagnosesByCampaign.get(campaign.id)?.evaluatedAt ?? null,
          creativeMatrixEvaluatedAt: matrix?.evaluatedAt ?? null,
          explicitCreativeLabels: creativeItems.filter(item => item.campaignId === campaign.id && item.label).map(item => ({
            adId: item.adId, angle: item.label!.angle, hook: item.label!.hook, concept: item.label!.concept,
            format: item.label!.format, creatorType: item.label!.creatorType, cta: item.label!.cta, offer: item.label!.offer, state: item.state,
          })),
          confirmedLoserDistinctDays: currentDay + priorDays.size,
        };
      });
      const evaluation = evaluateAutoOptimizer({ accountId, datePreset, policy, campaigns: campaignInputs, evaluatedAt });
      const immutableSnapshot = buildOptimizerInputSnapshot({ accountId, datePreset, policy, campaigns: campaignInputs, evaluatedAt });
      const saved = await saveOptimizerEvaluation({ requestKey, evaluation, immutableSnapshot, actorUserId: session.userId });
      return NextResponse.json({ ok: true, created: saved.created, evaluation: saved.record.evaluation,
        externalWrite: false, schedulerStarted: false, budgetMutationAttempted: false, metaMutationAttempted: false });
    }
    throw new Error('action must be EVALUATE, UPDATE_POLICY, or SET_KILL_SWITCH');
  } catch (error: unknown) { return errorResponse(error); }
}
