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
    problem: ['dog anxiety', 'pet grooming', 'stop chewing'],
    category: ['pet care tool', 'cat enrichment', 'dog toy'],
    emerging: ['new pet gadget', 'viral pet product'],
    proven: ['best selling pet', 'pet must have'],
    seasonal: ['travel pet accessory', 'summer pet'],
  },
  'baby & new parents': {
    problem: ['baby sleep', 'feeding helper', 'diaper change'],
    category: ['baby device', 'parent essential', 'baby carrier'],
    emerging: ['new baby gadget', 'viral parent product'],
    proven: ['best selling baby', 'parent must have'],
    seasonal: ['baby travel product', 'stroller accessory'],
  },
  'home gadgets': {
    problem: ['home organization', 'small space', 'declutter'],
    category: ['smart home gadget', 'home upgrade', 'space saver'],
    emerging: ['new home gadget', 'viral home product'],
    proven: ['best selling home', 'home must have'],
    seasonal: ['summer home', 'winter home gadget'],
  },
  kitchen: {
    problem: ['kitchen cleanup', 'meal prep', 'food storage'],
    category: ['kitchen tool', 'meal prep tool', 'food storage'],
    emerging: ['new kitchen gadget', 'viral kitchen product'],
    proven: ['best selling kitchen', 'kitchen must have'],
    seasonal: ['outdoor cooking', 'summer kitchen'],
  },
  cleaning: {
    problem: ['deep clean', 'grease remover', 'stain remover'],
    category: ['cleaning tool', 'cordless cleaner', 'scrubber'],
    emerging: ['new cleaning gadget', 'viral cleaning product'],
    proven: ['best selling cleaner', 'cleaning must have'],
    seasonal: ['spring cleaning', 'car cleaning kit'],
  },
  'cleaning & organization': {
    problem: ['declutter home', 'organize closet', 'small space storage'],
    category: ['organizer', 'storage bin', 'closet organizer'],
    emerging: ['new organizer gadget', 'viral storage product'],
    proven: ['best selling organizer', 'organization must have'],
    seasonal: ['garage storage', 'kitchen organizer'],
  },
  travel: {
    problem: ['travel organizer', 'jet lag', 'carry on essentials'],
    category: ['travel gadget', 'packing cube', 'travel pillow'],
    emerging: ['new travel gadget', 'viral travel product'],
    proven: ['best selling travel', 'travel must have'],
    seasonal: ['summer travel', 'road trip gadget'],
  },
  fitness: {
    problem: ['home workout', 'back pain', 'posture corrector'],
    category: ['workout gear', 'resistance band', 'fitness tool'],
    emerging: ['new fitness gadget', 'viral workout product'],
    proven: ['best selling fitness', 'gym must have'],
    seasonal: ['outdoor workout', 'summer fitness'],
  },
  beauty: {
    problem: ['hair removal', 'face lift', 'wrinkles'],
    category: ['beauty tool', 'hair styler', 'makeup organizer'],
    emerging: ['new beauty gadget', 'viral beauty product'],
    proven: ['best selling beauty', 'beauty must have'],
    seasonal: ['summer beauty', 'winter skincare'],
  },
  outdoor: {
    problem: ['bugs mosquito', 'camping essentials', 'sun protection'],
    category: ['outdoor gadget', 'camping tool', 'hiking gear'],
    emerging: ['new outdoor gadget', 'viral outdoor product'],
    proven: ['best selling outdoor', 'camping must have'],
    seasonal: ['summer outdoor', 'winter camping'],
  },
  car: {
    problem: ['car cleaning', 'car organizer', 'dashboard clutter'],
    category: ['car gadget', 'car accessory', 'car mount'],
    emerging: ['new car gadget', 'viral car product'],
    proven: ['best selling car', 'car must have'],
    seasonal: ['summer car', 'winter car gadget'],
  },
  office: {
    problem: ['posture', 'back pain desk', 'cable management'],
    category: ['desk organizer', 'ergonomic tool', 'office gadget'],
    emerging: ['new office gadget', 'viral desk product'],
    proven: ['best selling desk', 'office must have'],
    seasonal: ['home office setup', 'wfh essentials'],
  },
  tech: {
    problem: ['cable clutter', 'charging mess', 'slow phone'],
    category: ['phone accessory', 'charging gadget', 'tech tool'],
    emerging: ['new tech gadget', 'viral tech product'],
    proven: ['best selling tech', 'tech must have'],
    seasonal: ['travel tech', 'winter tech gadget'],
  },
  garden: {
    problem: ['weed removal', 'watering plants', 'garden pests'],
    category: ['garden tool', 'plant care', 'outdoor gadget'],
    emerging: ['new garden gadget', 'viral garden product'],
    proven: ['best selling garden', 'garden must have'],
    seasonal: ['spring garden', 'summer lawn care'],
  },
};

const NICHE_ALIASES: Record<string, string> = {
  'pet': 'pet care',
  'pets': 'pet care',
  'dog': 'pet care',
  'cat': 'pet care',
  'baby': 'baby & new parents',
  'babies': 'baby & new parents',
  'parents': 'baby & new parents',
  'parenting': 'baby & new parents',
  'home': 'home gadgets',
  'household': 'home gadgets',
  'kitchen gadgets': 'kitchen',
  'organization': 'cleaning & organization',
  'organizing': 'cleaning & organization',
  'storage': 'cleaning & organization',
  'declutter': 'cleaning & organization',
  'travelling': 'travel',
  'traveling': 'travel',
  'workout': 'fitness',
  'gym': 'fitness',
  'health': 'fitness',
  'skincare': 'beauty',
  'skin care': 'beauty',
  'makeup': 'beauty',
  'hair': 'beauty',
  'camping': 'outdoor',
  'hiking': 'outdoor',
  'automotive': 'car',
  'cars': 'car',
  'desk': 'office',
  'wfh': 'office',
  'work from home': 'office',
  'gadgets': 'tech',
  'gadget': 'tech',
  'electronics': 'tech',
  'phone': 'tech',
  'gardening': 'garden',
  'plants': 'garden',
  'lawn': 'garden',
};

const DEFAULT_EXCLUSIONS = [
  'course', 'ebook', 'download', 'subscription', 'service', 'software', 'wholesale', 'job',
  'real estate', 'supplement', 'capsule', 'medicine', 'medical device', 'shirt', 'hoodie',
  'dress', 'leggings', 'food', 'formula', 'serum', 'cream', 'lotion',
];

/** For niches not in NICHE_TERMS or NICHE_ALIASES, build a plan that mixes
 * the raw niche name (which real ad copy is likely to contain) with common
 * dropshipping-vocab qualifiers rather than the older "${key} problem solver"
 * shape that never matched real ads. */
function genericPlan(key: string): Record<DiscoveryLane['id'], string[]> {
  return {
    problem: [key, `${key} solution`, `stop ${key}`],
    category: [`${key} gadget`, `${key} tool`, `${key} accessory`],
    emerging: [`new ${key}`, `viral ${key}`, `trending ${key}`],
    proven: [`best selling ${key}`, `${key} must have`, `top ${key}`],
    seasonal: [`travel ${key}`, `summer ${key}`, `winter ${key}`],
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
  const raw = niche.trim().toLowerCase();
  const aliased = NICHE_ALIASES[raw] ?? raw;
  const plan = NICHE_TERMS[aliased] ?? genericPlan(raw);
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
