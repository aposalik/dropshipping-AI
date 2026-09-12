import { createHash } from 'node:crypto';

export const SAFE_ACTION_POLICY = Object.freeze({
  mode: 'HUMAN_INITIATED_ONLY' as const,
  automaticActionsAllowed: false as const,
  budgetMutationAllowed: false as const,
  bulkActionsAllowed: false as const,
  automaticRollbackAllowed: false as const,
});

export const SAFE_ACTIONS = [
  'PAUSE_META_OBJECT',
  'RESUME_META_OBJECT',
  'RESOLVE_RECOMMENDATION',
  'RESOLVE_ALERT',
  'GENERATE_REPLACEMENT_CREATIVE_BRIEF',
] as const;
export type SafeActionKind = typeof SAFE_ACTIONS[number];
export type MetaSafeActionKind = Extract<SafeActionKind, 'PAUSE_META_OBJECT' | 'RESUME_META_OBJECT'>;
export const META_OBJECT_TYPES = ['campaign', 'adset', 'ad'] as const;
export type SafeMetaObjectType = typeof META_OBJECT_TYPES[number];
export type SafeActionLifecycle =
  | 'PENDING_CONFIRMATION' | 'EXECUTING' | 'SUCCEEDED' | 'FAILED'
  | 'UNKNOWN_EXTERNAL_STATE' | 'NO_CHANGE' | 'CANCELLED';

export interface MetaObjectSnapshot {
  id: string;
  type: SafeMetaObjectType;
  name: string;
  status: string;
  accountId: string;
  campaignId: string | null;
  adSetId: string | null;
}

export interface ResumeDecisionContext {
  trackingStatus: 'HEALTHY' | 'WARNING' | 'CRITICAL' | 'NOT_ENOUGH_DATA' | 'UNAVAILABLE';
  trackingReady: boolean;
  recommendationState: string | null;
  blockers: string[];
  evaluatedAt: string | null;
  disclaimer: string;
}

export interface SafeActionReviewSnapshot {
  schema: 'SELLORA_SAFE_ACTION_REVIEW_V1';
  policy: typeof SAFE_ACTION_POLICY;
  action: MetaSafeActionKind;
  object: MetaObjectSnapshot;
  transition: { from: string; to: 'ACTIVE' | 'PAUSED' };
  linkedRecommendationId: string | null;
  linkedAlertId: number | null;
  evidenceHref: string | null;
  risks: string[];
  spendEffect: 'SPEND_MAY_STOP' | 'SPEND_MAY_START';
  confirmationText: MetaSafeActionKind;
  resumeContext: ResumeDecisionContext | null;
  preparedAt: string;
}

export interface ReplacementCreativeBrief {
  schema: 'SELLORA_REPLACEMENT_CREATIVE_BRIEF_V1';
  status: 'DRAFT';
  campaignId: string;
  campaignName: string;
  recommendationId: string;
  recommendationKind: string;
  objective: string;
  evidence: string[];
  keep: string[];
  change: string[];
  todos: string[];
  existingCreativeContext: Array<{ adId: string; creativeId: string | null; adName: string; labels: string[]; relativeSignal: string }>;
  sourceReferences: Array<{ source: 'RECOMMENDATION' | 'FUNNEL_DIAGNOSIS' | 'CREATIVE_MATRIX'; reference: string; timestamp: string }>;
  generatedAt: string;
  publicationBoundary: 'NO AD CREATED/PUBLISHED';
}

const IDENTIFIER = /^[A-Za-z0-9][A-Za-z0-9_.:-]{0,199}$/;
const REQUEST_KEY = /^[A-Za-z0-9][A-Za-z0-9_.:-]{7,199}$/;

export function assertPlainObject(value: unknown, label = 'Request body'): asserts value is Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error(`${label} must be an object`);
}
export function assertExactKeys(value: Record<string, unknown>, allowed: readonly string[]): void {
  const unknown = Object.keys(value).filter(key => !allowed.includes(key)).sort();
  if (unknown.length) throw new Error(`Unknown request field(s): ${unknown.join(', ')}`);
}
export function strictString(value: unknown, field: string, options: { max?: number; optional?: boolean; pattern?: RegExp } = {}): string | undefined {
  if (value === undefined && options.optional) return undefined;
  if (typeof value !== 'string' || !value.trim()) throw new Error(`${field} must be a non-empty string`);
  const normalized = value.trim();
  if (normalized.length > (options.max ?? 500)) throw new Error(`${field} is too long`);
  if (options.pattern && !options.pattern.test(normalized)) throw new Error(`${field} is invalid`);
  return normalized;
}
export function strictIdentifier(value: unknown, field: string): string {
  return strictString(value, field, { max: 200, pattern: IDENTIFIER })!;
}
export function strictRequestKey(value: unknown): string {
  return strictString(value, 'requestKey', { max: 200, pattern: REQUEST_KEY })!;
}
export function strictInteger(value: unknown, field: string): number {
  if (!Number.isSafeInteger(value) || Number(value) < 1) throw new Error(`${field} must be a positive integer`);
  return Number(value);
}
export function parseMetaAction(value: unknown): MetaSafeActionKind {
  if (value !== 'PAUSE_META_OBJECT' && value !== 'RESUME_META_OBJECT') {
    throw new Error('safeAction must be PAUSE_META_OBJECT or RESUME_META_OBJECT');
  }
  return value;
}
export function parseMetaObjectType(value: unknown): SafeMetaObjectType {
  if (!META_OBJECT_TYPES.includes(value as SafeMetaObjectType)) throw new Error('objectType must be campaign, adset, or ad');
  return value as SafeMetaObjectType;
}
export function targetStatus(action: MetaSafeActionKind): 'ACTIVE' | 'PAUSED' {
  return action === 'PAUSE_META_OBJECT' ? 'PAUSED' : 'ACTIVE';
}
export function assertCurrentStatus(action: MetaSafeActionKind, status: string): void {
  const target = targetStatus(action);
  if (status === target) return;
  const expected = action === 'PAUSE_META_OBJECT' ? 'ACTIVE' : 'PAUSED';
  if (status !== expected) throw new Error(`${action} requires current status ${expected}; Meta reported ${status}`);
}
export function assertMetaObjectShape(object: MetaObjectSnapshot, expectedType: SafeMetaObjectType, configuredAccountId: string): void {
  if (object.type !== expectedType) throw new Error('Meta object type does not match the requested object type');
  if (object.accountId.replace(/^act_/, '') !== configuredAccountId.replace(/^act_/, '')) {
    throw new Error('Meta object does not belong to the configured ad account');
  }
  if (expectedType === 'campaign' && (object.campaignId || object.adSetId)) throw new Error('Meta object hierarchy does not identify a campaign');
  if (expectedType === 'adset' && (!object.campaignId || object.adSetId)) throw new Error('Meta object hierarchy does not identify an ad set');
  if (expectedType === 'ad' && (!object.campaignId || !object.adSetId)) throw new Error('Meta object hierarchy does not identify an ad');
}

function canonical(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value);
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`;
  const record = value as Record<string, unknown>;
  return `{${Object.keys(record).sort().map(key => `${JSON.stringify(key)}:${canonical(record[key])}`).join(',')}}`;
}
export function reviewDigest(review: SafeActionReviewSnapshot): string {
  return createHash('sha256').update(canonical(review)).digest('hex');
}
export function stableDigest(value: unknown): string {
  return createHash('sha256').update(canonical(value)).digest('hex');
}
export function buildMetaActionReview(input: {
  action: MetaSafeActionKind;
  object: MetaObjectSnapshot;
  linkedRecommendationId?: string | null;
  evidenceHref?: string | null;
  resumeContext?: ResumeDecisionContext | null;
  preparedAt?: string;
}): SafeActionReviewSnapshot {
  assertCurrentStatus(input.action, input.object.status);
  const resume = input.action === 'RESUME_META_OBJECT';
  return {
    schema: 'SELLORA_SAFE_ACTION_REVIEW_V1',
    policy: SAFE_ACTION_POLICY,
    action: input.action,
    object: { ...input.object },
    transition: { from: input.object.status, to: targetStatus(input.action) },
    linkedRecommendationId: input.linkedRecommendationId ?? null,
    linkedAlertId: null,
    evidenceHref: input.evidenceHref ?? null,
    risks: resume
      ? [
          'Resume can restart delivery and spend immediately or after Meta processing.',
          'Human confirmation does not prove this object is safe, profitable, or ready to scale.',
          'Tracking, economics, recommendation, delivery, and account conditions may have changed.',
        ]
      : [
          'Pause may stop delivery and learning and can affect dependent Meta objects.',
          'Pause is reversible through a separately reviewed resume action; no automatic rollback occurs.',
        ],
    spendEffect: resume ? 'SPEND_MAY_START' : 'SPEND_MAY_STOP',
    confirmationText: input.action,
    resumeContext: resume ? input.resumeContext ?? {
      trackingStatus: 'UNAVAILABLE', trackingReady: false, recommendationState: null,
      blockers: ['Current tracking/recommendation context is unavailable.'], evaluatedAt: null,
      disclaimer: 'Human confirmation is necessary but does not mean resume is safe or profitable.',
    } : null,
    preparedAt: input.preparedAt ?? new Date().toISOString(),
  };
}

export function findCurrentRecommendationAction<T extends {
  campaignId: string;
  evaluatedAt: string;
  recommendedActions: Array<{ id: string; campaignId: string; kind: string }>;
}>(campaigns: T[], recommendationId: string): { campaign: T; action: T['recommendedActions'][number] } {
  for (const campaign of campaigns) {
    const action = campaign.recommendedActions.find(item => item.id === recommendationId);
    if (!action) continue;
    if (action.id !== `${action.campaignId}:${action.kind}` || action.campaignId !== campaign.campaignId) {
      throw new Error('Persisted recommendation action identity is invalid');
    }
    return { campaign, action };
  }
  throw new Error('Current persisted recommendation action not found');
}

export function assertExecutionConfirmation(input: {
  action: MetaSafeActionKind; confirmation: unknown; version: unknown; digest: unknown;
}, expected: { version: number; digest: string }): void {
  if (input.confirmation !== input.action) throw new Error(`Type exactly ${input.action} to confirm`);
  if (!Number.isSafeInteger(input.version) || Number(input.version) !== expected.version) throw new Error('Action request version is stale');
  if (typeof input.digest !== 'string' || input.digest !== expected.digest) throw new Error('Action request digest is stale or invalid');
}

export function buildReplacementCreativeBrief(input: {
  campaignId: string;
  campaignName: string;
  recommendationId: string;
  recommendationKind: string;
  reason: string;
  evidence: Array<{ source: string; label: string; value: unknown }>;
  recommendationEvaluatedAt: string;
  diagnosis?: { name: string; reason: string; evaluatedAt: string } | null;
  creatives: Array<{
    adId: string; creativeId: string | null; adName: string;
    labels: Partial<Record<'angle' | 'hook' | 'concept' | 'format' | 'creatorType' | 'cta' | 'offer', string>> | null;
    state: string; relativeSignal: string | null;
  }>;
  matrixEvaluatedAt?: string | null;
  generatedAt?: string;
}): ReplacementCreativeBrief {
  const labelKeys = ['angle', 'hook', 'concept', 'format', 'creatorType', 'cta', 'offer'] as const;
  const creatives = [...input.creatives].sort((a, b) => a.adId.localeCompare(b.adId));
  const context = creatives.map(item => ({
    adId: item.adId, creativeId: item.creativeId, adName: item.adName,
    labels: item.labels ? labelKeys.filter(key => item.labels?.[key]).map(key => `${key}: ${item.labels?.[key]}`) : [],
    relativeSignal: item.relativeSignal ?? item.state,
  }));
  const leading = creatives.filter(item => item.state === 'LEADING_SIGNAL' && item.labels);
  const lagging = creatives.filter(item => item.state === 'LAGGING_SIGNAL' && item.labels);
  const keep = leading.flatMap(item => labelKeys.filter(key => item.labels?.[key]).map(key => `Keep declared ${key} "${item.labels?.[key]}" from ad ${item.adId}; it has a saved relative leading signal.`));
  const change = lagging.flatMap(item => labelKeys.filter(key => item.labels?.[key]).map(key => `Review declared ${key} "${item.labels?.[key]}" from ad ${item.adId}; it has a saved relative lagging signal.`));
  const todos: string[] = [];
  if (creatives.length === 0) todos.push('TODO: Select the source ad/creative context manually; none is saved in the current creative matrix.');
  for (const key of labelKeys) {
    if (!creatives.some(item => item.labels?.[key])) todos.push(`TODO: Supply a manual ${key} label; it must not be inferred from ad text or imagery.`);
  }
  if (keep.length === 0) todos.push('TODO: Choose what to keep manually; no explicitly labeled leading signal is available.');
  if (change.length === 0) todos.push('TODO: Choose what to change manually; no explicitly labeled lagging signal is available.');
  const evidence = [
    `Recommendation: ${input.reason}`,
    ...input.evidence.map(item => `${item.source} · ${item.label}: ${String(item.value)}`),
    ...(input.diagnosis ? [`Funnel bottleneck: ${input.diagnosis.name} — ${input.diagnosis.reason}`] : ['Funnel bottleneck: TODO — no current persisted campaign diagnosis.']),
    ...creatives.filter(item => item.relativeSignal).map(item => `Creative ${item.adId}: ${item.relativeSignal}`),
  ];
  const references: ReplacementCreativeBrief['sourceReferences'] = [
    { source: 'RECOMMENDATION', reference: input.recommendationId, timestamp: input.recommendationEvaluatedAt },
  ];
  if (input.diagnosis) references.push({ source: 'FUNNEL_DIAGNOSIS', reference: input.diagnosis.name, timestamp: input.diagnosis.evaluatedAt });
  if (input.matrixEvaluatedAt) references.push({ source: 'CREATIVE_MATRIX', reference: input.campaignId, timestamp: input.matrixEvaluatedAt });
  return {
    schema: 'SELLORA_REPLACEMENT_CREATIVE_BRIEF_V1', status: 'DRAFT', campaignId: input.campaignId,
    campaignName: input.campaignName, recommendationId: input.recommendationId,
    recommendationKind: input.recommendationKind,
    objective: `Create a human-reviewed replacement creative concept for ${input.campaignName} that addresses ${input.recommendationKind} using only the explicit evidence below.`,
    evidence, keep, change, todos, existingCreativeContext: context, sourceReferences: references,
    generatedAt: input.generatedAt ?? new Date().toISOString(), publicationBoundary: 'NO AD CREATED/PUBLISHED',
  };
}
