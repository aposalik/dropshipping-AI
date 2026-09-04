import { execute } from '@/lib/db';
import { cjSearchProducts, getCjAccessToken, isCjConfigured, type CJProduct } from '@/lib/cj';
import { hashWithCache, hammingDistance, promisePool, SUPPLIER_IMAGE_DISTANCE } from '@/lib/image-hash';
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
   ═══════════════════════════════════════════════════════════════ */

export type MatchMethod = 'image' | 'title-strong' | 'title-weak' | 'none';

export interface SupplierMatch {
  matched: boolean;
  supplier: 'cj' | null;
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
  /* How many CJ listings cleared the title bar. A high count on an
     image-confirmed match is itself a saturation signal. */
  candidates: number;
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
   ─────────────────────────────────────────────────────────────── */
export function buildSupplierQuery(titleNormalized: string, fallback: string): string {
  const source = titleNormalized.trim() || fallback.trim();
  if (!source) return '';

  const words = source
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter(w => w.length > 2 && !/^\d+$/.test(w));

  const distinctive = words.filter(w => !GENERIC_MODIFIERS.has(w));
  const picked = [...new Set(distinctive)].slice(0, 3);

  // Fall back to generic modifiers only if there aren't two real nouns.
  if (picked.length < 2) {
    for (const w of words) {
      if (picked.includes(w)) continue;
      picked.push(w);
      if (picked.length >= 2) break;
    }
  }

  return picked.join(' ');
}

/* ─── Candidate cache ────────────────────────────────────────────
   Caches the CJ response per query, not the verdict: the verdict
   depends on the ad's own image hash, so two different ads sharing a
   query must be judged separately. Caching the candidates is what
   actually matters anyway — it is the rate-limited network call.
   ─────────────────────────────────────────────────────────────── */
const CACHE_DAYS = 14;

async function getCachedCandidates(query: string): Promise<CJProduct[] | null> {
  try {
    const result = await execute(
      `SELECT candidates FROM niche_supplier_queries
       WHERE query = ? AND created_at > datetime('now', ?)`,
      [query, `-${CACHE_DAYS} days`],
    );
    const row = (result.rows as unknown as Record<string, unknown>[])?.[0];
    if (!row?.candidates) return null;
    return JSON.parse(String(row.candidates)) as CJProduct[];
  } catch {
    return null;
  }
}

async function setCachedCandidates(query: string, candidates: CJProduct[]): Promise<void> {
  try {
    await execute(
      `INSERT INTO niche_supplier_queries (query, candidates, created_at)
       VALUES (?, ?, datetime('now'))
       ON CONFLICT(query) DO UPDATE SET candidates = excluded.candidates, created_at = excluded.created_at`,
      [query, JSON.stringify(candidates)],
    );
  } catch {
    // Non-fatal
  }
}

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
  product: CJProduct;
  coverage: number;
}

function rankCandidates(queryTokens: Set<string>, candidates: CJProduct[]): RankedCandidate[] {
  if (queryTokens.size === 0) return [];

  return candidates
    .map(product => {
      const titleTokens = rawContentTokens(product.productNameEn ?? '');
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

/* ─── Single-product match ───────────────────────────────────── */

async function searchWithCache(query: string, token: string): Promise<CJProduct[]> {
  const cached = await getCachedCandidates(query);
  if (cached) return cached;
  const fresh = await cjSearchProducts(query, token, 20);
  await setCachedCandidates(query, fresh);
  return fresh;
}

export async function matchOneProduct(
  query: string,
  adImageHash: string | null,
  token: string,
): Promise<SupplierMatch> {
  if (!query) {
    return { ...NO_MATCH, reason: 'no usable product title' };
  }

  const queryTokens = rawContentTokens(query);
  let candidates = await searchWithCache(query, token);
  let scored = rankCandidates(queryTokens, candidates);

  /* Narrowed retry. CJ's matching is loose enough that a third token
     changes which twenty listings come back rather than refining them:
     "packing cubes organizer" returned twenty desk tidies with no real
     hit, while plain "packing cubes" contained the right listing. Costs
     one extra throttled call, and only when the first attempt failed. */
  if (scored.length === 0 && queryTokens.size >= 3) {
    const narrowed = query.split(/\s+/).slice(0, 2).join(' ');
    const narrowTokens = rawContentTokens(narrowed);
    const retryCandidates = await searchWithCache(narrowed, token);
    const retryScored = rankCandidates(narrowTokens, retryCandidates);
    if (retryScored.length > 0) {
      query = narrowed;
      candidates = retryCandidates;
      scored = retryScored;
    }
  }

  if (candidates.length === 0) {
    return { ...NO_MATCH, query, reason: 'no supplier listing found' };
  }

  if (scored.length === 0) {
    return { ...NO_MATCH, query, reason: `${candidates.length} listings, none matched the title` };
  }

  // Image confirmation on the strongest title candidates only. Hashing
  // is the expensive half and the tail is noise by construction.
  const shortlist = scored.slice(0, 5);
  const distances = new Map<string, number>();

  if (adImageHash) {
    await promisePool(shortlist, 5, async (s) => {
      const img = s.product.productImage;
      if (!img) return;
      const hash = await hashWithCache(img);
      if (hash) distances.set(s.product.pid, hammingDistance(adImageHash, hash));
    });
  }

  // Prefer an image confirmation at any title rank over a better title
  // with no image support.
  let best: { product: CJProduct; confidence: number; method: MatchMethod } | null = null;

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

    const cogs = parseCjPrice(s.product.sellPrice);
    // An implausibly cheap listing that only matched on text is the
    // classic false positive; drop it rather than reporting fake COGS.
    if (method !== 'image' && cogs !== null && cogs < IMPLAUSIBLE_COGS) continue;

    if (!best || confidence > best.confidence) {
      best = { product: s.product, confidence, method };
    }
  }

  if (!best || best.confidence < ACCEPT_CONFIDENCE) {
    return {
      ...NO_MATCH,
      query,
      candidates: scored.length,
      reason: `${scored.length} similar listings, none confirmed`,
    };
  }

  return {
    matched: true,
    supplier: 'cj',
    pid: best.product.pid,
    title: best.product.productNameEn ?? null,
    cogs: parseCjPrice(best.product.sellPrice),
    image: best.product.productImage ?? null,
    url: `https://cjdropshipping.com/product/-p-${best.product.pid}.html`,
    confidence: Math.round(best.confidence * 100) / 100,
    method: best.method,
    reason: null,
    query,
    candidates: scored.length,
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

  if (!await isCjConfigured()) {
    return { matches, enriched: 0, skippedForTime: 0, error: 'CJ API not configured — add your CJ API key in Settings' };
  }

  const token = await getCjAccessToken();
  if (!token) {
    return { matches, enriched: 0, skippedForTime: 0, error: 'CJ authentication failed' };
  }

  let enriched = 0;
  let skippedForTime = 0;

  for (const t of targets) {
    if (Date.now() > deadlineMs) {
      skippedForTime++;
      continue;
    }
    try {
      matches.set(t.id, await matchOneProduct(t.query, t.imageHash, token));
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

  if (match.method === 'image') {
    scoreDelta += 25;
    reasons.push(`supplier photo match — ${cogsLabel} COGS`);
  } else if (match.method === 'title-strong') {
    scoreDelta += 12;
    reasons.push(`sourceable at ${cogsLabel}`);
  } else {
    scoreDelta += 5;
    reasons.push(`possible supplier match (${cogsLabel})`);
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
