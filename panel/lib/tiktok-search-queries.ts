/* Product-intent TikTok discovery queries. Pure and testable: a query is
 * not allowed to be a generic viral phrase, and a selected niche must be
 * present on every search. */

export const TIKTOK_PRODUCT_QUERY_CATEGORIES: Record<string, string[]> = {
  discovery: [
    'POV you found this product',
    'where was this product my whole life',
    'I cannot believe this gadget exists',
  ],
  problemSolving: [
    'problem solving product demonstration',
    'useful gadget that solves a problem',
  ],
  hiddenGem: [
    'why does nobody talk about this product',
    'stop gatekeeping this product',
  ],
  sourcing: [
    'AliExpress product find',
    'AliExpress gadget haul',
  ],
  proof: [
    '#tiktokmademebuyit product review',
    'honest product review',
  ],
};

export const TIKTOK_PRODUCT_QUERIES_PER_RUN = Object.keys(TIKTOK_PRODUCT_QUERY_CATEGORIES).length;
export const TIKTOK_PRODUCT_QUERY_PHRASES = Object.values(TIKTOK_PRODUCT_QUERY_CATEGORIES).flat();

function nicheQualifier(niche: string): string {
  const value = niche.trim().toLowerCase();
  return !value || value === 'all' || value === 'all niches' ? '' : value;
}

export function buildTikTokProductQueries(rotation = 0, niche = 'all'): string[] {
  const r = Math.abs(Math.floor(rotation));
  const qualifier = nicheQualifier(niche);
  return Object.values(TIKTOK_PRODUCT_QUERY_CATEGORIES).map(phrases => {
    const phrase = phrases[r % phrases.length];
    return qualifier ? `${qualifier} ${phrase}` : phrase;
  });
}
