import { randomUUID } from 'node:crypto';
import {
  MetaStatusMutationError, getMetaObjectIdentity, postMetaObjectStatus, type MetaObjectIdentity,
} from './meta-ads.ts';
import {
  assertCurrentStatus, assertExecutionConfirmation, assertMetaObjectShape, buildMetaActionReview,
  reviewDigest, targetStatus, type MetaSafeActionKind, type ResumeDecisionContext,
  type SafeMetaObjectType,
} from './safe-actions.ts';
import {
  createPreparedMetaAction, finishSafeAction, getSafeActionByRequestKey, getSafeActionRequest,
  reserveSafeActionExecution, type SafeActionRequestRecord,
} from './safe-action-store.ts';

interface PrepareDependencies {
  readObject: (id: string, type: SafeMetaObjectType, token: string) => Promise<MetaObjectIdentity>;
  getByRequestKey: typeof getSafeActionByRequestKey;
  create: typeof createPreparedMetaAction;
}
interface ExecuteDependencies {
  readObject: (id: string, type: SafeMetaObjectType, token: string) => Promise<MetaObjectIdentity>;
  mutate: (id: string, status: 'ACTIVE' | 'PAUSED', token: string) => Promise<{ success: boolean }>;
  get: typeof getSafeActionRequest;
  reserve: typeof reserveSafeActionExecution;
  finish: typeof finishSafeAction;
}
const PREPARE_DEPS: PrepareDependencies = { readObject: getMetaObjectIdentity, getByRequestKey: getSafeActionByRequestKey, create: createPreparedMetaAction };
const EXECUTE_DEPS: ExecuteDependencies = { readObject: getMetaObjectIdentity, mutate: postMetaObjectStatus, get: getSafeActionRequest, reserve: reserveSafeActionExecution, finish: finishSafeAction };

function sameIdentity(current: MetaObjectIdentity, request: SafeActionRequestRecord): boolean {
  const reviewed = request.review?.object;
  return Boolean(reviewed
    && current.id === reviewed.id
    && current.type === reviewed.type
    && current.name === reviewed.name
    && current.status === reviewed.status
    && current.accountId.replace(/^act_/, '') === reviewed.accountId.replace(/^act_/, '')
    && current.campaignId === reviewed.campaignId
    && current.adSetId === reviewed.adSetId);
}
function tamperReason(current: MetaObjectIdentity, request: SafeActionRequestRecord): string | null {
  const reviewed = request.review?.object;
  if (!reviewed) return 'Reviewed action snapshot is missing';
  if (current.id !== reviewed.id) return 'Meta object ID changed or was tampered with';
  if (current.type !== reviewed.type) return 'Meta object type changed or was tampered with';
  if (current.accountId.replace(/^act_/, '') !== reviewed.accountId.replace(/^act_/, '')) return 'Meta account ownership changed or was tampered with';
  if (current.name !== reviewed.name) return 'Meta object name changed after review';
  if (current.campaignId !== reviewed.campaignId || current.adSetId !== reviewed.adSetId) return 'Meta object hierarchy changed after review';
  return null;
}

export async function prepareMetaSafeAction(input: {
  requestKey: string;
  action: MetaSafeActionKind;
  objectType: SafeMetaObjectType;
  objectId: string;
  configuredAccountId: string;
  token: string;
  actorUserId?: number | null;
  linkedRecommendationId?: string | null;
  linkedRecommendationCampaignId?: string | null;
  evidenceHref?: string | null;
  resumeContext?: ResumeDecisionContext | null;
  loadResumeContext?: (object: MetaObjectIdentity) => Promise<ResumeDecisionContext>;
  now?: string;
}, dependencies: PrepareDependencies = PREPARE_DEPS): Promise<{ created: boolean; request: SafeActionRequestRecord }> {
  // A fresh authoritative read is mandatory even for an idempotent replay.
  const object = await dependencies.readObject(input.objectId, input.objectType, input.token);
  assertMetaObjectShape(object, input.objectType, input.configuredAccountId);
  if (input.linkedRecommendationCampaignId) {
    const objectCampaignId = object.type === 'campaign' ? object.id : object.campaignId;
    if (objectCampaignId !== input.linkedRecommendationCampaignId) {
      throw new Error('Recommendation does not belong to the requested Meta object hierarchy');
    }
  }
  assertCurrentStatus(input.action, object.status);
  const existing = await dependencies.getByRequestKey(input.requestKey);
  if (existing) {
    if (existing.action !== input.action || existing.accountId.replace(/^act_/, '') !== input.configuredAccountId.replace(/^act_/, '')
      || existing.recommendationId !== (input.linkedRecommendationId ?? null)
      || existing.review?.evidenceHref !== (input.evidenceHref ?? null)
      || !sameIdentity(object, existing)) {
      throw new Error('requestKey was already used or its reviewed Meta object is stale');
    }
    return { created: false, request: existing };
  }
  const resumeContext = input.action === 'RESUME_META_OBJECT' && input.loadResumeContext
    ? await input.loadResumeContext(object)
    : input.resumeContext;
  const review = buildMetaActionReview({
    action: input.action, object, linkedRecommendationId: input.linkedRecommendationId,
    evidenceHref: input.evidenceHref, resumeContext, preparedAt: input.now,
  });
  return dependencies.create({
    id: `safe_${randomUUID().replaceAll('-', '')}`,
    requestKey: input.requestKey,
    accountId: input.configuredAccountId.replace(/^act_/, ''),
    review,
    digest: reviewDigest(review),
    actorUserId: input.actorUserId,
    now: input.now,
  });
}

export async function executeMetaSafeAction(input: {
  id: string;
  version: number;
  digest: string;
  confirmation: string;
  configuredAccountId: string;
  token: string;
  actorUserId?: number | null;
  now?: string;
}, dependencies: ExecuteDependencies = EXECUTE_DEPS): Promise<SafeActionRequestRecord> {
  const initial = await dependencies.get(input.id);
  if (!initial) throw new Error('Safe action request not found');
  if (initial.action !== 'PAUSE_META_OBJECT' && initial.action !== 'RESUME_META_OBJECT') throw new Error('Only Meta object actions can be executed');
  if (!initial.review || !initial.reviewDigest) throw new Error('Reviewed action snapshot is missing');
  if (initial.accountId.replace(/^act_/, '') !== input.configuredAccountId.replace(/^act_/, '')) throw new Error('Action request belongs to a different ad account');
  assertExecutionConfirmation({ action: initial.action, confirmation: input.confirmation, version: input.version, digest: input.digest },
    { version: initial.version, digest: initial.reviewDigest });
  const reservation = await dependencies.reserve({ id: initial.id, version: input.version, digest: input.digest, actorUserId: input.actorUserId, now: input.now });
  if (!reservation.reserved) return reservation.request;
  const request = reservation.request;
  const review = request.review!;
  let current: MetaObjectIdentity;
  try {
    current = await dependencies.readObject(review.object.id, review.object.type, input.token);
    assertMetaObjectShape(current, review.object.type, input.configuredAccountId);
  } catch (error: unknown) {
    return dependencies.finish({ id: request.id, lifecycle: 'FAILED', error: `Pre-execution Meta recheck failed before any mutation: ${error instanceof Error ? error.message : 'unknown error'}`,
      actorUserId: input.actorUserId, eventType: 'PRE_EXECUTION_RECHECK_FAILED_NO_MUTATION', now: input.now });
  }
  const changed = tamperReason(current, request);
  if (changed) return dependencies.finish({ id: request.id, lifecycle: 'FAILED', afterStatus: current.status,
    error: `${changed}; no Meta mutation was sent`, actorUserId: input.actorUserId, eventType: 'STALE_REVIEW_REJECTED_NO_MUTATION', now: input.now });
  const target = targetStatus(initial.action);
  if (current.status === target) return dependencies.finish({ id: request.id, lifecycle: 'NO_CHANGE', afterStatus: current.status,
    metaResponseSummary: { mutationSent: false, reason: 'Target status already held at execution recheck' }, actorUserId: input.actorUserId,
    eventType: 'IDEMPOTENT_TARGET_ALREADY_HELD', now: input.now });
  if (current.status !== review.transition.from) return dependencies.finish({ id: request.id, lifecycle: 'FAILED', afterStatus: current.status,
    error: `Meta status changed from reviewed ${review.transition.from} to ${current.status}; no mutation was sent`, actorUserId: input.actorUserId,
    eventType: 'STALE_STATUS_REJECTED_NO_MUTATION', now: input.now });
  try {
    const response = await dependencies.mutate(current.id, target, input.token);
    try {
      const after = await dependencies.readObject(review.object.id, review.object.type, input.token);
      assertMetaObjectShape(after, review.object.type, input.configuredAccountId);
      if (tamperReason(after, request)) return dependencies.finish({ id: request.id, lifecycle: 'UNKNOWN_EXTERNAL_STATE', afterStatus: after.status,
        error: 'Meta confirmed the mutation but the verification identity changed. Inspect the object in Meta before another action.',
        metaResponseSummary: { success: response.success, verification: 'IDENTITY_MISMATCH' }, actorUserId: input.actorUserId, now: input.now });
      if (after.status !== target) return dependencies.finish({ id: request.id, lifecycle: 'UNKNOWN_EXTERNAL_STATE', afterStatus: after.status,
        error: `Meta confirmed the mutation but verification reported ${after.status}. Inspect Meta before another action.`,
        metaResponseSummary: { success: response.success, verification: 'STATUS_MISMATCH' }, actorUserId: input.actorUserId, now: input.now });
      return dependencies.finish({ id: request.id, lifecycle: 'SUCCEEDED', afterStatus: after.status,
        metaResponseSummary: { success: true, verification: 'CONFIRMED_BY_REREAD' }, actorUserId: input.actorUserId, now: input.now });
    } catch (verificationError: unknown) {
      return dependencies.finish({ id: request.id, lifecycle: 'SUCCEEDED', afterStatus: target,
        metaResponseSummary: { success: true, verification: 'META_CONFIRMED_REREAD_UNAVAILABLE', verificationError: verificationError instanceof Error ? verificationError.message : 'unknown error' },
        actorUserId: input.actorUserId, now: input.now });
    }
  } catch (error: unknown) {
    if (error instanceof MetaStatusMutationError && error.certainty === 'DEFINITE_REJECTION') {
      return dependencies.finish({ id: request.id, lifecycle: 'FAILED', afterStatus: current.status,
        error: `Meta definitely rejected the mutation: ${error.message}`, metaResponseSummary: { httpStatus: error.httpStatus, mutationSent: true },
        actorUserId: input.actorUserId, now: input.now });
    }
    return dependencies.finish({ id: request.id, lifecycle: 'UNKNOWN_EXTERNAL_STATE', afterStatus: null,
      error: `The Meta mutation response was ambiguous. Do not retry this request; inspect the exact object in Meta. ${error instanceof Error ? error.message : ''}`.trim(),
      metaResponseSummary: { mutationSent: true, certainty: 'AMBIGUOUS' }, actorUserId: input.actorUserId, now: input.now });
  }
}
