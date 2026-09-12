import { stableDigest } from './safe-actions.ts';

export const OPTIMIZER_MODES = ['RECOMMENDATION_ONLY', 'SHADOW'] as const;
export type OptimizerMode = typeof OPTIMIZER_MODES[number];
export const SCALING_PROFILES = ['CONSERVATIVE', 'NORMAL', 'AGGRESSIVE'] as const;
export type ScalingProfile = typeof SCALING_PROFILES[number];

export const SCALING_PROFILE_RULES = Object.freeze({
  CONSERVATIVE: { proposedPercent: 5, allowedRangePercent: [5, 10] as const },
  NORMAL: { proposedPercent: 10, allowedRangePercent: [10, 15] as const },
  AGGRESSIVE: { proposedPercent: 15, allowedRangePercent: [15, 20] as const },
});

export interface OptimizerPolicyConfig {
  schema: 'SELLORA_OPTIMIZER_POLICY_V1';
  mode: OptimizerMode;
  killSwitchEngaged: boolean;
  autoAlertsEnabled: boolean;
  autoReplacementBriefsEnabled: boolean;
  approvedAutoPauseEnabled: boolean;
  accountSpendCap: number | null;
  productSpendCap: number | null;
  capCurrency: string | null;
  scalingProfile: ScalingProfile;
  maximumEvidenceAgeHours: number;
  minimumConfirmedLoserDistinctDays: number;
  minimumExactShopifyOrders: number;
  backgroundSchedulerEnabled: false;
  automaticBudgetMutationAllowed: false;
  automaticMetaMutationAllowed: false;
}

export interface OptimizerPolicyRecord {
  accountId: string;
  version: number;
  config: OptimizerPolicyConfig;
  digest: string;
  actorUserId: number | null;
  createdAt: string;
}

export const DEFAULT_OPTIMIZER_POLICY: Readonly<OptimizerPolicyConfig> = Object.freeze({
  schema: 'SELLORA_OPTIMIZER_POLICY_V1',
  mode: 'RECOMMENDATION_ONLY',
  killSwitchEngaged: true,
  autoAlertsEnabled: false,
  autoReplacementBriefsEnabled: false,
  approvedAutoPauseEnabled: false,
  accountSpendCap: null,
  productSpendCap: null,
  capCurrency: null,
  scalingProfile: 'CONSERVATIVE',
  maximumEvidenceAgeHours: 24,
  minimumConfirmedLoserDistinctDays: 2,
  minimumExactShopifyOrders: 10,
  backgroundSchedulerEnabled: false,
  automaticBudgetMutationAllowed: false,
  automaticMetaMutationAllowed: false,
});

export type OptimizerDecisionKind =
  | 'NO_ACTION' | 'LOCAL_ALERT' | 'LOCAL_REPLACEMENT_BRIEF'
  | 'QUEUE_PAUSE_CANDIDATE' | 'SCALE_PROPOSAL_REQUIRES_APPROVAL';

export interface OptimizerEvidence {
  key: string;
  source: 'META' | 'SHOPIFY' | 'TRACKING' | 'FUNNEL' | 'CREATIVE' | 'RECOMMENDATION' | 'POLICY' | 'HISTORY';
  value: string | number | boolean | null;
  observedAt: string | null;
}

export interface OptimizerDecision {
  id: string;
  kind: OptimizerDecisionKind;
  campaignId: string;
  campaignName: string;
  eligible: boolean;
  blockers: string[];
  rationale: string;
  evidence: OptimizerEvidence[];
  localOnly: boolean;
  externalWrite: false;
  requiresHumanApproval: boolean;
  requiresFreshPhase8Review: boolean;
  proposal: null | {
    profile: ScalingProfile;
    proposedPercent: number;
    allowedRangePercent: readonly [number, number];
    currentDailyBudget: number | null;
    proposedDailyBudget: number | null;
    boundary: 'PROPOSAL ONLY · NO BUDGET MUTATION';
  };
  artifact: null | {
    type: 'ALERT' | 'REPLACEMENT_BRIEF';
    title: string;
    lines: string[];
    todos: string[];
    boundary: 'LOCAL ONLY' | 'NO AD CREATED/PUBLISHED';
  };
}

export interface OptimizerCampaignInput {
  campaignId: string;
  campaignName: string;
  currentStatus: string;
  currentDailyBudget: number | null;
  currentSpend: number;
  recommendationState: string | null;
  recommendationActionKinds: string[];
  recommendationEvaluatedAt: string | null;
  recommendationFreshnessStale: boolean;
  recommendationBlockers: string[];
  trackingStatus: string | null;
  trackingScalingEligible: boolean;
  trackingSourceCollectedAt: string | null;
  economicsStatus: string | null;
  mappingConfirmed: boolean;
  productId: string | null;
  productKey: string | null;
  economicsCurrency: string | null;
  spendEvidenceAvailable: boolean;
  exactAttributedOrders: number;
  contributionProfit: number | null;
  funnelDiagnosis: string | null;
  funnelEvaluatedAt: string | null;
  creativeMatrixEvaluatedAt: string | null;
  explicitCreativeLabels: Array<{ adId: string; angle?: string; hook?: string; concept?: string; format?: string; creatorType?: string; cta?: string; offer?: string; state: string }>;
  confirmedLoserDistinctDays: number;
}

export interface OptimizerEvaluation {
  schema: 'SELLORA_OPTIMIZER_EVALUATION_V1';
  accountId: string;
  datePreset: 'today' | 'last_7d' | 'last_30d';
  policyVersion: number;
  policyDigest: string;
  evaluatedAt: string;
  accountSpend: number;
  accountSpendComplete: boolean;
  snapshotDigest: string;
  decisions: OptimizerDecision[];
  summary: Record<OptimizerDecisionKind, number>;
  globalBlockers: string[];
  externalWrites: false;
  schedulerStarted: false;
  budgetMutationAttempted: false;
  metaMutationAttempted: false;
}

export interface OptimizerInputSnapshot {
  schema: 'SELLORA_OPTIMIZER_INPUT_SNAPSHOT_V1';
  accountId: string;
  datePreset: 'today' | 'last_7d' | 'last_30d';
  policyVersion: number;
  policyDigest: string;
  evaluatedAt: string;
  campaigns: OptimizerCampaignInput[];
  phaseSources: {
    economics: 'PHASE_2_LOCAL_RECONCILIATION';
    tracking: 'PHASE_3_PERSISTED';
    funnel: 'PHASE_4_PERSISTED';
    creativeLabels: 'PHASE_5_EXPLICIT_ONLY';
    recommendations: 'PHASE_6_PERSISTED';
    meta: 'CURRENT_READ_ONLY';
  };
}

const PHASE_SOURCES: OptimizerInputSnapshot['phaseSources'] = Object.freeze({
  economics: 'PHASE_2_LOCAL_RECONCILIATION', tracking: 'PHASE_3_PERSISTED', funnel: 'PHASE_4_PERSISTED',
  creativeLabels: 'PHASE_5_EXPLICIT_ONLY', recommendations: 'PHASE_6_PERSISTED', meta: 'CURRENT_READ_ONLY',
});

const ISO_CURRENCY = /^[A-Z]{3}$/;
function exactKeys(value: Record<string, unknown>, allowed: readonly string[]): void {
  const unknown = Object.keys(value).filter(key => !allowed.includes(key));
  if (unknown.length) throw new Error(`Unknown optimizer policy field(s): ${unknown.sort().join(', ')}`);
}
function bool(value: unknown, field: string): boolean {
  if (typeof value !== 'boolean') throw new Error(`${field} must be boolean`);
  return value;
}
function cap(value: unknown, field: string): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0 || value > 100_000_000) throw new Error(`${field} must be null or a positive finite number`);
  return Number(value.toFixed(2));
}
function integer(value: unknown, field: string, min: number, max: number): number {
  if (!Number.isSafeInteger(value) || Number(value) < min || Number(value) > max) throw new Error(`${field} must be an integer from ${min} to ${max}`);
  return Number(value);
}

export function parseOptimizerPolicy(value: unknown): OptimizerPolicyConfig {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('policy must be an object');
  const input = value as Record<string, unknown>;
  exactKeys(input, [
    'schema', 'mode', 'killSwitchEngaged', 'autoAlertsEnabled', 'autoReplacementBriefsEnabled',
    'approvedAutoPauseEnabled', 'accountSpendCap', 'productSpendCap', 'capCurrency', 'scalingProfile',
    'maximumEvidenceAgeHours', 'minimumConfirmedLoserDistinctDays', 'minimumExactShopifyOrders',
    'backgroundSchedulerEnabled', 'automaticBudgetMutationAllowed', 'automaticMetaMutationAllowed',
  ]);
  if (input.schema !== 'SELLORA_OPTIMIZER_POLICY_V1') throw new Error('Unsupported optimizer policy schema');
  if (!OPTIMIZER_MODES.includes(input.mode as OptimizerMode)) throw new Error('mode must be RECOMMENDATION_ONLY or SHADOW');
  if (!SCALING_PROFILES.includes(input.scalingProfile as ScalingProfile)) throw new Error('scalingProfile must be CONSERVATIVE, NORMAL, or AGGRESSIVE');
  const accountSpendCap = cap(input.accountSpendCap, 'accountSpendCap');
  const productSpendCap = cap(input.productSpendCap, 'productSpendCap');
  const capCurrency = input.capCurrency === null ? null : String(input.capCurrency ?? '').trim().toUpperCase();
  if ((accountSpendCap !== null || productSpendCap !== null) && !ISO_CURRENCY.test(capCurrency ?? '')) throw new Error('capCurrency is required as a three-letter currency when a cap is configured');
  if (accountSpendCap === null && productSpendCap === null && capCurrency !== null) throw new Error('capCurrency must be null when both caps are null');
  if (input.backgroundSchedulerEnabled !== false || input.automaticBudgetMutationAllowed !== false || input.automaticMetaMutationAllowed !== false) {
    throw new Error('Schedulers, automatic budget mutation, and automatic Meta mutation are immutable false');
  }
  return {
    schema: 'SELLORA_OPTIMIZER_POLICY_V1', mode: input.mode as OptimizerMode,
    killSwitchEngaged: bool(input.killSwitchEngaged, 'killSwitchEngaged'),
    autoAlertsEnabled: bool(input.autoAlertsEnabled, 'autoAlertsEnabled'),
    autoReplacementBriefsEnabled: bool(input.autoReplacementBriefsEnabled, 'autoReplacementBriefsEnabled'),
    approvedAutoPauseEnabled: bool(input.approvedAutoPauseEnabled, 'approvedAutoPauseEnabled'),
    accountSpendCap, productSpendCap, capCurrency,
    scalingProfile: input.scalingProfile as ScalingProfile,
    maximumEvidenceAgeHours: integer(input.maximumEvidenceAgeHours, 'maximumEvidenceAgeHours', 1, 24),
    minimumConfirmedLoserDistinctDays: integer(input.minimumConfirmedLoserDistinctDays, 'minimumConfirmedLoserDistinctDays', 2, 30),
    minimumExactShopifyOrders: integer(input.minimumExactShopifyOrders, 'minimumExactShopifyOrders', 10, 10_000),
    backgroundSchedulerEnabled: false, automaticBudgetMutationAllowed: false, automaticMetaMutationAllowed: false,
  };
}

export function optimizerPolicyDigest(config: OptimizerPolicyConfig): string { return stableDigest(config); }
function ageHours(now: string, value: string | null): number | null {
  if (!value) return null;
  const milliseconds = Date.parse(now) - Date.parse(value);
  if (!Number.isFinite(milliseconds) || milliseconds < -5 * 60_000) return null;
  return Math.max(0, milliseconds / 3_600_000);
}
function unique(items: string[]): string[] { return [...new Set(items.filter(Boolean))]; }

function evidenceFor(input: OptimizerCampaignInput, policy: OptimizerPolicyRecord, productSpend: number | null, evaluatedAt: string): OptimizerEvidence[] {
  return [
    { key: 'policy_mode', source: 'POLICY', value: policy.config.mode, observedAt: policy.createdAt },
    { key: 'kill_switch', source: 'POLICY', value: policy.config.killSwitchEngaged, observedAt: policy.createdAt },
    { key: 'meta_status', source: 'META', value: input.currentStatus, observedAt: evaluatedAt },
    { key: 'meta_spend', source: 'META', value: input.spendEvidenceAvailable ? input.currentSpend : null, observedAt: evaluatedAt },
    { key: 'product_spend', source: 'META', value: productSpend, observedAt: evaluatedAt },
    { key: 'recommendation_state', source: 'RECOMMENDATION', value: input.recommendationState, observedAt: input.recommendationEvaluatedAt },
    { key: 'tracking_status', source: 'TRACKING', value: input.trackingStatus, observedAt: input.trackingSourceCollectedAt },
    { key: 'economics_status', source: 'SHOPIFY', value: input.economicsStatus, observedAt: input.trackingSourceCollectedAt },
    { key: 'exact_orders', source: 'SHOPIFY', value: input.exactAttributedOrders, observedAt: input.trackingSourceCollectedAt },
    { key: 'contribution_profit', source: 'SHOPIFY', value: input.contributionProfit, observedAt: input.trackingSourceCollectedAt },
    { key: 'confirmed_distinct_days', source: 'HISTORY', value: input.confirmedLoserDistinctDays, observedAt: input.recommendationEvaluatedAt },
    { key: 'funnel_diagnosis', source: 'FUNNEL', value: input.funnelDiagnosis, observedAt: input.funnelEvaluatedAt },
    { key: 'explicit_label_count', source: 'CREATIVE', value: input.explicitCreativeLabels.length, observedAt: input.creativeMatrixEvaluatedAt },
  ];
}

function pauseBlockers(input: OptimizerCampaignInput, policy: OptimizerPolicyRecord, accountSpend: number,
  accountSpendComplete: boolean, productSpend: number | null, productSpendComplete: boolean, evaluatedAt: string): string[] {
  const config = policy.config;
  const sourceAge = ageHours(evaluatedAt, input.trackingSourceCollectedAt);
  const recommendationAge = ageHours(evaluatedAt, input.recommendationEvaluatedAt);
  const blockers = [
    ...(config.mode !== 'SHADOW' ? ['Policy mode is RECOMMENDATION_ONLY; unattended action candidates are not queued.'] : []),
    ...(config.killSwitchEngaged ? ['Global kill switch is engaged.'] : []),
    ...(!config.approvedAutoPauseEnabled ? ['Approved auto-pause policy is not explicitly enabled.'] : []),
    ...(input.recommendationState !== 'CONFIRMED_LOSER' ? ['Current Phase 6 state is not CONFIRMED_LOSER.'] : []),
    ...(!input.recommendationActionKinds.includes('REVIEW_PAUSE_CANDIDATE') ? ['Current Phase 6 pause-candidate recommendation is missing.'] : []),
    ...(input.currentStatus !== 'ACTIVE' ? ['Current authoritative campaign status is not ACTIVE.'] : []),
    ...(input.recommendationFreshnessStale || recommendationAge === null || recommendationAge > config.maximumEvidenceAgeHours ? ['Current recommendation evidence is missing or stale.'] : []),
    ...(input.trackingStatus !== 'HEALTHY' || !input.trackingScalingEligible ? ['Tracking is not fresh, healthy, and scaling-eligible.'] : []),
    ...(sourceAge === null || sourceAge > config.maximumEvidenceAgeHours ? ['Shopify/tracking source evidence is missing or stale.'] : []),
    ...(input.economicsStatus !== 'READY' || !input.mappingConfirmed || !input.productId ? ['Exact reconciled Shopify economics or confirmed product mapping is unavailable.'] : []),
    ...(input.contributionProfit === null || input.contributionProfit >= 0 ? ['Exact Shopify contribution profit is not negative.'] : []),
    ...(input.exactAttributedOrders < config.minimumExactShopifyOrders ? [`Exact Shopify order sample is below ${config.minimumExactShopifyOrders}.`] : []),
    ...(input.confirmedLoserDistinctDays < config.minimumConfirmedLoserDistinctDays ? [`Confirmed-loser evidence spans fewer than ${config.minimumConfirmedLoserDistinctDays} distinct days.`] : []),
    ...(['TRACKING_PROBLEM', 'ECONOMICS_PROBLEM', 'NOT_ENOUGH_DATA'].includes(input.funnelDiagnosis ?? '') ? ['Current funnel diagnosis conflicts with automatic pause eligibility.'] : []),
    ...(input.recommendationBlockers.length ? ['Current Phase 6 recommendation has unresolved blockers.'] : []),
    ...(config.accountSpendCap === null || config.productSpendCap === null || !config.capCurrency ? ['Account and product spend caps are not fully configured.'] : []),
    ...(config.capCurrency && input.economicsCurrency !== config.capCurrency ? ['Spend-cap currency does not match exact Shopify economics currency.'] : []),
    ...(!accountSpendComplete ? ['Account spend evidence is incomplete or unreliable for the selected period.'] : []),
    ...(!productSpendComplete || productSpend === null ? ['Product-level spend evidence is incomplete because campaign spend or product mappings are uncertain.'] : []),
    ...(config.accountSpendCap !== null && accountSpend > config.accountSpendCap ? ['Current account spend exceeds the configured automation cap; human intervention is required.'] : []),
    ...(config.productSpendCap !== null && productSpend !== null && productSpend > config.productSpendCap ? ['Current aggregated product spend exceeds the configured automation cap; human intervention is required.'] : []),
  ];
  return unique(blockers);
}

export function buildOptimizerInputSnapshot(input: {
  accountId: string;
  datePreset: 'today' | 'last_7d' | 'last_30d';
  policy: OptimizerPolicyRecord;
  campaigns: OptimizerCampaignInput[];
  evaluatedAt: string;
}): OptimizerInputSnapshot {
  return {
    schema: 'SELLORA_OPTIMIZER_INPUT_SNAPSHOT_V1', accountId: input.accountId, datePreset: input.datePreset,
    policyVersion: input.policy.version, policyDigest: input.policy.digest, evaluatedAt: input.evaluatedAt,
    campaigns: [...input.campaigns].sort((a, b) => a.campaignId.localeCompare(b.campaignId)), phaseSources: PHASE_SOURCES,
  };
}

function briefArtifact(input: OptimizerCampaignInput): OptimizerDecision['artifact'] {
  const labels = input.explicitCreativeLabels.flatMap(item => [
    item.angle && `Ad ${item.adId} declared angle: ${item.angle}`,
    item.hook && `Ad ${item.adId} declared hook: ${item.hook}`,
    item.concept && `Ad ${item.adId} declared concept: ${item.concept}`,
    item.format && `Ad ${item.adId} declared format: ${item.format}`,
    item.creatorType && `Ad ${item.adId} declared creator type: ${item.creatorType}`,
    item.cta && `Ad ${item.adId} declared CTA: ${item.cta}`,
    item.offer && `Ad ${item.adId} declared offer: ${item.offer}`,
  ].filter((line): line is string => Boolean(line)));
  const todos = ['angle', 'hook', 'concept', 'format', 'creatorType', 'cta', 'offer']
    .filter(key => !input.explicitCreativeLabels.some(item => Boolean(item[key as keyof typeof item])))
    .map(key => `TODO: supply a manual ${key} label; never infer it from text or imagery.`);
  if (labels.length === 0) todos.push('TODO: select a source creative manually; no explicit labels are available.');
  return {
    type: 'REPLACEMENT_BRIEF', title: `Replacement brief · ${input.campaignName}`,
    lines: [`Recommendation state: ${input.recommendationState ?? 'UNAVAILABLE'}`, `Funnel diagnosis: ${input.funnelDiagnosis ?? 'UNAVAILABLE'}`, ...labels],
    todos, boundary: 'NO AD CREATED/PUBLISHED',
  };
}

export function evaluateAutoOptimizer(input: {
  accountId: string;
  datePreset: 'today' | 'last_7d' | 'last_30d';
  policy: OptimizerPolicyRecord;
  campaigns: OptimizerCampaignInput[];
  evaluatedAt?: string;
}): OptimizerEvaluation {
  const evaluatedAt = input.evaluatedAt ?? new Date().toISOString();
  const campaigns = [...input.campaigns].sort((a, b) => a.campaignId.localeCompare(b.campaignId));
  const reliableSpend = (item: OptimizerCampaignInput) => item.spendEvidenceAvailable
    && Number.isFinite(item.currentSpend) && item.currentSpend >= 0;
  const accountSpendComplete = campaigns.every(reliableSpend);
  const accountSpend = Number(campaigns.reduce((sum, item) => sum + (reliableSpend(item) ? item.currentSpend : 0), 0).toFixed(2));
  const allProductMappingsComplete = campaigns.every(item => item.mappingConfirmed && Boolean(item.productKey));
  const productSpendByKey = new Map<string, number>();
  for (const campaign of campaigns) if (campaign.productKey && reliableSpend(campaign)) {
    productSpendByKey.set(campaign.productKey,
      Number(((productSpendByKey.get(campaign.productKey) ?? 0) + campaign.currentSpend).toFixed(2)));
  }
  const snapshot = buildOptimizerInputSnapshot({ accountId: input.accountId, datePreset: input.datePreset,
    policy: input.policy, campaigns, evaluatedAt });
  const snapshotDigest = stableDigest(snapshot);
  const decisions: OptimizerDecision[] = [];
  const add = (campaign: OptimizerCampaignInput, productSpend: number | null,
    decision: Omit<OptimizerDecision, 'id' | 'campaignId' | 'campaignName' | 'evidence'>) => decisions.push({
    ...decision, id: `${campaign.campaignId}:${decision.kind}:${snapshotDigest.slice(0, 16)}`,
    campaignId: campaign.campaignId, campaignName: campaign.campaignName,
    evidence: evidenceFor(campaign, input.policy, productSpend, evaluatedAt),
  });

  for (const campaign of campaigns) {
    const productSpend = campaign.productKey ? productSpendByKey.get(campaign.productKey) ?? null : null;
    const productSpendComplete = allProductMappingsComplete && Boolean(campaign.productKey)
      && campaigns.filter(item => item.productKey === campaign.productKey).every(reliableSpend);
    const pauseGates = pauseBlockers(campaign, input.policy, accountSpend, accountSpendComplete,
      productSpend, productSpendComplete, evaluatedAt);
    if (campaign.recommendationState === 'CONFIRMED_LOSER') {
      if (pauseGates.length === 0) add(campaign, productSpend, {
        kind: 'QUEUE_PAUSE_CANDIDATE', eligible: true, blockers: [],
        rationale: 'All strict confirmed-loser shadow gates passed. Queueing is local only and is not permission to execute a Meta action.',
        localOnly: true, externalWrite: false, requiresHumanApproval: true, requiresFreshPhase8Review: true, proposal: null, artifact: null,
      });
      else add(campaign, productSpend, { kind: 'NO_ACTION', eligible: false, blockers: pauseGates,
        rationale: 'Confirmed-loser evidence did not pass every fail-closed approved-auto-pause gate.', localOnly: true, externalWrite: false,
        requiresHumanApproval: false, requiresFreshPhase8Review: false, proposal: null, artifact: null });
    }

    const automationBlocked = input.policy.config.killSwitchEngaged || input.policy.config.mode !== 'SHADOW';
    const recommendationAge = ageHours(evaluatedAt, campaign.recommendationEvaluatedAt);
    const sourceAge = ageHours(evaluatedAt, campaign.trackingSourceCollectedAt);
    const localEvidenceFresh = !campaign.recommendationFreshnessStale
      && recommendationAge !== null && recommendationAge <= input.policy.config.maximumEvidenceAgeHours
      && sourceAge !== null && sourceAge <= input.policy.config.maximumEvidenceAgeHours
      && campaign.trackingStatus === 'HEALTHY' && campaign.trackingScalingEligible
      && campaign.economicsStatus === 'READY' && campaign.mappingConfirmed;
    if (input.policy.config.autoAlertsEnabled && !automationBlocked && localEvidenceFresh
      && ['LIKELY_LOSER', 'CONFIRMED_LOSER'].includes(campaign.recommendationState ?? '')) {
      add(campaign, productSpend, { kind: 'LOCAL_ALERT', eligible: true, blockers: [], rationale: 'Local optimizer alert generated from the current recommendation state.',
        localOnly: true, externalWrite: false, requiresHumanApproval: false, requiresFreshPhase8Review: false, proposal: null,
        artifact: { type: 'ALERT', title: `${campaign.recommendationState} · ${campaign.campaignName}`,
          lines: [`Review ${campaign.campaignName}; no external action was taken.`, ...campaign.recommendationBlockers], todos: [], boundary: 'LOCAL ONLY' } });
    }
    const funnelAge = ageHours(evaluatedAt, campaign.funnelEvaluatedAt);
    const creativeAge = ageHours(evaluatedAt, campaign.creativeMatrixEvaluatedAt);
    const briefEvidenceFresh = localEvidenceFresh
      && (campaign.funnelDiagnosis === null || (funnelAge !== null && funnelAge <= input.policy.config.maximumEvidenceAgeHours))
      && (campaign.explicitCreativeLabels.length === 0 || (creativeAge !== null && creativeAge <= input.policy.config.maximumEvidenceAgeHours));
    if (input.policy.config.autoReplacementBriefsEnabled && !automationBlocked && briefEvidenceFresh
      && campaign.recommendationActionKinds.some(kind => ['REVIEW_CREATIVE', 'REVIEW_PAUSE_CANDIDATE', 'COMPLETE_CREATIVE_LABELS'].includes(kind))) {
      add(campaign, productSpend, { kind: 'LOCAL_REPLACEMENT_BRIEF', eligible: true, blockers: [], rationale: 'A local draft brief can reduce manual work without creating or publishing an ad.',
        localOnly: true, externalWrite: false, requiresHumanApproval: false, requiresFreshPhase8Review: false, proposal: null, artifact: briefArtifact(campaign) });
    }
    if (campaign.recommendationState === 'CONFIRMED_WINNER'
      || campaign.recommendationActionKinds.includes('REQUEST_SCALE_APPROVAL')) {
      const profile = SCALING_PROFILE_RULES[input.policy.config.scalingProfile];
      const currentBudget = campaign.currentDailyBudget;
      const recommendationAgeForScale = ageHours(evaluatedAt, campaign.recommendationEvaluatedAt);
      const sourceAgeForScale = ageHours(evaluatedAt, campaign.trackingSourceCollectedAt);
      const blockers = unique([
        ...(campaign.recommendationState !== 'CONFIRMED_WINNER' ? ['Current Phase 6 state is not CONFIRMED_WINNER.'] : []),
        ...(!campaign.recommendationActionKinds.includes('REQUEST_SCALE_APPROVAL') ? ['Current Phase 6 scale-approval recommendation is missing.'] : []),
        ...(campaign.currentStatus !== 'ACTIVE' ? ['Current authoritative campaign status is not ACTIVE.'] : []),
        ...(campaign.recommendationFreshnessStale || recommendationAgeForScale === null
          || recommendationAgeForScale > input.policy.config.maximumEvidenceAgeHours ? ['Current recommendation evidence is missing, stale, or future-dated.'] : []),
        ...(sourceAgeForScale === null || sourceAgeForScale > input.policy.config.maximumEvidenceAgeHours ? ['Shopify/tracking source evidence is missing, stale, or future-dated.'] : []),
        ...(campaign.trackingStatus !== 'HEALTHY' || !campaign.trackingScalingEligible ? ['Tracking is not healthy and scaling-eligible.'] : []),
        ...(campaign.economicsStatus !== 'READY' || !campaign.mappingConfirmed || !campaign.productId || !campaign.economicsCurrency
          || campaign.contributionProfit === null || campaign.contributionProfit <= 0 ? ['Exact mapped Shopify contribution economics is not positive and ready.'] : []),
        ...(['TRACKING_PROBLEM', 'ECONOMICS_PROBLEM', 'NOT_ENOUGH_DATA'].includes(campaign.funnelDiagnosis ?? '') ? ['Current funnel diagnosis conflicts with a scale proposal.'] : []),
        ...(campaign.recommendationBlockers.length ? ['Current Phase 6 recommendation has unresolved blockers.'] : []),
        ...(currentBudget === null || currentBudget <= 0 ? ['Current daily budget is unavailable; proposal amount cannot be calculated.'] : []),
      ]);
      add(campaign, productSpend, { kind: 'SCALE_PROPOSAL_REQUIRES_APPROVAL', eligible: blockers.length === 0, blockers,
        rationale: 'Scaling profiles calculate a proposal only. Every budget change requires a new human review and a separately implemented non-automatic lifecycle.',
        localOnly: true, externalWrite: false, requiresHumanApproval: true, requiresFreshPhase8Review: true,
        proposal: { profile: input.policy.config.scalingProfile, proposedPercent: profile.proposedPercent,
          allowedRangePercent: profile.allowedRangePercent, currentDailyBudget: currentBudget,
          proposedDailyBudget: currentBudget === null ? null : Number((currentBudget * (1 + profile.proposedPercent / 100)).toFixed(2)),
          boundary: 'PROPOSAL ONLY · NO BUDGET MUTATION' }, artifact: null });
    }
    if (!decisions.some(item => item.campaignId === campaign.campaignId)) add(campaign, productSpend, {
      kind: 'NO_ACTION', eligible: false,
      blockers: unique([...(input.policy.config.killSwitchEngaged ? ['Global kill switch is engaged.'] : []), 'No allowlisted optimizer decision matched current evidence.']),
      rationale: 'The optimizer remains fail-closed.', localOnly: true, externalWrite: false,
      requiresHumanApproval: false, requiresFreshPhase8Review: false, proposal: null, artifact: null,
    });
  }
  const kinds: OptimizerDecisionKind[] = ['NO_ACTION', 'LOCAL_ALERT', 'LOCAL_REPLACEMENT_BRIEF', 'QUEUE_PAUSE_CANDIDATE', 'SCALE_PROPOSAL_REQUIRES_APPROVAL'];
  const summary = Object.fromEntries(kinds.map(kind => [kind, decisions.filter(item => item.kind === kind).length])) as Record<OptimizerDecisionKind, number>;
  return {
    schema: 'SELLORA_OPTIMIZER_EVALUATION_V1', accountId: input.accountId, datePreset: input.datePreset,
    policyVersion: input.policy.version, policyDigest: input.policy.digest, evaluatedAt, accountSpend, accountSpendComplete, snapshotDigest,
    decisions, summary,
    globalBlockers: unique([
      ...(input.policy.config.killSwitchEngaged ? ['Global kill switch is engaged.'] : []),
      ...(input.policy.config.mode === 'RECOMMENDATION_ONLY' ? ['Optimizer is in recommendation-only mode.'] : []),
      ...(input.policy.config.accountSpendCap === null || input.policy.config.productSpendCap === null ? ['Spend caps are incomplete.'] : []),
      ...(!accountSpendComplete ? ['Account spend evidence is incomplete for the selected period.'] : []),
      ...(!allProductMappingsComplete ? ['Product-level spend totals are incomplete because one or more campaign mappings are unconfirmed.'] : []),
    ]),
    externalWrites: false, schedulerStarted: false, budgetMutationAttempted: false, metaMutationAttempted: false,
  };
}
