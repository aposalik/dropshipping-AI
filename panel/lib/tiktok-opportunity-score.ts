export interface TikTokOpportunityInput {
  productConfidence: number;
  distinctCreators: number;
  medianPlays: number;
  medianEngagementRate: number;
  maxPlays: number;
  daysSinceFirst: number | null;
  daysSinceNewest: number | null;
  medianFollowers: number;
  topCreatorShare: number;
  nicheCount: number;
}

export interface TikTokOpportunityScore {
  score: number;
  reasons: string[];
}

/** Score commercial trend structure after product qualification.
 * Maximum plays is intentionally capped at five points: one viral outlier
 * is evidence about a video, while creator convergence and medians are
 * evidence about a product. */
export function scoreTikTokOpportunity(input: TikTokOpportunityInput): TikTokOpportunityScore {
  let score = Math.max(0, Math.min(10, Math.round((input.productConfidence - 70) / 3)));
  const reasons: string[] = [];

  if (input.distinctCreators >= 3 && input.distinctCreators <= 10) {
    score += 25;
    reasons.push(`${input.distinctCreators} independent creators`);
  } else if (input.distinctCreators > 10) {
    score += 12;
    reasons.push(`${input.distinctCreators} creators (crowded)`);
  } else if (input.distinctCreators === 2) {
    score += 10;
    reasons.push('2 independent creators');
  } else {
    reasons.push('single creator (unvalidated)');
  }

  if (input.daysSinceFirst !== null) {
    if (input.daysSinceFirst < 30) {
      score += 20;
      reasons.push(`new trend (${input.daysSinceFirst}d)`);
    } else if (input.daysSinceFirst <= 90) {
      score += 12;
      reasons.push(`recent trend (${input.daysSinceFirst}d)`);
    } else if (input.daysSinceFirst <= 180) {
      score += 5;
    }
  }
  if (input.daysSinceNewest !== null && input.daysSinceNewest > 60) {
    score -= 15;
    reasons.push(`gone quiet (${input.daysSinceNewest}d)`);
  }

  if (input.medianPlays >= 100_000) score += 15;
  else if (input.medianPlays >= 20_000) score += 12;
  else if (input.medianPlays >= 5_000) score += 8;
  else if (input.medianPlays >= 1_000) score += 4;
  if (input.medianPlays >= 5_000) reasons.push(`${Math.round(input.medianPlays / 1000)}K median plays`);

  if (input.medianEngagementRate >= 4) score += 15;
  else if (input.medianEngagementRate >= 2) score += 10;
  else if (input.medianEngagementRate >= 1) score += 6;
  if (input.medianEngagementRate >= 1) reasons.push(`${input.medianEngagementRate.toFixed(1)}% median engagement`);

  if (input.maxPlays > 500_000) score += 5;

  if (input.medianFollowers > 0 && input.medianFollowers < 10_000) {
    score += 10;
    reasons.push('micro-creators');
  } else if (input.medianFollowers <= 50_000) {
    score += 5;
  } else if (input.medianFollowers > 500_000) {
    score -= 10;
    reasons.push('mega-creator concentration');
  }

  if (input.nicheCount >= 3) score += 5;
  if (input.topCreatorShare >= 5) {
    score -= 15;
    reasons.push(`one creator posted ${input.topCreatorShare}x`);
  }

  return { score: Math.max(0, Math.min(100, Math.round(score))), reasons };
}
