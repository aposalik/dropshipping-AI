import { randomUUID } from 'node:crypto';
import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSetting } from '@/lib/db';
import { loadCurrentCreativeMatrix } from '@/lib/creative-matrix-store';
import { loadCurrentFunnelDiagnoses } from '@/lib/funnel-diagnosis-store';
import type { MetaObjectIdentity } from '@/lib/meta-ads';
import { prepareMetaSafeAction, executeMetaSafeAction } from '@/lib/safe-action-engine';
import {
  cancelSafeAction, getSafeActionRequest, listAlertResolutions, listRecommendationResolutions,
  listReplacementCreativeBriefs, listSafeActionRequests, loadSafeActionAudit,
  recordAlertResolution, recordRecommendationResolution, saveReplacementCreativeBrief,
} from '@/lib/safe-action-store';
import {
  assertExactKeys, assertPlainObject, buildReplacementCreativeBrief, findCurrentRecommendationAction, parseMetaAction,
  parseMetaObjectType, strictIdentifier, strictInteger, strictRequestKey, strictString,
} from '@/lib/safe-actions';
import { loadCurrentRecommendations } from '@/lib/recommendations-store';
import { loadCurrentTrackingSnapshot } from '@/lib/tracking-health-store';
import type { DatePreset } from '@/lib/meta-ads';

export const maxDuration = 55;
const PRESETS = new Set<DatePreset>(['today', 'last_7d', 'last_30d']);
function parsePreset(value: unknown): DatePreset {
  if (typeof value !== 'string' || !PRESETS.has(value as DatePreset)) throw new Error('datePreset must be today, last_7d, or last_30d');
  return value as DatePreset;
}
async function credentials() {
  return {
    accountId: ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim(),
    token: ((await getSetting('meta_system_user_token')) ?? '').trim(),
  };
}
async function jsonBody(req: NextRequest): Promise<Record<string, unknown>> {
  const value = await req.json();
  assertPlainObject(value);
  return value;
}
function responseError(error: unknown) {
  const message = error instanceof Error ? error.message : 'Safe action request failed';
  const status = /not found/i.test(message) ? 404
    : /stale|different ad account|does not belong|changed|already|current status/i.test(message) ? 409
      : 400;
  return NextResponse.json({ error: message }, { status });
}
function optionalIdentifier(value: unknown, field: string): string | undefined {
  return value === undefined || value === null ? undefined : strictIdentifier(value, field);
}
function optionalHref(value: unknown): string | undefined {
  if (value === undefined || value === null) return undefined;
  const result = strictString(value, 'evidenceHref', { max: 500 })!;
  if (!result.startsWith('/ad-manager')) throw new Error('evidenceHref must be an Ad Manager path');
  return result;
}
async function currentRecommendation(accountId: string, datePreset: DatePreset, recommendationId: string) {
  const current = await loadCurrentRecommendations(accountId, datePreset);
  return findCurrentRecommendationAction(current.campaigns, recommendationId);
}
async function resumeContext(accountId: string, datePreset: DatePreset, object: MetaObjectIdentity) {
  const campaignId = object.type === 'campaign' ? object.id : object.campaignId;
  const [tracking, recommendations] = await Promise.all([
    loadCurrentTrackingSnapshot(accountId, datePreset),
    loadCurrentRecommendations(accountId, datePreset),
  ]);
  const campaign = campaignId ? recommendations.campaigns.find(item => item.campaignId === campaignId) : null;
  const blockers = [
    ...(tracking && !tracking.scalingEligible ? tracking.reasons.slice(0, 4) : tracking ? [] : ['No current Phase 3 tracking snapshot is available.']),
    ...(campaign?.blockers ?? []),
    ...(campaign && !campaign.safeToScale ? ['Current recommendation/economics evidence does not mark this campaign safe to scale.'] : []),
    ...(!campaign ? ['No current Phase 6 campaign recommendation/economics context was resolved for this object.'] : []),
  ];
  return {
    trackingStatus: tracking?.status ?? 'UNAVAILABLE' as const,
    trackingReady: Boolean(tracking?.scalingEligible),
    recommendationState: campaign?.state ?? null,
    blockers: [...new Set(blockers)],
    evaluatedAt: campaign?.evaluatedAt ?? tracking?.checkedAt ?? null,
    disclaimer: 'Human confirmation is necessary but does not mean resume is safe, profitable, or ready to scale.',
  };
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId } = await credentials();
  if (!accountId) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  try {
    const id = req.nextUrl.searchParams.get('id');
    if (id) {
      strictIdentifier(id, 'id');
      const request = await getSafeActionRequest(id);
      if (!request || request.accountId !== accountId) return NextResponse.json({ error: 'Safe action request not found' }, { status: 404 });
      return NextResponse.json({ request, audit: await loadSafeActionAudit(id) });
    }
    const limit = Math.min(100, Math.max(1, Number.parseInt(req.nextUrl.searchParams.get('limit') ?? '50', 10) || 50));
    const view = req.nextUrl.searchParams.get('view') ?? 'all';
    if (!['all', 'actions', 'briefs', 'resolutions'].includes(view)) throw new Error('view must be all, actions, briefs, or resolutions');
    const [actions, briefs, recommendationResolutions, alertResolutions] = await Promise.all([
      view === 'briefs' || view === 'resolutions' ? Promise.resolve([]) : listSafeActionRequests(accountId, limit),
      view === 'actions' || view === 'resolutions' ? Promise.resolve([]) : listReplacementCreativeBriefs(accountId, limit),
      view === 'actions' || view === 'briefs' ? Promise.resolve([]) : listRecommendationResolutions(accountId),
      view === 'actions' || view === 'briefs' ? Promise.resolve([]) : listAlertResolutions(accountId),
    ]);
    return NextResponse.json({ actions, briefs, resolutions: { recommendations: recommendationResolutions, alerts: alertResolutions } });
  } catch (error: unknown) { return responseError(error); }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId, token } = await credentials();
  if (!accountId) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  try {
    const input = await jsonBody(req);
    const action = String(input.action ?? '');
    if (action === 'PREPARE_META_ACTION') {
      assertExactKeys(input, ['action', 'requestKey', 'safeAction', 'objectType', 'objectId', 'datePreset', 'recommendationId', 'evidenceHref']);
      if (!token) throw new Error('Meta Ads token not configured');
      const requestKey = strictRequestKey(input.requestKey);
      const safeAction = parseMetaAction(input.safeAction);
      const objectType = parseMetaObjectType(input.objectType);
      const objectId = strictIdentifier(input.objectId, 'objectId');
      const datePreset = parsePreset(input.datePreset);
      const recommendationId = optionalIdentifier(input.recommendationId, 'recommendationId');
      let linkedRecommendationCampaignId: string | null = null;
      if (recommendationId) {
        const linked = await currentRecommendation(accountId, datePreset, recommendationId);
        linkedRecommendationCampaignId = linked.action.campaignId;
        if (safeAction === 'PAUSE_META_OBJECT' && linked.action.kind !== 'REVIEW_PAUSE_CANDIDATE') throw new Error('Only REVIEW_PAUSE_CANDIDATE can link to a pause review');
      }
      const prepared = await prepareMetaSafeAction({
        requestKey, action: safeAction, objectType, objectId, configuredAccountId: accountId, token,
        actorUserId: session.userId, linkedRecommendationId: recommendationId,
        linkedRecommendationCampaignId,
        evidenceHref: optionalHref(input.evidenceHref),
        loadResumeContext: object => resumeContext(accountId, datePreset, object),
      });
      return NextResponse.json({ ok: true, ...prepared, externalWrite: false, requiresExactConfirmation: safeAction });
    }
    if (action === 'RESOLVE_RECOMMENDATION') {
      assertExactKeys(input, ['action', 'requestKey', 'recommendationId', 'datePreset', 'resolutionStatus', 'note']);
      const requestKey = strictRequestKey(input.requestKey);
      const recommendationId = strictIdentifier(input.recommendationId, 'recommendationId');
      const datePreset = parsePreset(input.datePreset);
      const resolutionStatus = input.resolutionStatus;
      if (resolutionStatus !== 'RESOLVED' && resolutionStatus !== 'DISMISSED') throw new Error('resolutionStatus must be RESOLVED or DISMISSED');
      const note = strictString(input.note, 'note', { max: 1000 })!;
      const linked = await currentRecommendation(accountId, datePreset, recommendationId);
      const result = await recordRecommendationResolution({
        id: `safe_${randomUUID().replaceAll('-', '')}`, requestKey, accountId, recommendationId,
        recommendationEvaluatedAt: linked.campaign.evaluatedAt, resolutionStatus, note, actorUserId: session.userId,
      });
      return NextResponse.json({ ok: true, ...result, externalWrite: false });
    }
    if (action === 'RESOLVE_ALERT') {
      assertExactKeys(input, ['action', 'requestKey', 'alertId', 'note']);
      const result = await recordAlertResolution({
        id: `safe_${randomUUID().replaceAll('-', '')}`, requestKey: strictRequestKey(input.requestKey), accountId,
        alertId: strictInteger(input.alertId, 'alertId'), note: strictString(input.note, 'note', { max: 1000 })!, actorUserId: session.userId,
      });
      return NextResponse.json({ ok: true, ...result, externalWrite: false });
    }
    if (action === 'GENERATE_REPLACEMENT_CREATIVE_BRIEF') {
      assertExactKeys(input, ['action', 'requestKey', 'recommendationId', 'datePreset']);
      const requestKey = strictRequestKey(input.requestKey);
      const recommendationId = strictIdentifier(input.recommendationId, 'recommendationId');
      const datePreset = parsePreset(input.datePreset);
      const linked = await currentRecommendation(accountId, datePreset, recommendationId);
      if (!['REVIEW_CREATIVE', 'REVIEW_PAUSE_CANDIDATE', 'COMPLETE_CREATIVE_LABELS'].includes(linked.action.kind)) {
        throw new Error('Replacement creative briefs require a creative-related or review-pause recommendation');
      }
      const [diagnoses, matrix] = await Promise.all([
        loadCurrentFunnelDiagnoses(accountId, datePreset), loadCurrentCreativeMatrix(accountId, datePreset),
      ]);
      const diagnosis = diagnoses.campaigns.find(item => item.scope.id === linked.action.campaignId) ?? null;
      const matrixItems = matrix
        ? [...matrix.cells.flatMap(cell => cell.items), ...matrix.ungrouped].filter(item => item.campaignId === linked.action.campaignId)
        : [];
      // The brief content is deterministic for the same persisted evidence; wall-clock time is only used by persistence/audit.
      const generatedAt = [linked.campaign.evaluatedAt, diagnosis?.evaluatedAt, matrix?.evaluatedAt]
        .filter((value): value is string => Boolean(value)).sort().at(-1) ?? linked.campaign.evaluatedAt;
      const brief = buildReplacementCreativeBrief({
        campaignId: linked.action.campaignId, campaignName: linked.action.campaignName,
        recommendationId, recommendationKind: linked.action.kind, reason: linked.action.why,
        evidence: linked.action.evidence.map(item => ({ source: item.source, label: item.label, value: item.value })),
        recommendationEvaluatedAt: linked.campaign.evaluatedAt,
        diagnosis: diagnosis ? { name: diagnosis.primaryDiagnosis, reason: diagnosis.reasons[0] ?? 'No persisted diagnosis reason.', evaluatedAt: diagnosis.evaluatedAt } : null,
        creatives: matrixItems.map(item => ({
          adId: item.adId, creativeId: item.creativeId, adName: item.adName,
          labels: item.label ? { angle: item.label.angle, hook: item.label.hook, concept: item.label.concept, format: item.label.format,
            creatorType: item.label.creatorType, cta: item.label.cta, offer: item.label.offer } : null,
          state: item.state, relativeSignal: item.evidence?.explanation ?? null,
        })),
        matrixEvaluatedAt: matrix?.evaluatedAt ?? null, generatedAt,
      });
      const result = await saveReplacementCreativeBrief({
        id: `brief_${randomUUID().replaceAll('-', '')}`, actionRequestId: `safe_${randomUUID().replaceAll('-', '')}`,
        requestKey, accountId, brief, actorUserId: session.userId,
      });
      return NextResponse.json({ ok: true, ...result, externalWrite: false, boundary: 'NO AD CREATED/PUBLISHED' });
    }
    throw new Error('action must be PREPARE_META_ACTION, RESOLVE_RECOMMENDATION, RESOLVE_ALERT, or GENERATE_REPLACEMENT_CREATIVE_BRIEF');
  } catch (error: unknown) { return responseError(error); }
}

export async function PUT(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { accountId, token } = await credentials();
  if (!accountId || !token) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  try {
    const input = await jsonBody(req);
    assertExactKeys(input, ['action', 'id', 'version', 'digest', 'confirmation']);
    if (input.action !== 'EXECUTE') throw new Error('action must be EXECUTE');
    const request = await executeMetaSafeAction({
      id: strictIdentifier(input.id, 'id'), version: strictInteger(input.version, 'version'),
      digest: strictString(input.digest, 'digest', { max: 64 })!, confirmation: strictString(input.confirmation, 'confirmation', { max: 40 })!,
      configuredAccountId: accountId, token, actorUserId: session.userId,
    });
    const externalWriteAttempted = request.lifecycle === 'SUCCEEDED'
      || request.lifecycle === 'UNKNOWN_EXTERNAL_STATE'
      || request.metaResponseSummary?.mutationSent === true;
    return NextResponse.json({ ok: request.lifecycle === 'SUCCEEDED' || request.lifecycle === 'NO_CHANGE', request,
      refreshObjectData: request.lifecycle === 'SUCCEEDED', externalWrite: externalWriteAttempted,
      externalWriteAttempted, externalStateChangedOrUnknown: request.lifecycle === 'SUCCEEDED' || request.lifecycle === 'UNKNOWN_EXTERNAL_STATE' });
  } catch (error: unknown) { return responseError(error); }
}

export async function PATCH(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const input = await jsonBody(req);
    assertExactKeys(input, ['action', 'id', 'version', 'digest']);
    if (input.action !== 'CANCEL') throw new Error('action must be CANCEL');
    const request = await cancelSafeAction({ id: strictIdentifier(input.id, 'id'), version: strictInteger(input.version, 'version'),
      digest: strictString(input.digest, 'digest', { max: 64 })!, actorUserId: session.userId });
    return NextResponse.json({ ok: true, request, externalWrite: false });
  } catch (error: unknown) { return responseError(error); }
}
