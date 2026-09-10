import type { CreativeMatrixItem, CreativeMatrixResult } from './creative-matrix';
import type { CampaignEconomicsResult } from './economics';
import type { FunnelDiagnosisResult } from './funnel-diagnosis';
import type { DatePreset, EnrichedCampaign } from './meta-ads';
import type { TrackingHealthSnapshot } from './tracking-health';

export type CampaignConfidenceState =
  | 'NOT_ENOUGH_DATA' | 'WATCH' | 'LIKELY_LOSER' | 'CONFIRMED_LOSER'
  | 'POTENTIAL_WINNER' | 'CONFIRMED_WINNER';
export type RecommendationPriority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
export type RecommendationActionKind =
  | 'FIX_TRACKING' | 'COMPLETE_ECONOMICS' | 'COMPLETE_CREATIVE_LABELS' | 'COLLECT_DATA'
  | 'REVIEW_CREATIVE' | 'FIX_SITE_HANDOFF' | 'IMPROVE_OFFER' | 'FIX_CHECKOUT'
  | 'REVIEW_PAUSE_CANDIDATE' | 'MONITOR_POTENTIAL_WINNER' | 'REQUEST_SCALE_APPROVAL';

export const RECOMMENDATION_THRESHOLDS = {
  purchases: { potentialWinner: 5, confirmedWinner: 10, likelyLoser: 5, confirmedLoser: 10 },
  spendWithoutPurchase: { likelyAtTargetCpaMultiple: 1.5, confirmedAtTargetCpaMultiple: 2.5 },
  confirmation: { minimumPriorDistinctDays: 1 },
  staleAfterHours: 36,
} as const;

export const RECOMMENDATION_PRECEDENCE = [
  'no_delivery', 'stale_or_unusable_tracking', 'tracking_problem', 'economics_prerequisite',
  'relative_spend_without_purchase', 'trusted_negative_economics', 'trusted_positive_economics',
  'funnel_and_creative_context', 'grey_zone',
] as const;

export interface RecommendationEvidence {
  key: string;
  label: string;
  value: string | number | boolean | null;
  source: 'META' | 'SHOPIFY' | 'TRACKING' | 'FUNNEL' | 'CREATIVE' | 'HISTORY';
  supports: 'BLOCKER' | 'NEGATIVE' | 'POSITIVE' | 'CONTEXT';
}

export interface RecommendationAction {
  id: string;
  campaignId: string;
  campaignName: string;
  kind: RecommendationActionKind;
  priority: RecommendationPriority;
  primary: boolean;
  why: string;
  evidence: RecommendationEvidence[];
  expectedHumanDecision: string;
  requiresApproval: boolean;
}

export interface RecommendationPolicy {
  readonly mode: 'RECOMMENDATION_ONLY';
  readonly actionTaken: false;
  readonly campaignMutationAllowed: false;
  readonly spendingActionAllowed: false;
  readonly automaticPauseAllowed: false;
  readonly automaticScaleAllowed: false;
}

export interface CampaignRecommendation {
  campaignId: string;
  campaignName: string;
  state: CampaignConfidenceState;
  confidence: { level: 'NONE' | 'LOW' | 'MEDIUM' | 'HIGH'; evidenceScore: number };
  sampleSufficiency: { sufficient: boolean; purchases: number; required: number; basis: string };
  evidence: RecommendationEvidence[];
  reasons: string[];
  blockers: string[];
  recommendedActions: RecommendationAction[];
  priority: RecommendationPriority;
  evaluatedAt: string;
  period: { preset: DatePreset; start: string; end: string };
  freshness: { hours: number; stale: boolean; sourceCollectedAt: string };
  safeToScale: boolean;
  automationPolicy: RecommendationPolicy;
}

export interface RecommendationEvaluation {
  accountId: string;
  account: {
    state: CampaignConfidenceState;
    campaignCounts: Record<CampaignConfidenceState, number>;
    campaignTotal: number;
    evaluatedAt: string;
    period: { preset: DatePreset; start: string; end: string };
    automationPolicy: RecommendationPolicy;
  };
  campaigns: CampaignRecommendation[];
  dailyActions: RecommendationAction[];
  evaluatedAt: string;
  datePreset: DatePreset;
  automationPolicy: RecommendationPolicy;
}

export interface PriorCampaignEvidence {
  snapshotDate: string;
  state: CampaignConfidenceState;
  contributionProfit: number | null;
  purchases: number;
}

export interface CampaignCreativeContext {
  total: number;
  unlabeled: number;
  leading: number;
  lagging: number;
  reasons: string[];
}

const POLICY: RecommendationPolicy = Object.freeze({
  mode: 'RECOMMENDATION_ONLY', actionTaken: false, campaignMutationAllowed: false,
  spendingActionAllowed: false, automaticPauseAllowed: false, automaticScaleAllowed: false,
});

const priorityRank: Record<RecommendationPriority, number> = { CRITICAL: 0, HIGH: 1, MEDIUM: 2, LOW: 3 };
const stateRank: Record<CampaignConfidenceState, number> = {
  CONFIRMED_LOSER: 0, LIKELY_LOSER: 1, NOT_ENOUGH_DATA: 2, WATCH: 3,
  POTENTIAL_WINNER: 4, CONFIRMED_WINNER: 5,
};

function action(input: Omit<RecommendationAction, 'id'>): RecommendationAction {
  return { ...input, id: `${input.campaignId}:${input.kind}` };
}
function freshHours(evaluatedAt: string, collectedAt: string): number {
  const hours = (Date.parse(evaluatedAt) - Date.parse(collectedAt)) / 3_600_000;
  return Number((Number.isFinite(hours) ? Math.max(0, hours) : 0).toFixed(2));
}
function uniquePriorDays(prior: PriorCampaignEvidence[], evaluatedAt: string) {
  const today = evaluatedAt.slice(0, 10);
  const byDay = new Map<string, PriorCampaignEvidence>();
  for (const item of prior) if (item.snapshotDate !== today && !byDay.has(item.snapshotDate)) byDay.set(item.snapshotDate, item);
  return [...byDay.values()];
}
function evidenceScore(parts: boolean[]): number {
  return Math.round(parts.filter(Boolean).length / parts.length * 100);
}
function confidence(score: number, decisive: boolean): CampaignRecommendation['confidence']['level'] {
  if (!decisive || score < 40) return score === 0 ? 'NONE' : 'LOW';
  return score >= 85 ? 'HIGH' : score >= 60 ? 'MEDIUM' : 'LOW';
}
function primaryForDiagnosis(diagnosis: FunnelDiagnosisResult | null): RecommendationActionKind | null {
  switch (diagnosis?.primaryDiagnosis) {
    case 'CREATIVE_PROBLEM': return 'REVIEW_CREATIVE';
    case 'TRAFFIC_OR_SITE_HANDOFF_PROBLEM': return 'FIX_SITE_HANDOFF';
    case 'PRODUCT_PAGE_OR_OFFER_PROBLEM': return 'IMPROVE_OFFER';
    case 'CHECKOUT_PROBLEM': return 'FIX_CHECKOUT';
    default: return null;
  }
}

export function creativeContextForCampaign(matrix: CreativeMatrixResult | null, campaignId: string): CampaignCreativeContext {
  const items: CreativeMatrixItem[] = matrix
    ? [...matrix.cells.flatMap(cell => cell.items), ...matrix.ungrouped].filter(item => item.campaignId === campaignId)
    : [];
  return {
    total: items.length,
    unlabeled: items.filter(item => !item.label).length,
    leading: items.filter(item => item.state === 'LEADING_SIGNAL').length,
    lagging: items.filter(item => item.state === 'LAGGING_SIGNAL').length,
    reasons: items.flatMap(item => item.reasons).slice(0, 5),
  };
}

export function evaluateCampaignRecommendation(input: {
  campaign: EnrichedCampaign;
  datePreset: DatePreset;
  tracking: TrackingHealthSnapshot | null;
  economics: CampaignEconomicsResult | null;
  diagnosis: FunnelDiagnosisResult | null;
  creative: CampaignCreativeContext;
  prior?: PriorCampaignEvidence[];
  evaluatedAt?: string;
}): CampaignRecommendation {
  const evaluatedAt = input.evaluatedAt ?? new Date().toISOString();
  const campaign = input.campaign;
  const economics = input.economics;
  const tracking = input.tracking;
  const diagnosis = input.diagnosis;
  const purchases = economics?.shopify.attributed_orders ?? 0;
  const spend = Number(campaign.spend) || 0;
  const impressions = campaign.impressions || 0;
  const sourceCandidates = [diagnosis?.period.sourceCollectedAt, tracking?.sourceCollectedAt].filter((value): value is string => Boolean(value));
  const sourceCollectedAt = sourceCandidates.sort()[0] ?? evaluatedAt;
  const hours = Math.max(freshHours(evaluatedAt, sourceCollectedAt), tracking?.freshnessHours ?? 0);
  const stale = hours > RECOMMENDATION_THRESHOLDS.staleAfterHours || Boolean(diagnosis?.freshness.stale);
  const period = {
    preset: input.datePreset,
    start: diagnosis?.period.start ?? tracking?.periodStart ?? campaign.date_start ?? evaluatedAt.slice(0, 10),
    end: diagnosis?.period.end ?? tracking?.periodEnd ?? campaign.date_stop ?? evaluatedAt.slice(0, 10),
  };
  const evidence: RecommendationEvidence[] = [
    { key: 'delivery', label: 'Meta delivery', value: `${impressions} impressions / ${spend.toFixed(2)} spend`, source: 'META', supports: 'CONTEXT' },
    { key: 'tracking', label: 'Tracking health', value: tracking?.status ?? 'NOT_ENOUGH_DATA', source: 'TRACKING', supports: tracking?.status === 'HEALTHY' ? 'POSITIVE' : 'BLOCKER' },
    { key: 'economics', label: 'Shopify economics', value: economics?.status ?? 'NOT_LINKED', source: 'SHOPIFY', supports: economics?.status === 'READY' ? 'CONTEXT' : 'BLOCKER' },
    { key: 'profit', label: 'Shopify contribution profit', value: economics?.actual.contribution_profit ?? null, source: 'SHOPIFY', supports: (economics?.actual.contribution_profit ?? 0) > 0 ? 'POSITIVE' : 'NEGATIVE' },
    { key: 'purchases', label: 'Exactly attributed Shopify orders', value: purchases, source: 'SHOPIFY', supports: 'CONTEXT' },
    { key: 'funnel', label: 'Funnel diagnosis', value: diagnosis?.primaryDiagnosis ?? 'NOT_ENOUGH_DATA', source: 'FUNNEL', supports: diagnosis?.severity === 'CRITICAL' ? 'NEGATIVE' : 'CONTEXT' },
  ];
  const blockers: string[] = [];
  const reasons: string[] = [];
  const actions: RecommendationAction[] = [];
  const prior = uniquePriorDays(input.prior ?? [], evaluatedAt);
  const targetCpa = economics?.projected?.target_cpa ?? economics?.projected?.break_even_cpa ?? null;
  const trusted = economics?.status === 'READY';
  const healthyTracking = tracking?.status === 'HEALTHY' && tracking.scalingEligible;
  const criticalFunnelContradiction = diagnosis?.severity === 'CRITICAL'
    || diagnosis?.primaryDiagnosis === 'TRACKING_PROBLEM'
    || diagnosis?.primaryDiagnosis === 'ECONOMICS_PROBLEM';
  const positiveProfit = trusted && (economics.actual.contribution_profit ?? 0) > 0
    && (economics.actual.margin_percent ?? 0) > 0;
  const negativeProfit = trusted && economics.actual.contribution_profit !== null
    && economics.actual.contribution_profit < 0;
  const hasPriorPositive = prior.some(item => ['POTENTIAL_WINNER', 'CONFIRMED_WINNER'].includes(item.state)
    && (item.contributionProfit ?? 0) > 0 && item.purchases >= RECOMMENDATION_THRESHOLDS.purchases.potentialWinner);
  const hasPriorNegative = prior.some(item => ['LIKELY_LOSER', 'CONFIRMED_LOSER'].includes(item.state)
    && (item.contributionProfit ?? 0) < 0);
  const spendMultiple = targetCpa !== null && targetCpa > 0 ? spend / targetCpa : null;
  let state: CampaignConfidenceState;
  let priority: RecommendationPriority;
  let required: number = RECOMMENDATION_THRESHOLDS.purchases.potentialWinner;
  let basis = 'Exactly attributed Shopify purchases';

  const addPrimary = (kind: RecommendationActionKind, actionPriority: RecommendationPriority, why: string, decision: string, requiresApproval: boolean) => {
    actions.push(action({ campaignId: campaign.id, campaignName: campaign.name, kind, priority: actionPriority, primary: true, why, evidence, expectedHumanDecision: decision, requiresApproval }));
  };

  if (impressions === 0 && spend === 0) {
    state = 'NOT_ENOUGH_DATA'; priority = 'LOW'; required = 1; basis = 'Meta delivery';
    reasons.push('No campaign delivery exists in the selected period; performance is not inferred.');
    addPrimary('COLLECT_DATA', priority, reasons[0], 'Confirm whether delivery is intentionally paused or wait for real delivery.', false);
  } else if (stale || !tracking) {
    state = 'NOT_ENOUGH_DATA'; priority = 'CRITICAL';
    blockers.push(stale ? 'Tracking/performance evidence is stale.' : 'No tracking-health snapshot is available.');
    reasons.push('Stale or unavailable tracking evidence cannot support a performance verdict.');
    addPrimary('FIX_TRACKING', priority, reasons[0], 'Refresh and validate tracking evidence before judging performance.', false);
  } else if (tracking.status === 'NOT_ENOUGH_DATA') {
    state = 'NOT_ENOUGH_DATA'; priority = 'HIGH';
    blockers.push('Tracking evidence is incomplete.', ...tracking.reasons.slice(0, 3));
    reasons.push('Incomplete tracking evidence cannot support a winner or loser verdict.');
    addPrimary('FIX_TRACKING', priority, reasons[0], 'Complete the missing tracking evidence before judging performance.', false);
  } else if (tracking.status === 'CRITICAL' || tracking.status === 'WARNING') {
    state = 'WATCH'; priority = 'CRITICAL';
    blockers.push(`Tracking health is ${tracking.status}.`, ...tracking.reasons.slice(0, 3));
    reasons.push('Tracking problems take precedence over performance and block winner/loser classification.');
    addPrimary('FIX_TRACKING', priority, reasons[0], 'Approve a tracking investigation; do not change campaign spend from this evidence.', false);
  } else if (!trusted) {
    state = 'NOT_ENOUGH_DATA'; priority = 'HIGH';
    const status = economics?.status ?? 'NOT_LINKED';
    blockers.push(status === 'NOT_LINKED' ? 'Campaign/product mapping is missing or unconfirmed.'
      : status === 'COST_DATA_INCOMPLETE' ? 'Product cost inputs are incomplete.' : 'Exact Shopify attribution is incomplete.');
    reasons.push('Shopify exact economics is required before assigning a winner or loser state.');
    addPrimary('COMPLETE_ECONOMICS', priority, reasons[0], 'Complete and verify mapping, costs, and exact attribution.', false);
  } else if (purchases === 0 && negativeProfit && spendMultiple !== null && spendMultiple >= RECOMMENDATION_THRESHOLDS.spendWithoutPurchase.confirmedAtTargetCpaMultiple && hasPriorNegative) {
    state = 'CONFIRMED_LOSER'; priority = 'CRITICAL'; required = 0; basis = 'Spend relative to target CPA plus prior-day negative evidence';
    reasons.push(`Spend is ${spendMultiple.toFixed(2)}× the explicit target/break-even CPA with no exactly attributed Shopify purchase, repeated on a prior day.`);
    addPrimary('REVIEW_PAUSE_CANDIDATE', priority, reasons[0], 'A human must decide whether to pause after reviewing attribution and campaign context.', true);
  } else if (purchases === 0 && spendMultiple !== null && spendMultiple >= RECOMMENDATION_THRESHOLDS.spendWithoutPurchase.likelyAtTargetCpaMultiple) {
    state = 'LIKELY_LOSER'; priority = 'HIGH'; required = 0; basis = 'Spend relative to target CPA';
    reasons.push(`Spend is ${spendMultiple.toFixed(2)}× the explicit target/break-even CPA with no exactly attributed Shopify purchase.`);
    addPrimary('REVIEW_PAUSE_CANDIDATE', priority, reasons[0], 'A human must review this pause candidate; no pause is executed.', true);
  } else if (negativeProfit && purchases >= RECOMMENDATION_THRESHOLDS.purchases.confirmedLoser && (hasPriorNegative || purchases >= RECOMMENDATION_THRESHOLDS.purchases.confirmedLoser * 2)) {
    state = 'CONFIRMED_LOSER'; priority = 'CRITICAL'; required = RECOMMENDATION_THRESHOLDS.purchases.confirmedLoser;
    reasons.push('Trusted Shopify economics remains negative with a strong purchase sample and repeated/strong evidence.');
    addPrimary('REVIEW_PAUSE_CANDIDATE', priority, reasons[0], 'A human must decide whether to pause or restructure the campaign.', true);
  } else if (negativeProfit && purchases >= RECOMMENDATION_THRESHOLDS.purchases.likelyLoser) {
    state = 'LIKELY_LOSER'; priority = 'HIGH'; required = RECOMMENDATION_THRESHOLDS.purchases.likelyLoser;
    reasons.push('Trusted Shopify contribution profit is negative at the conservative minimum purchase sample.');
    addPrimary('REVIEW_PAUSE_CANDIDATE', priority, reasons[0], 'Review the loss evidence and decide whether to pause; no action is executed.', true);
  } else if (positiveProfit && healthyTracking && economics.safe_to_scale && !criticalFunnelContradiction
    && purchases >= RECOMMENDATION_THRESHOLDS.purchases.confirmedWinner && hasPriorPositive) {
    state = 'CONFIRMED_WINNER'; priority = 'HIGH'; required = RECOMMENDATION_THRESHOLDS.purchases.confirmedWinner;
    reasons.push('Positive exact Shopify contribution economics, healthy tracking, strong samples, and prior-day stability all pass.');
    addPrimary('REQUEST_SCALE_APPROVAL', priority, reasons[0], 'A human may approve or reject a controlled scaling plan; nothing is changed automatically.', true);
  } else if (positiveProfit && healthyTracking && economics.safe_to_scale && !criticalFunnelContradiction
    && purchases >= RECOMMENDATION_THRESHOLDS.purchases.potentialWinner) {
    state = 'POTENTIAL_WINNER'; priority = 'MEDIUM'; required = RECOMMENDATION_THRESHOLDS.purchases.potentialWinner;
    reasons.push('Positive exact Shopify contribution economics and healthy tracking pass, but confirmation still requires stronger/repeated daily evidence.');
    addPrimary('MONITOR_POTENTIAL_WINNER', priority, reasons[0], 'Continue unchanged long enough to confirm stability across a distinct day.', false);
  } else {
    state = 'WATCH'; priority = 'MEDIUM';
    reasons.push(criticalFunnelContradiction
      ? 'A critical funnel/economics contradiction blocks a winner verdict.'
      : 'Evidence is valid but not decisive at the conservative winner/loser thresholds.');
    const diagnosisAction = primaryForDiagnosis(diagnosis);
    if (diagnosisAction) addPrimary(diagnosisAction, priority, reasons[0], 'Review the diagnosed bottleneck and decide on a non-budget corrective test.', false);
    else addPrimary('COLLECT_DATA', priority, reasons[0], 'Keep conditions stable and collect more exactly attributed evidence.', false);
  }

  if (input.creative.total > 0 && input.creative.unlabeled > 0 && actions[0]?.kind !== 'COMPLETE_CREATIVE_LABELS') {
    actions.push(action({ campaignId: campaign.id, campaignName: campaign.name, kind: 'COMPLETE_CREATIVE_LABELS', priority: 'LOW', primary: false,
      why: `${input.creative.unlabeled} of ${input.creative.total} ads lack explicit manual taxonomy labels.`, evidence,
      expectedHumanDecision: 'Assign manual labels so creative evidence can be compared without inference.', requiresApproval: false }));
  }
  if (input.creative.lagging > 0 && !actions.some(item => item.kind === 'REVIEW_CREATIVE')) {
    actions.push(action({ campaignId: campaign.id, campaignName: campaign.name, kind: 'REVIEW_CREATIVE', priority: 'LOW', primary: false,
      why: 'Phase 5 reports a relative lagging creative signal; it is context, not proof of campaign loss.', evidence,
      expectedHumanDecision: 'Review the labeled creative test while keeping economics and tracking gates authoritative.', requiresApproval: false }));
  }

  const score = evidenceScore([
    impressions > 0, !stale, healthyTracking, trusted, purchases >= required,
    economics?.actual.contribution_profit !== null && economics?.actual.contribution_profit !== undefined,
    Boolean(diagnosis), input.creative.total === 0 || input.creative.unlabeled === 0,
  ]);
  return {
    campaignId: campaign.id, campaignName: campaign.name, state,
    confidence: { level: confidence(score, ['LIKELY_LOSER', 'CONFIRMED_LOSER', 'POTENTIAL_WINNER', 'CONFIRMED_WINNER'].includes(state)), evidenceScore: score },
    sampleSufficiency: { sufficient: purchases >= required, purchases, required, basis }, evidence,
    reasons, blockers: [...new Set(blockers)], recommendedActions: actions, priority, evaluatedAt, period,
    freshness: { hours, stale, sourceCollectedAt }, safeToScale: state === 'CONFIRMED_WINNER' && healthyTracking && economics?.safe_to_scale === true,
    automationPolicy: POLICY,
  };
}

export function sortDailyActions(actions: RecommendationAction[]): RecommendationAction[] {
  const deduped = new Map<string, RecommendationAction>();
  for (const item of actions) {
    const current = deduped.get(item.id);
    if (!current || priorityRank[item.priority] < priorityRank[current.priority] || (item.primary && !current.primary)) deduped.set(item.id, item);
  }
  return [...deduped.values()].sort((a, b) => priorityRank[a.priority] - priorityRank[b.priority]
    || Number(b.primary) - Number(a.primary) || a.campaignName.localeCompare(b.campaignName) || a.kind.localeCompare(b.kind));
}

export function evaluateRecommendations(input: {
  accountId: string;
  datePreset: DatePreset;
  campaigns: EnrichedCampaign[];
  tracking: TrackingHealthSnapshot | null;
  economics: Record<string, CampaignEconomicsResult>;
  diagnoses: FunnelDiagnosisResult[];
  creativeMatrix: CreativeMatrixResult | null;
  priorByCampaign?: Record<string, PriorCampaignEvidence[]>;
  evaluatedAt?: string;
}): RecommendationEvaluation {
  const evaluatedAt = input.evaluatedAt ?? new Date().toISOString();
  const diagnosisByCampaign = new Map(input.diagnoses.map(item => [item.scope.id, item]));
  const campaigns = [...input.campaigns].sort((a, b) => a.id.localeCompare(b.id)).map(campaign => evaluateCampaignRecommendation({
    campaign, datePreset: input.datePreset, tracking: input.tracking,
    economics: input.economics[campaign.id] ?? null, diagnosis: diagnosisByCampaign.get(campaign.id) ?? null,
    creative: creativeContextForCampaign(input.creativeMatrix, campaign.id), prior: input.priorByCampaign?.[campaign.id], evaluatedAt,
  }));
  const campaignCounts = Object.fromEntries((['NOT_ENOUGH_DATA', 'WATCH', 'LIKELY_LOSER', 'CONFIRMED_LOSER', 'POTENTIAL_WINNER', 'CONFIRMED_WINNER'] as CampaignConfidenceState[]).map(state => [state, campaigns.filter(item => item.state === state).length])) as Record<CampaignConfidenceState, number>;
  const accountState: CampaignConfidenceState = campaigns.length === 0 ? 'NOT_ENOUGH_DATA'
    : [...campaigns].sort((a, b) => stateRank[a.state] - stateRank[b.state])[0].state;
  const period = { preset: input.datePreset, start: input.tracking?.periodStart ?? evaluatedAt.slice(0, 10), end: input.tracking?.periodEnd ?? evaluatedAt.slice(0, 10) };
  return {
    accountId: input.accountId,
    account: { state: accountState, campaignCounts, campaignTotal: campaigns.length, evaluatedAt, period, automationPolicy: POLICY },
    campaigns, dailyActions: sortDailyActions(campaigns.flatMap(item => item.recommendedActions)),
    evaluatedAt, datePreset: input.datePreset, automationPolicy: POLICY,
  };
}
