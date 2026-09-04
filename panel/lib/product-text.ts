/* ═══════════════════════════════════════════════════════════════
   Product-title token comparison

   Shared by the niche-scraper's Level-2 clustering (does store A sell
   the same item as store B?) and the supplier matcher (is this CJ
   listing the same item as the ad?). Both questions are the same
   comparison, so they must use one definition of a "distinctive"
   token — otherwise the clusterer and the gate can disagree about
   whether two titles describe the same product.
   ═══════════════════════════════════════════════════════════════ */

export function contentTokens(s: string): Set<string> {
  return new Set(s.toLowerCase().split(/\s+/).filter(t => t.length > 2));
}

/* Tokenizes raw, unnormalized text (supplier titles arrive with commas,
   slashes and sizing noise that the ad-side normalizer already strips). */
export function rawContentTokens(s: string): Set<string> {
  return new Set(
    s.toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .split(/\s+/)
      .filter(t => t.length > 2 && !/^\d+$/.test(t)),
  );
}

/* The comparison helpers below take pre-tokenized Sets rather than raw
   strings. The clustering loop is O(n²) over store groups, so tokenizing
   inside it re-split the same strings thousands of times; callers build
   each Set once up front instead. */
export function sharedTokenCountSet(a: Set<string>, b: Set<string>): number {
  // Iterate the smaller set — Set.has is O(1), so cost tracks the smaller side.
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  let n = 0;
  for (const t of small) if (large.has(t)) n++;
  return n;
}

/* Adjectives that attach to half the products in the catalogue. Two
   titles sharing only these describe different items — "portable mini
   fan" vs "portable mini heater" overlaps at 0.67 and would otherwise
   merge into one bogus multi-seller cluster. */
export const GENERIC_MODIFIERS = new Set([
  'portable', 'mini', 'smart', 'wireless', 'electric', 'automatic', 'auto',
  'adjustable', 'reusable', 'waterproof', 'rechargeable', 'professional',
  'pro', 'magnetic', 'foldable', 'folding', 'silicone', 'stainless', 'steel',
  'heavy', 'duty', 'multi', 'multifunctional', 'functional', 'large', 'small',
  'set', 'kit', 'tool', 'device', 'gadget', 'system', 'home', 'travel',
  'universal', 'digital', 'led', 'usb', 'soft', 'compact', 'lightweight',
]);

/* Titles match only if they share a token that actually names the product,
   not just its adjectives. */
export function sharesDistinctiveTokenSet(a: Set<string>, b: Set<string>): boolean {
  const [small, large] = a.size <= b.size ? [a, b] : [b, a];
  for (const t of small) {
    if (large.has(t) && !GENERIC_MODIFIERS.has(t)) return true;
  }
  return false;
}

export function tokenOverlapSet(a: Set<string>, b: Set<string>): number {
  if (a.size === 0 || b.size === 0) return 0;
  return sharedTokenCountSet(a, b) / Math.min(a.size, b.size);
}
