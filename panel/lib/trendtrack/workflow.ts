import { createHash } from 'node:crypto';
import type { WinningCandidate, WinningRun, WinningRunStatus, WinningStage } from './types.ts';

export const REQUEST_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
export const TOP_VALIDATION_COUNT = 3;
export const STANDARD_VALIDATION_COUNT = 2;
export const MIN_RESULT_TARGET = 10;
export const MAX_RESULT_TARGET = 20;
export const MAX_SCAN_ROWS = 60;
export const DEFAULT_CREDIT_CAP = 250;
export const MAX_CREDIT_CAP = 250;

export interface DiscoveryLane {
  id: 'problem' | 'category' | 'emerging' | 'proven' | 'seasonal';
  label: string;
  terms: string[];
}

const NICHE_TERMS: Record<string, Record<DiscoveryLane['id'], string[]>> = {
  'pet care': {
    problem: ['dog anxiety solution', 'pet grooming problem solver'],
    category: ['pet care tool', 'cat enrichment product'],
    emerging: ['new pet gadget', 'viral pet product'],
    proven: ['best selling pet accessory', 'pet care must have'],
    seasonal: ['travel pet accessory', 'summer pet care'],
  },
  'baby & new parents': {
    problem: ['new parent problem solver', 'feeding routine helper'],
    category: ['baby care device', 'parent convenience product'],
    emerging: ['new baby gadget', 'viral parent product'],
    proven: ['best selling baby accessory', 'parent must have'],
    seasonal: ['baby travel product', 'on the go feeding'],
  },
  'home gadgets': {
    problem: ['home problem solver', 'small space solution'],
    category: ['smart home gadget', 'everyday home upgrade'],
    emerging: ['new home gadget', 'viral home product'],
    proven: ['best selling home gadget', 'home must have'],
    seasonal: ['seasonal home solution', 'summer home gadget'],
  },
  kitchen: {
    problem: ['kitchen problem solver', 'kitchen cleanup gadget'],
    category: ['meal prep tool', 'food storage solution'],
    emerging: ['new kitchen gadget', 'viral kitchen product'],
    proven: ['best selling kitchen tool', 'kitchen must have'],
    seasonal: ['outdoor cooking gadget', 'summer kitchen tool'],
  },
};

const DEFAULT_EXCLUSIONS = [
  'course', 'ebook', 'download', 'subscription', 'service', 'software', 'wholesale', 'job',
  'real estate', 'supplement', 'capsule', 'medicine', 'medical device', 'shirt', 'hoodie',
  'dress', 'leggings', 'food', 'formula', 'serum', 'cream', 'lotion',
];

function genericPlan(key: string): Record<DiscoveryLane['id'], string[]> {
  return {
    problem: [`${key} problem solver`, `${key} everyday solution`],
    category: [`${key} product`, `${key} tool`],
    emerging: [`new ${key} gadget`, `viral ${key} product`],
    proven: [`best selling ${key} product`, `${key} must have`],
    seasonal: [`seasonal ${key} product`, `travel ${key} solution`],
  };
}

function canonicalize(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonicalize);
  if (value != null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value as Record<string, unknown>)
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([key, entry]) => [key, canonicalize(entry)]));
  }
  return value;
}

export function requestFingerprint(method: string, path: string, body: unknown): string {
  return createHash('sha256')
    .update(`${method.toUpperCase()}\n${path}\n${JSON.stringify(canonicalize(body ?? null))}`)
    .digest('hex');
}

export function isFreshRequestCache(createdAt: string, now = Date.now()): boolean {
  const timestamp = Date.parse(createdAt.endsWith('Z') ? createdAt : `${createdAt.replace(' ', 'T')}Z`);
  return Number.isFinite(timestamp) && now - timestamp < REQUEST_CACHE_TTL_MS;
}

export function shouldCachePaidResponse(payload: unknown): boolean {
  if (payload == null || typeof payload !== 'object' || Array.isArray(payload)) return payload != null;
  const root = payload as Record<string, unknown>;
  if (Array.isArray(root.data)) return root.data.length > 0;
  if (Array.isArray(root.items)) return root.items.length > 0;
  const nested = root.data;
  if (nested != null && typeof nested === 'object' && !Array.isArray(nested)) {
    const items = (nested as Record<string, unknown>).items;
    if (Array.isArray(items)) return items.length > 0;
  }
  return true;
}

export function canClaimRun(run: { status: WinningRunStatus; leaseUntil: string | null }, now = Date.now()): boolean {
  if (run.status !== 'running') return run.status !== 'completed';
  if (!run.leaseUntil) return true;
  return Date.parse(run.leaseUntil) <= now;
}

export function resumeRunState(run: Pick<WinningRun, 'stage' | 'stageCursor' | 'actualCredits' | 'creditCap'>): {
  stage: WinningStage;
  stageCursor: number;
  status: WinningRunStatus;
  error: null;
} {
  return {
    stage: run.stage,
    stageCursor: run.stageCursor,
    status: run.actualCredits >= run.creditCap ? 'paused' : 'pending',
    error: null,
  };
}

export function stageProgress(stage: WinningStage, cursor: number): number {
  if (stage === 'expand') return 0;
  if (stage === 'scan') return 1;
  if (stage === 'score') return 2;
  if (stage === 'validate') return Math.min(5, 2 + cursor);
  if (stage === 'shops') return Math.min(8, 5 + cursor);
  if (stage === 'deep_dive') return 9;
  return 10;
}

export function buildDiscoveryPlan(niche: string): DiscoveryLane[] {
  const key = niche.trim().toLowerCase();
  const plan = NICHE_TERMS[key] ?? genericPlan(key);
  return (Object.keys(plan) as DiscoveryLane['id'][]).map(id => ({
    id,
    label: id === 'problem' ? 'Problem and outcome'
      : id === 'category' ? 'Category and mechanism'
        : id === 'emerging' ? 'Emerging products'
          : id === 'proven' ? 'Proven scalers' : 'Seasonal opportunities',
    terms: plan[id],
  }));
}

/** Round-robin rather than flattening lane by lane. A 12-term API cap must
 * still include every research lane instead of silently dropping Proven and
 * Seasonal after the first three lanes use the budget. */
export function keywordsFromLanes(lanes: DiscoveryLane[], limit = 12): string[] {
  const result: string[] = [];
  const maxDepth = Math.max(0, ...lanes.map(lane => lane.terms.length));
  for (let depth = 0; depth < maxDepth && result.length < limit; depth += 1) {
    for (const lane of lanes) {
      const term = lane.terms[depth]?.trim();
      if (term && !result.includes(term)) result.push(term);
      if (result.length >= limit) break;
    }
  }
  return result;
}

export function expandNiche(niche: string): { keywords: string[]; exclusions: string[]; lanes: DiscoveryLane[] } {
  const lanes = buildDiscoveryPlan(niche);
  return {
    // TrendTrack accepts one bounded query containing multiple terms. Lanes are
    // retained explicitly here so discovery is broad without five paid calls.
    keywords: keywordsFromLanes(lanes),
    exclusions: DEFAULT_EXCLUSIONS,
    lanes,
  };
}

export function monthBounds(month: string, monthEnd = month): { createdAfter: string; createdBefore: string } {
  const [year, monthNumber] = month.split('-').map(Number);
  const [endYear, endMonthNumber] = monthEnd.split('-').map(Number);
  const after = new Date(Date.UTC(year, monthNumber - 1, 1));
  const before = new Date(Date.UTC(endYear, endMonthNumber, 1) - 1);
  return { createdAfter: after.toISOString(), createdBefore: before.toISOString() };
}

export function validationCount(mode: WinningRun['mode']): number {
  return mode === 'standard' ? STANDARD_VALIDATION_COUNT : TOP_VALIDATION_COUNT;
}

/** Conservative preflight reservations. They do not pretend provider billing
 * is exact; they stop Sellora from knowingly starting an atomic request that
 * lacks measured headroom. Observed ad-query cost has reached 2.4 credits per
 * returned row and shop detail 4 credits, so reservations round upward. */
export function endpointCreditReservation(endpoint: string, method: 'GET' | 'POST', body?: unknown): number {
  if (endpoint === '/v1/ads/query' && method === 'POST') {
    const rowLimit = Number((body as { limit?: unknown } | null)?.limit ?? 1);
    return Math.max(3, Math.ceil((Number.isFinite(rowLimit) ? rowLimit : 1) * 3));
  }
  if (/^\/v1\/shops(?:\/|\?)/.test(endpoint)) return 4;
  if (/\/reach-history(?:\?|$)/.test(endpoint)) return 4;
  if (/^\/v1\/ads\//.test(endpoint)) return 2;
  return 1;
}

export function hasCreditReservation(run: Pick<WinningRun, 'creditCap' | 'actualCredits'>, reservation: number): boolean {
  return run.actualCredits + reservation <= run.creditCap;
}

export function buildAdScanRequest(run: Pick<WinningRun, 'keywords' | 'market' | 'month' | 'monthEnd' | 'mode' | 'creditCap' | 'actualCredits'>) {
  const { createdAfter, createdBefore } = monthBounds(run.month, run.monthEnd);
  const budgetRemaining = Math.max(0, run.creditCap - run.actualCredits);
  const scanRowsWithinRiskBudget = Math.floor(budgetRemaining / 3);
  return {
    search: run.keywords.slice(0, 12),
    searchType: 'adCopy' as const,
    keywordMode: 'any' as const,
    sortBy: 'reachDelta7d' as const,
    order: 'desc' as const,
    status: 'active' as const,
    platforms: ['facebook'] as const,
    adCountries: { include: [run.market] },
    createdAfter,
    createdBefore,
    maxAdsPerBrand: 4,
    limit: Math.max(1, Math.min(run.mode === 'standard' ? 30 : MAX_SCAN_ROWS, scanRowsWithinRiskBudget)),
  };
}

export function buildProductValidationRequest(
  candidate: Pick<WinningCandidate, 'name' | 'market'>,
  month: string,
  monthEnd = month,
) {
  const { createdAfter, createdBefore } = monthBounds(month, monthEnd);
  return {
    search: [candidate.name.slice(0, 100)],
    searchType: 'adCopy' as const,
    keywordMode: 'any' as const,
    sortBy: 'reachDelta7d' as const,
    order: 'desc' as const,
    status: 'active' as const,
    platforms: ['facebook'] as const,
    adCountries: { include: [candidate.market] },
    createdAfter,
    createdBefore,
    maxAdsPerBrand: 3,
    limit: 6,
  };
}

export function nextCursorStage(stage: 'validate' | 'shops', cursor: number, candidateCount: number, targetLimit = TOP_VALIDATION_COUNT): {
  stage: WinningStage;
  cursor: number;
} {
  const target = Math.min(targetLimit, candidateCount);
  if (cursor + 1 < target) return { stage, cursor: cursor + 1 };
  return { stage: stage === 'validate' ? 'shops' : 'deep_dive', cursor: 0 };
}

export function stageLabel(stage: WinningStage, cursor: number): string {
  if (stage === 'expand') return 'Building multi-lane product searches';
  if (stage === 'scan') return 'Discovering ads across product lanes';
  if (stage === 'score') return 'Clustering and ranking 10–20 products';
  if (stage === 'validate') return `Deep-validating finalist ${cursor + 1} of 3`;
  if (stage === 'shops') return `Checking finalist store ${cursor + 1} of 3`;
  if (stage === 'deep_dive') return 'Assembling winner evidence';
  return 'Complete';
}
