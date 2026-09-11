export type WinningStage = 'expand' | 'scan' | 'score' | 'validate' | 'shops' | 'deep_dive' | 'complete';
export type WinningRunStatus = 'pending' | 'running' | 'paused' | 'error' | 'completed';
export type WinningVerdict = 'TEST' | 'WATCH' | 'REJECT';
export type WinningConfidence = 'HIGH' | 'MEDIUM' | 'LOW';
export type ProductMaturity = 'EMERGING' | 'PROVEN';
export type WinningResearchMode = 'standard' | 'deep';
export type EvidenceGateStatus = 'verified' | 'unknown' | 'failed';

export interface SemanticResearchState {
  planning: 'available' | 'fallback';
  clustering: 'available' | 'fallback';
  model: string | null;
  note: string;
}

export interface SemanticClusterHint {
  adIds: string[];
  canonicalName: string;
  mechanism: string | null;
  problem: string | null;
  category: string | null;
}

export interface TrendTrackUsageSnapshot {
  totalRemaining: number;
  includedRemaining: number | null;
  topupRemaining: number | null;
  requestId: string | null;
  raw: unknown;
}

export interface TrendTrackAd {
  id: string;
  collationId: string | null;
  status: string;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
  daysRunning: number;
  market: string;
  title: string;
  adLibraryUrl: string;
  media: { type: string | null; thumbnailUrl: string | null; mediaUrl: string | null };
  advertiser: {
    id: string | null;
    name: string;
    liveAdsCount: number;
    reach30d: number;
    totalReach: number;
  };
  content: {
    title: string;
    body: string;
    transcript: string;
    callToAction: string;
    landingPageUrl: string;
    landingPageDomain: string;
    ctaDescription: string;
  };
  metrics: {
    reach: number;
    aggregatedReach: number;
    estimatedSpend: number;
    duplicates: number;
    reachDelta1d: number;
    reachDelta7d: number;
    reachDelta30d: number;
  };
  rank: {
    currentRank: number | null;
    rankDelta: number;
    improvementPct: number;
  };
  signals: {
    rankImproving: boolean;
    durable: boolean;
    creativeVelocity: boolean;
    duplicated: boolean;
    reachGrowing: boolean;
  };
  raw: unknown;
}

/** Product opportunity and confidence are deliberately separate.
 * Opportunity ranks the commercial shape; confidence describes how much
 * independent evidence exists for that rank. */
export interface WinningScoreBreakdown {
  momentum: number;
  demand: number;
  competitionOpportunity: number;
  creativeMarketability: number;
  economics: number;
  audienceFit: number;
  timing: number;
  brandability: number;
  total: number;
}

export interface WinningConfidenceBreakdown {
  advertiserBreadth: number;
  storeBreadth: number;
  historyCoverage: number;
  momentumConsistency: number;
  creativeCoverage: number;
  commercialCoverage: number;
  total: number;
}

export interface SupportingAd {
  id: string;
  advertiser: string;
  advertiserId: string | null;
  thumbnailUrl: string | null;
  mediaUrl: string | null;
  mediaType: string | null;
  landingPageUrl: string;
  domain: string;
  adLibraryUrl: string;
  copy: string;
  headline: string;
  callToAction: string;
  daysRunning: number;
  duplicates: number;
  rank: number | null;
  rankDelta: number;
  reach: number;
  spend: number;
  firstSeenAt: string | null;
  lastSeenAt: string | null;
}

export interface CandidateFeasibility {
  overall: EvidenceGateStatus;
  economics: EvidenceGateStatus;
  supplier: EvidenceGateStatus;
  shipping: EvidenceGateStatus;
  safety: EvidenceGateStatus;
  ipPolicy: EvidenceGateStatus;
  blockers: string[];
  unknowns: string[];
}

export interface CandidateEconomics {
  sellingPrice: number | null;
  supplierCost: number | null;
  shippingCost: number | null;
  landedCost: number | null;
  grossMarginPercent: number | null;
  breakEvenCpa: number | null;
  breakEvenRoas: number | null;
  preShippingMarginPercent: number | null;
  priceToCostRatio: number | null;
  currency: string;
  source: 'ad-copy' | 'supplier' | 'unknown';
}

export interface WinningCandidate {
  key: string;
  name: string;
  niche: string;
  market: string;
  domain: string;
  storeDomains: string[];
  distinctStoreCount: number;
  landingPageUrl: string;
  imageUrl: string | null;
  advertiserNames: string[];
  advertiserIds: string[];
  distinctAdvertiserCount: number;
  adCount: number;
  advertiserAdCount: number;
  duplicates: number;
  daysRunning: number;
  creativeLaunchVelocity: number;
  rank: number | null;
  rankDelta: number;
  reach: number;
  spend: number;
  scores: WinningScoreBreakdown;
  confidenceScore: number;
  confidenceBreakdown: WinningConfidenceBreakdown;
  confidence: WinningConfidence;
  verdict: WinningVerdict;
  maturity: ProductMaturity;
  trendDirection: 'RISING' | 'STABLE' | 'DECLINING' | 'UNKNOWN';
  independentSignals: string[];
  evidence: string[];
  targetCustomer: string | null;
  problem: string | null;
  angle: string | null;
  hook: string | null;
  price: string | null;
  offer: string | null;
  risk: string;
  feasibility: CandidateFeasibility;
  economics: CandidateEconomics;
  supplier: {
    matched: boolean;
    supplier: string | null;
    title: string | null;
    cogs: number | null;
    url: string | null;
    confidence: number;
    method: string;
    reason: string | null;
  } | null;
  semantic: {
    mechanism: string | null;
    category: string | null;
  } | null;
  supportingAds: SupportingAd[];
  validation: Record<string, unknown> | null;
  shop: {
    id: string | null;
    domain: string;
    monthlyVisits: number;
    growth30d: number;
    activeAds: number;
    productsCount: number;
    countryCode: string | null;
    raw?: unknown;
  } | null;
  deepDive: Record<string, unknown> | null;
}

export interface WinningRun {
  id: number;
  userId: number;
  niche: string;
  market: string;
  month: string;
  monthEnd: string;
  mode: WinningResearchMode;
  creditCap: number;
  stage: WinningStage;
  stageCursor: number;
  status: WinningRunStatus;
  version: number;
  leaseUntil: string | null;
  initialBalance: number | null;
  currentBalance: number | null;
  actualCredits: number;
  keywords: string[];
  exclusions: string[];
  semantic: SemanticResearchState;
  candidates: WinningCandidate[];
  winnerKey: string | null;
  cacheHits: number;
  error: string | null;
  createdAt: string;
  updatedAt: string;
}
