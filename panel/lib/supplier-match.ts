import { hashWithCache, hammingDistance, promisePool, SUPPLIER_IMAGE_DISTANCE } from '@/lib/image-hash';
import {
  activeAdapters, searchSupplier,
  type SupplierAdapter, type SupplierHit, type SupplierName,
} from '@/lib/suppliers';
import {
  GENERIC_MODIFIERS,
  rawContentTokens,
  sharedTokenCountSet,
  sharesDistinctiveTokenSet,
} from '@/lib/product-text';

/* ═══════════════════════════════════════════════════════════════
   Supplier match gate (redesign doc, Stage 4)

   Two jobs:
     1. Prove the product is actually dropshippable. This is the
        cleanest anti-brand test we have — JOVS's $299 LED mask has no
        CJ listing, a generic posture corrector has forty.
     2. Return real COGS so margin can be scored later.

   The hard part is that CJ's own search relevance is unusable for
   this. Measured on real queries: "led light therapy face mask"
   returns 17,777 hits led by a Chinese-style solid-wood floor lamp;
   "pet hair remover" returns 5,794 led by a beaded DIY kit. It
   matches loosely on any token and ranks by something that is not
   relevance, so accepting its top hit would mark almost every product
   "sourceable" and make the gate worthless.

   So CJ is treated as a candidate generator only, and we re-rank:
     - title overlap against the brand-stripped ad title, requiring a
       distinctive (non-adjective) shared token, and
     - dHash between the ad creative and the supplier's catalogue
       photo.

   The image check is the one that carries weight. Dropshippers run
   the supplier's own product photos in their ads, so a perceptual
   match between a Meta creative and a CJ listing is close to proof of
   sourcing, whereas title overlap alone is circumstantial.

   WATERFALL. CJ is no longer the only catalogue: a miss falls through
   to AliExpress, then Zendrop, then "unsourceable". The fall-through
   test is an *accepted match*, not a non-empty response — CJ answers
   nearly every query with twenty loosely-related listings, so gating on
   `rows.length > 0` would leave the other tiers permanently unreached.
   Everything below therefore scores `SupplierHit`, which every adapter
   normalises to, rather than CJ's native shape.
   ═══════════════════════════════════════════════════════════════ */

export type MatchMethod = 'image' | 'title-strong' | 'title-weak' | 'none';

export interface SupplierMatch {
  matched: boolean;
  supplier: SupplierName | null;
  pid: string | null;
  title: string | null;
  /* Supplier cost in USD. Listings priced as a range ("15.53 -- 16.28")
     resolve to the low end. */
  cogs: number | null;
  image: string | null;
  url: string | null;
  /* 0..1. Only image-confirmed matches exceed 0.9. */
  confidence: number;
  method: MatchMethod;
  /* Populated when matched === false, so the UI can say why rather
     than showing a bare dash. */
  reason: string | null;
  query: string;
  /* How many listings cleared the title bar at the supplier that won.
     A high count on an image-confirmed match is itself a saturation
     signal. */
  candidates: number;
  /* Waterfall tiers actually consulted, in order. Present so a "no
     supplier match" can be read as "CJ + AliExpress + Zendrop all
     missed" rather than "CJ was down". */
  tried?: SupplierName[];
}

export const NO_MATCH: SupplierMatch = {
  matched: false, supplier: null, pid: null, title: null, cogs: null,
  image: null, url: null, confidence: 0, method: 'none', reason: null,
  query: '', candidates: 0,
};

/* Accept threshold. Title-weak (0.4) is deliberately included but
   scored far below an image confirmation — see applySupplierGate. */
const ACCEPT_CONFIDENCE = 0.4;

/* Fraction of the QUERY's tokens a candidate title must contain.
   Measured against the query, not against min(query, title) — the
   symmetric form let a two-token query match on a single word, which
   scored "Cream Sequin Mesh High-Neck Long-Sleeve Evening Gown" as a
   0.5 match for "neck fan" and reported $44.38 as its COGS. Against
   the query, a two-token search now needs both words present. */
const MIN_QUERY_COVERAGE = 0.6;

/* Full coverage is what separates a real listing from a coincidence, so
   it, not a sliding scale, is the strong tier. */
const STRONG_QUERY_COVERAGE = 0.99;

/* Cheapest listings CJ returns for a loose query are usually unrelated
   filler ($1.62 LED bulb for a $299 face mask). A match this cheap
   against a device-class product is more likely noise than sourcing. */
const IMPLAUSIBLE_COGS = 1.5;

/* ─── Query construction ─────────────────────────────────────────
   Shorter is better: CJ's fuzzy matching degrades sharply with token
   count. Three distinctive nouns ("packing cubes" -> 33 results)
   behave; five tokens ("led light therapy face mask" -> 17,777) do
   not. Generic adjectives are dropped first because they are exactly
   the tokens that blow the result count up.

   WHICH three, though, is what this function got wrong. It took the
   FIRST three distinctive tokens, and the head of an ad title is the
   part a supplier catalogue never repeats: brand, sub-brand, model,
   spec. "INIA GLOW 4D 940nm Dual NIR Wireless LED Mask" yielded
   "glow 940nm dual" — three tokens that appear in no CJ listing on
   earth — so CJ returned its usual twenty loose hits, none of which
   could match, and the product was reported unsourceable while CJ was
   in fact carrying it under "Wireless LED Face Mask".

   Two corrections:

   1. TAIL BIAS. English noun phrases put the head noun LAST ("wireless
      LED mask", "silicone pet hair remover"), and the head noun is what
      a generic catalogue titles its listing with. Take the last three
      distinctive tokens, not the first.
   2. DROP SPEC TOKENS. Anything carrying a digit — 940nm, 4d, 12v,
      3in1, 1080p — is maximally distinctive and minimally searchable.
      They are the brand's spec sheet, not the product's name.

   Brand words themselves are already stripped upstream by
   `normalizeProductTitle` (niche-analyze.ts), which removes tokens that
   appear in the store's page name or domain. This function assumes that
   has happened and only handles what survives it.
   ─────────────────────────────────────────────────────────────── */

/* Any token containing a digit. Subsumes the old bare-number filter. */
const SPEC_TOKEN = /\d/;

export function buildSupplierQuery(titleNormalized: string, fallback: string): string {
  const source = titleNormalized.trim() || fallback.trim();
  if (!source) return '';

  /* Reject tokens that look like brand codes / model numbers — reviewer's
     "HYDRA-X1" case. Any token containing a digit is almost certainly a
     brand identifier that CJ doesn't catalogue by. Same for HYPHENATED
     codes like "KX-9" (already split on hyphen, so its parts read as
     "kx" and "9" — the "kx" gets caught by the length filter, the "9"
     by the digit filter). */
  const words = source
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2 && !SPEC_TOKEN.test(w))
    .filter(w => !/\d/.test(w));    // NEW: strip anything with a digit

  const distinctive = [...new Set(words.filter(w => !GENERIC_MODIFIERS.has(w)))];
  /* Last three, in original order — "wireless led mask", not "mask led
     wireless", because CJ scores phrase order weakly but non-zero. */
  const picked = distinctive.slice(-3);

  /* Fall back to generic modifiers only if there aren't two real nouns,
     and take those from the tail as well. */
  if (picked.length < 2) {
    for (let i = words.length - 1; i >= 0 && picked.length < 2; i--) {
      if (picked.includes(words[i])) continue;
      picked.unshift(words[i]);
    }
  }

  return picked.join(' ');
}

/* Candidate caching moved to lib/suppliers — it is now per-supplier
   (`cj:query`, `aliexpress:query`, …) because three catalogues sharing
   one cache key would serve an AliExpress response as a CJ one. */

/* ─── Price parsing ──────────────────────────────────────────────
   sellPrice arrives as "10.90", "15.53 -- 16.28" (variant range) or
   occasionally with a currency symbol. Take the low end: it is the
   price the cheapest variant actually costs. */
export function parseCjPrice(raw: string | undefined): number | null {
  if (!raw) return null;
  const m = String(raw).match(/\d+(\.\d+)?/);
  if (!m) return null;
  const n = parseFloat(m[0]);
  return isNaN(n) || n <= 0 ? null : n;
}

/* ─── Ranking ────────────────────────────────────────────────────
   CJ returns 20 loosely-related listings in an order that is not
   relevance — "packing cubes" leads with four rubber-band listings and
   puts the real "Luggage Organizer Packing Cubes" at rank 5 — so its
   ordering is discarded entirely and titles are scored here.
   ─────────────────────────────────────────────────────────────── */

interface RankedCandidate {
  product: SupplierHit;
  coverage: number;
}

function rankCandidates(queryTokens: Set<string>, candidates: SupplierHit[]): RankedCandidate[] {
  if (queryTokens.size === 0) return [];

  return candidates
    .map(product => {
      const titleTokens = rawContentTokens(product.title ?? '');
      const shared = sharedTokenCountSet(queryTokens, titleTokens);
      const coverage = shared / queryTokens.size;
      const distinctive = sharesDistinctiveTokenSet(queryTokens, titleTokens);
      // A single shared token is a coincidence unless the query only had
      // one to begin with.
      const enough = queryTokens.size === 1 ? shared === 1 : shared >= 2;
      return { product, coverage, ok: distinctive && enough && coverage >= MIN_QUERY_COVERAGE };
    })
    .filter(s => s.ok)
    .map(({ product, coverage }) => ({ product, coverage }))
    .sort((a, b) => b.coverage - a.coverage);
}

/* ─── Single-supplier match ──────────────────────────────────── */

/** Score one catalogue. Returns null when nothing cleared the bar, so
 *  the waterfall can distinguish "this tier missed" from "this tier
 *  answered" — and a near-miss reason for the final report. */
async function matchAtSupplier(
  adapter: SupplierAdapter,
  query: string,
  adImageHash: string | null,
): Promise<{ match: SupplierMatch | null; query: string; nearMiss: string | null }> {
  const queryTokens = rawContentTokens(query);
  let candidates = await searchSupplier(adapter, query, 20);
  let scored = rankCandidates(queryTokens, candidates);
  let usedQuery = query;

  /* Narrowed retry. CJ's matching is loose enough that a third token
     changes which twenty listings come back rather than refining them:
     "packing cubes organizer" returned twenty desk tidies with no real
     hit, while plain "packing cubes" contained the right listing. Costs
     one extra throttled call, and only when the first attempt failed.

     Narrows from the TAIL for the same reason buildSupplierQuery picks
     from the tail: dropping a token off the front removes a modifier,
     dropping one off the back removes the head noun and leaves a query
     that describes nothing. */
  if (scored.length === 0 && queryTokens.size >= 3) {
    const narrowed = query.split(/\s+/).slice(-2).join(' ');
    const narrowTokens = rawContentTokens(narrowed);
    const retryCandidates = await searchSupplier(adapter, narrowed, 20);
    const retryScored = rankCandidates(narrowTokens, retryCandidates);
    if (retryScored.length > 0) {
      usedQuery = narrowed;
      candidates = retryCandidates;
      scored = retryScored;
    }
  }

  if (candidates.length === 0) {
    return { match: null, query: usedQuery, nearMiss: 'no listing found' };
  }
  if (scored.length === 0) {
    return { match: null, query: usedQuery, nearMiss: `${candidates.length} listings, none matched the title` };
  }

  // Image confirmation on the strongest title candidates only. Hashing
  // is the expensive half and the tail is noise by construction.
  const shortlist = scored.slice(0, 5);
  const distances = new Map<string, number>();

  if (adImageHash) {
    await promisePool(shortlist, 5, async (s) => {
      const img = s.product.image;
      if (!img) return;
      const hash = await hashWithCache(img);
      if (hash) distances.set(s.product.pid, hammingDistance(adImageHash, hash));
    });
  }

  // Prefer an image confirmation at any title rank over a better title
  // with no image support.
  let best: { product: SupplierHit; confidence: number; method: MatchMethod } | null = null;

  for (const s of shortlist) {
    const dist = distances.get(s.product.pid);
    let confidence = 0;
    let method: MatchMethod = 'none';

    if (dist !== undefined && dist <= SUPPLIER_IMAGE_DISTANCE) {
      // Scale 0.90-1.00 across the acceptance band so the closest photo wins.
      confidence = 0.9 + 0.1 * (1 - dist / SUPPLIER_IMAGE_DISTANCE);
      method = 'image';
    } else if (s.coverage >= STRONG_QUERY_COVERAGE) {
      confidence = 0.6;
      method = 'title-strong';
    } else {
      confidence = 0.4;
      method = 'title-weak';
    }

    // An implausibly cheap listing that only matched on text is the
    // classic false positive; drop it rather than reporting fake COGS.
    if (method !== 'image' && s.product.cogs !== null && s.product.cogs < IMPLAUSIBLE_COGS) continue;

    if (!best || confidence > best.confidence) {
      best = { product: s.product, confidence, method };
    }
  }

  if (!best || best.confidence < ACCEPT_CONFIDENCE) {
    return {
      match: null,
      query: usedQuery,
      nearMiss: `${scored.length} similar listings, none confirmed`,
    };
  }

  return {
    match: {
      matched: true,
      supplier: adapter.name,
      pid: best.product.pid,
      title: best.product.title ?? null,
      cogs: best.product.cogs,
      image: best.product.image,
      url: best.product.url,
      confidence: Math.round(best.confidence * 100) / 100,
      method: best.method,
      reason: null,
      query: usedQuery,
      candidates: scored.length,
    },
    query: usedQuery,
    nearMiss: null,
  };
}

/* ─── Waterfall match ────────────────────────────────────────────
   CJ → AliExpress → Zendrop → unsourceable, stopping at the first
   ACCEPTED match. Unconfigured tiers are simply absent from
   `adapters` — no error, no log.
   ─────────────────────────────────────────────────────────────── */

export async function matchOneProduct(
  query: string,
  adImageHash: string | null,
  adapters: SupplierAdapter[],
): Promise<SupplierMatch> {
  if (!query) {
    return { ...NO_MATCH, reason: 'no usable product title' };
  }
  if (adapters.length === 0) {
    return { ...NO_MATCH, query, reason: 'no supplier configured' };
  }

  const tried: SupplierName[] = [];
  const misses: string[] = [];
  let lastQuery = query;

  for (const adapter of adapters) {
    tried.push(adapter.name);
    let result;
    try {
      result = await matchAtSupplier(adapter, query, adImageHash);
    } catch {
      /* A supplier that throws is a supplier that missed. Falling
         through is the entire point of the waterfall. */
      misses.push(`${adapter.name}: lookup failed`);
      continue;
    }
    lastQuery = result.query;
    if (result.match) return { ...result.match, tried };
    if (result.nearMiss) misses.push(`${adapter.name}: ${result.nearMiss}`);
  }

  return {
    ...NO_MATCH,
    query: lastQuery,
    tried,
    reason: misses.join(' · ') || 'no supplier listing found',
  };
}

/* ─── Batch match with a wall-clock deadline ─────────────────────
   Every uncached lookup costs at least the CJ rate-limit spacing
   (~1.1s), so twenty products is ~22s of mostly waiting. The route
   runs under Vercel's 55s cap, so the loop stops at the deadline and
   reports how far it got rather than being killed mid-flight.
   ─────────────────────────────────────────────────────────────── */

export interface MatchTarget {
  id: string;
  query: string;
  imageHash: string | null;
}

export interface BatchResult {
  matches: Map<string, SupplierMatch>;
  enriched: number;
  skippedForTime: number;
  error: string | null;
}

export async function matchProducts(
  targets: MatchTarget[],
  deadlineMs: number,
): Promise<BatchResult> {
  const matches = new Map<string, SupplierMatch>();

  /* Resolved once for the whole batch: `activeAdapters()` hits the
     settings table per supplier, and doing that inside a 20-product
     loop is 60 pointless queries. */
  const adapters = await activeAdapters();
  if (adapters.length === 0) {
    return {
      matches, enriched: 0, skippedForTime: 0,
      error: 'No supplier configured — add a CJ, AliExpress or Zendrop key in Settings',
    };
  }

  let enriched = 0;
  let skippedForTime = 0;

  for (const t of targets) {
    if (Date.now() > deadlineMs) {
      skippedForTime++;
      continue;
    }
    try {
      matches.set(t.id, await matchOneProduct(t.query, t.imageHash, adapters));
      enriched++;
    } catch {
      matches.set(t.id, { ...NO_MATCH, query: t.query, reason: 'lookup failed' });
    }
  }

  return { matches, enriched, skippedForTime, error: null };
}

/* ─── The gate itself ────────────────────────────────────────────
   Deliberately a scoring adjustment plus a signal cap, not a hard
   drop. CJ's catalogue does not contain every dropshippable product
   and its search misses plenty that it does contain, so a false
   negative here would silently bury a real winner. strict mode exists
   for when you want the doc's original hard gate behaviour.
   ─────────────────────────────────────────────────────────────── */

export const SUPPLIER_LABEL: Record<SupplierName, string> = {
  cj: 'CJ',
  aliexpress: 'AliExpress',
  zendrop: 'Zendrop',
};

export interface GateResult {
  scoreDelta: number;
  reasons: string[];
  /* 'skip' only ever set in strict mode. */
  downgradeTo: 'investigate' | 'skip' | null;
}

export function applySupplierGate(match: SupplierMatch, strict: boolean): GateResult {
  const reasons: string[] = [];
  let scoreDelta = 0;

  if (!match.matched) {
    scoreDelta -= 15;
    reasons.push(match.reason ? `no supplier match (${match.reason})` : 'no supplier match');
    return { scoreDelta, reasons, downgradeTo: strict ? 'skip' : 'investigate' };
  }

  const cogs = match.cogs;
  const cogsLabel = cogs !== null ? `$${cogs.toFixed(2)}` : 'unknown';
  /* Name the tier. "Sourceable at $8" reads very differently depending
     on whether CJ carries it or only Zendrop does. */
  const via = match.supplier ? SUPPLIER_LABEL[match.supplier] : 'supplier';

  if (match.method === 'image') {
    scoreDelta += 25;
    reasons.push(`${via} photo match — ${cogsLabel} COGS`);
  } else if (match.method === 'title-strong') {
    scoreDelta += 12;
    reasons.push(`sourceable on ${via} at ${cogsLabel}`);
  } else {
    scoreDelta += 5;
    reasons.push(`possible ${via} match (${cogsLabel})`);
  }

  // COGS bands. No landing price is scraped yet, so this is a proxy for
  // margin headroom, not margin itself — see docs/BRAND-FILTER doc,
  // Stage 3 "Commercial viability".
  if (cogs !== null) {
    if (cogs > 60) {
      scoreDelta -= 10;
      reasons.push(`high COGS (${cogsLabel}) — hard on cold traffic`);
    } else if (cogs >= 3 && cogs <= 30) {
      scoreDelta += 5;
      reasons.push('COGS in the 3-30 sweet spot');
    }
  }

  // Many confirmed suppliers for the same item means anyone can source
  // it — good for us, but it is also how crowded the field is.
  if (match.candidates >= 15) {
    reasons.push(`${match.candidates} supplier listings (commodity)`);
  }

  return { scoreDelta, reasons, downgradeTo: null };
}
