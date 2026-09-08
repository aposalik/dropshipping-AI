import {
  hashWithCache, hammingDistance, promisePool, SAME_CREATIVE_DISTANCE,
} from '@/lib/image-hash';
import { rawContentTokens, tokenOverlapSet, sharesDistinctiveTokenSet } from '@/lib/product-text';
import { getTrendCached, TREND_FLOOR, type TrendResult, type TrendDirection } from '@/lib/trends';
import { localizeQueries, isFallbackTerm, NATIVE_ENGLISH } from '@/lib/localize';
import { presenceViaApify, USD_PER_AD } from '@/lib/ad-sources/apify';
import { buildAdLibraryUrl, type CountryCode, type RawAd } from '@/lib/ad-sources/types';

/* ═══════════════════════════════════════════════════════════════
   MARKET GAP SCANNER

   Answers: "this product sells in the US — which country should we
   sell it in?"

   ── The decision that shapes everything here ───────────────────
   Absence of ads is AMBIGUOUS. Zero ads in Germany means either

     (a) nobody found it yet          → the opportunity, or
     (b) it was tried and it failed   → a trap

   and ad data alone cannot tell them apart. So the verdict is never
   driven by ad count alone: it is ad SUPPLY crossed with search
   DEMAND, then multiplied by whether the country is actually a
   viable place to ship to.

   Locked as decision A, scoped (PLAN §0):
     0 ads + no demand  → SKIP  (dead market)
     0 ads + demand     → GO    (virgin market)
   ═══════════════════════════════════════════════════════════════ */

export const GAP_REQUIRES_DEMAND = true;

/* Upper edge of the "early" band. Above it the market is contested
   enough that a new entrant is fighting on ad spend rather than on
   discovery, which is a different (and worse) business. */
export const EARLY_MAX = 8;

/* The gap check only asks "does this exist here", which needs far
   fewer ads than discovery. At $0.00075/ad this is ~$0.045 per
   product-country against the $0.75 a 1000-ad discovery pass costs. */
export const ADS_PER_GAP_CHECK = 60;

export const TARGET_COUNTRIES: CountryCode[] = ['US', 'GB', 'DE', 'FR', 'AU', 'CA'];

/* ─── Country feasibility ────────────────────────────────────────
   Gap score alone will happily recommend a market that is legally or
   logistically impossible. Applied LAST, and every deduction is
   surfaced in reasons[] so a low score is explainable rather than
   mysterious.
   ─────────────────────────────────────────────────────────────── */
export const FEASIBILITY: Record<CountryCode, { factor: number; note?: string }> = {
  US: { factor: 1.00 },
  GB: { factor: 0.95, note: 'Post-Brexit customs paperwork' },
  CA: { factor: 0.90, note: 'Smaller market volume' },
  AU: { factor: 0.85, note: 'Long shipping times from CN' },
  DE: { factor: 0.75, note: 'GPSR: EU Responsible Person required per product' },
  FR: { factor: 0.75, note: 'GPSR + French-language returns handling' },
};

/* Markets where GPSR applies. Surfaced as a hard badge in the UI —
   this is a legal precondition, not a cost to trade off. */
export const GPSR_COUNTRIES: CountryCode[] = ['DE', 'FR'];

export type Verdict = 'go' | 'early' | 'saturated' | 'skip' | 'unknown';
export type Confidence = 'high' | 'medium' | 'low';

export interface CountryVerdict {
  country: CountryCode;
  adCount: number | null;
  distinctAdvertisers: number | null;
  imageMatches: number;
  trendIndex: number | null;
  trendDirection: TrendDirection | null;
  feasibility: number;
  score: number | null;
  /* Null for `unknown`/`skip` — those never reach the composite. */
  opportunity?: OpportunityParts | null;
  verdict: Verdict;
  confidence: Confidence;
  reasons: string[];
  gpsr: boolean;
  adLibraryUrl: string;
  queriesUsed: string[];
}

export interface MarketScan {
  scannedAt: string;
  sourceCountry: CountryCode;
  productName: string;
  best: CountryCode | null;
  verdicts: CountryVerdict[];
  cost: { apifyAds: number; apifyUsd: number };
}

export interface ScanTarget {
  /* Short brand-stripped noun, e.g. "posture corrector". The existing
     scraper already computes this as MetaProduct.productQuery. */
  query: string;
  /* Display name, used only for reporting. */
  name: string;
  /* dHash of the source creative. The language-independent half of
     presence detection — null just means we lean on text alone. */
  imageHash: string | null;
}

/* ═══════════════════════════════════════════════════════════════
   PRESENCE DETECTION
   ═══════════════════════════════════════════════════════════════ */

/**
 * How many of the ads returned for a country actually correspond to
 * THIS product.
 *
 * Raw hit count is not usable: a search for "posture corrector" in
 * Germany returns back braces, office chairs and physio courses. Two
 * independent matchers, and the max wins:
 *
 *   text  — token overlap against the localized query, gated on a
 *           distinctive (non-generic) shared token so that "support"
 *           or "pro" alone cannot match.
 *   image — dHash within SAME_CREATIVE_DISTANCE of the source
 *           creative. This is the strong one: a rewritten German
 *           caption still ships the same product photo, so an image
 *           match is proof of presence that translation can miss.
 */
async function countMatchingAds(
  ads: RawAd[], target: ScanTarget, localizedTerms: string[],
): Promise<{ textMatches: number; imageMatches: number; advertisers: number }> {
  /* rawContentTokens on BOTH sides: ad bodies arrive with punctuation
     and emoji, and comparing a whitespace-split query against a
     punctuation-stripped body silently drops every token that happens
     to end in a comma. The two tokenizers must never be mixed across a
     single comparison. */
  const queryTokens = rawContentTokens([target.query, ...localizedTerms].join(' '));
  const advertisers = new Set<string>();

  let textMatches = 0;
  const imageCandidates: string[] = [];

  for (const ad of ads) {
    const snapshot = (ad.snapshot ?? {}) as Record<string, unknown>;
    const bodyObj = snapshot.body as Record<string, string> | string | undefined;
    const bodyText = typeof bodyObj === 'string' ? bodyObj : (bodyObj?.text ?? '');
    const title = String(snapshot.link_title ?? snapshot.title ?? '');

    const adTokens = rawContentTokens(`${title} ${bodyText}`);
    if (
      tokenOverlapSet(queryTokens, adTokens) >= 0.35
      && sharesDistinctiveTokenSet(queryTokens, adTokens)
    ) {
      textMatches++;
      const who = String(ad.page_id || ad.page_name || '');
      if (who) advertisers.add(who);
    }

    if (target.imageHash) {
      const images = snapshot.images as { original_image_url?: string; resized_image_url?: string }[] | undefined;
      const url = images?.[0]?.resized_image_url || images?.[0]?.original_image_url || '';
      if (url) imageCandidates.push(url);
    }
  }

  let imageMatches = 0;
  if (target.imageHash && imageCandidates.length) {
    /* Cap the hashing work: this runs per country per product, and
       every uncached hash is an image download. 40 is enough to
       establish presence — we need "any", not a census. */
    const src = target.imageHash;
    await promisePool(imageCandidates.slice(0, 40), 10, async (url) => {
      const h = await hashWithCache(url);
      if (h && hammingDistance(h, src) <= SAME_CREATIVE_DISTANCE) imageMatches++;
    });
  }

  return { textMatches, imageMatches, advertisers: advertisers.size };
}

/* ═══════════════════════════════════════════════════════════════
   SCORING
   ═══════════════════════════════════════════════════════════════ */

/* ─── The opportunity composite ──────────────────────────────────
   The first version scored on ad COUNT and nothing else, then nudged
   it for trend direction. Two consequences, both of which showed up in
   real use as "it keeps recommending saturated countries":

     • A crowded market with a good feasibility factor (US 1.00 x 30 =
       30) could out-score a clean early market with a bad one
       (FR 0.75 x 70 = 52 — fine here, but DE/FR + declining trend
       lands at 37, and against a US 30 the gap is one nudge wide).
     • Nothing distinguished "40 ads from 2 advertisers" (one incumbent
       spraying budget — beatable) from "40 ads from 30 advertisers"
       (a commodity race — not beatable). Both scored 30.

   So the score is now four measured dimensions, weighted, multiplied by
   feasibility LAST. The dimensions answer the five things asked for:
   strong demand, product/ad performance, manageable competition, low
   saturation, and room to actually enter.

   Every part is "higher is better" so the composite reads in one
   direction, and each is surfaced in the UI — a recommendation you
   cannot interrogate is a guess with a number on it.
   ─────────────────────────────────────────────────────────────── */

export interface OpportunityParts {
  /** Search interest: is anyone looking for this here? */
  demand: number;
  /** How few competing ads are running. */
  competition: number;
  /** How few INDEPENDENT sellers hold the market. */
  saturation: number;
  /** Whether the winning creative is already running here. */
  headroom: number;
}

const WEIGHTS = { demand: 0.35, competition: 0.30, saturation: 0.20, headroom: 0.15 };

/** Search demand, 0-100. Trends already returns a 0-100 relative index;
 *  direction is a modifier because a rising 40 is a better bet than a
 *  flat 60 that has already peaked. */
function demandPart(trend: TrendResult | null): number {
  if (!trend) return 40;   // unknown ≠ zero; a neutral prior, and confidence drops to 'low' anyway
  let d = Math.max(0, Math.min(100, trend.index));
  if (trend.direction === 'rising') d = Math.min(100, d + 15);
  if (trend.direction === 'declining') d = Math.max(0, d - 25);
  return d;
}

/** Competing ad supply, inverted. Fully open market = 100. */
function competitionPart(adCount: number): number {
  if (adCount === 0) return 100;
  if (adCount <= EARLY_MAX) return 85 - (adCount - 1) * 3;      // 85 → 64
  return Math.max(5, 60 - (adCount - EARLY_MAX) * 1.5);          // 60 → 5
}

/** Independent sellers, inverted. This is the part that separates
 *  "one incumbent outspending everyone" from "a commodity everybody
 *  already sells" — the same ad count, opposite businesses. */
function saturationPart(advertisers: number | null, adCount: number): number {
  if (adCount === 0) return 100;
  if (advertisers === null) return 55;    // measured ads but unmeasured sellers: neutral, not free
  if (advertisers <= 1) return 85;
  if (advertisers <= 3) return 70;
  return Math.max(5, 100 - advertisers * 8);
}

/** Creative headroom. An image match means the exact winning creative
 *  is ALREADY running there, so entering means being the copy of a copy
 *  — the worst position in a market that otherwise looks open. */
function headroomPart(imageMatches: number): number {
  if (imageMatches <= 0) return 100;
  return Math.max(20, 100 - imageMatches * 15);
}

export function scoreCountry(v: {
  adCount: number | null;
  trend: TrendResult | null;
  feasibility: number;
  distinctAdvertisers?: number | null;
  imageMatches?: number;
}): { score: number | null; verdict: Verdict; parts: OpportunityParts | null } {
  /* A failed lookup is not an empty market. Never let it score. */
  if (v.adCount === null) return { score: null, verdict: 'unknown', parts: null };

  const demandKnown = v.trend !== null;
  const hasDemand = demandKnown && v.trend!.index >= TREND_FLOOR;

  if (v.adCount === 0 && GAP_REQUIRES_DEMAND && !hasDemand) {
    /* Measured absence of demand ⇒ dead market. Unmeasured demand ⇒
       we simply do not know, and an empty ad field on its own is not
       evidence of anything. Unchanged: this gate runs BEFORE the
       composite, because no weighting should be able to talk a market
       with proven zero demand back into a recommendation. */
    return demandKnown
      ? { score: 10, verdict: 'skip', parts: null }
      : { score: null, verdict: 'unknown', parts: null };
  }

  /* Verdict bands stay keyed to ad count — they are the vocabulary the
     UI and the user already share. What changed is that the band no
     longer IS the score, it only labels it. */
  let verdict: Verdict;
  if (v.adCount === 0)              verdict = 'go';
  else if (v.adCount <= EARLY_MAX)  verdict = 'early';
  else                              verdict = 'saturated';

  const parts: OpportunityParts = {
    demand: Math.round(demandPart(v.trend)),
    competition: Math.round(competitionPart(v.adCount)),
    saturation: Math.round(saturationPart(v.distinctAdvertisers ?? null, v.adCount)),
    headroom: Math.round(headroomPart(v.imageMatches ?? 0)),
  };

  const composite =
      parts.demand * WEIGHTS.demand
    + parts.competition * WEIGHTS.competition
    + parts.saturation * WEIGHTS.saturation
    + parts.headroom * WEIGHTS.headroom;

  /* Feasibility multiplies at the very end, so a legally awkward market
     is penalised proportionally rather than being knocked out — GPSR is
     a cost, not a disqualification. */
  const score = Math.max(0, Math.min(100, Math.round(composite * v.feasibility)));
  return { score, verdict, parts };
}

/* Recommendation order. Tier beats score, always: an `early` market can
   never lose to a `saturated` one on points, which is precisely the
   complaint the composite alone would not have fixed — a US saturated
   market with strong demand can out-point a French early one, and
   "highest score wins" would then hand back the saturated country. */
const VERDICT_TIER: Record<Verdict, number> = {
  go: 0, early: 1, saturated: 2, skip: 3, unknown: 4,
};

/* ═══════════════════════════════════════════════════════════════
   ORCHESTRATION
   ═══════════════════════════════════════════════════════════════ */

/**
 * ONE product against ONE country. This is the atomic unit of the whole
 * feature, and it is a separate export for a structural reason, not for
 * tidiness:
 *
 *   • Vercel Hobby caps a function at 60s. One country is an Apify run
 *     (polled up to 40s) plus a Trends call — that fits. Five countries
 *     in one request does not, and would time out halfway with nothing
 *     written.
 *   • The nightly tick state machine needs exactly one bounded step per
 *     invocation (PLAN §4.2). That step is this function.
 *
 * So the manual button loops on the CLIENT, one request per country,
 * and the cron loops across ticks. Both call this.
 *
 * `terms` is passed in rather than resolved here so a batch caller
 * localizes once for the whole night instead of once per country.
 */
export async function scanCountry(
  target: ScanTarget,
  country: CountryCode,
  terms: string[] = [target.query],
): Promise<{ verdict: CountryVerdict; apifyAds: number }> {
  const reasons: string[] = [];
  const feas = FEASIBILITY[country];
  let apifyAds = 0;

  /* ── supply ── */
  const presence = await presenceViaApify({
    queries: terms, country, maxAds: ADS_PER_GAP_CHECK,
  });

  let adCount: number | null = null;
  let advertisers: number | null = null;
  let imageMatches = 0;

  if (presence.adCount === null) {
    reasons.push(`Ad lookup failed: ${presence.error ?? 'unknown error'}`);
  } else {
    /* Billed on ads RETURNED, not on ads matched — cost tracks the raw
       count even when none of them turn out to be this product. */
    apifyAds = presence.adCount;
    const m = await countMatchingAds(presence.rawAds ?? [], target, terms);
    imageMatches = m.imageMatches;
    /* Either matcher establishes presence; the stronger wins. */
    adCount = Math.max(m.textMatches, m.imageMatches);
    advertisers = m.advertisers;

    if (imageMatches > 0 && m.textMatches === 0) {
      reasons.push(`Same creative found (${imageMatches}) despite no text match — product IS present`);
    }
  }

  /* ── demand ── */
  const trend = await getTrendCached(target.query, country);
  if (!trend) reasons.push('Demand unknown — Trends lookup failed');

  /* ── verdict ──
     `advertisers` and `imageMatches` were already measured above and
     were being thrown away before the scorer saw them; they are the
     saturation and headroom dimensions. */
  const { score, verdict, parts } = scoreCountry({
    adCount, trend, feasibility: feas.factor,
    distinctAdvertisers: advertisers, imageMatches,
  });

  /* ── confidence ──
     A clean GO on an untranslated query is the classic false gap, so a
     fallback term can never produce high confidence. */
  const usedFallback = isFallbackTerm(target.query, terms);
  let confidence: Confidence = 'high';
  if (adCount === null || !trend) confidence = 'low';
  else if (usedFallback && !NATIVE_ENGLISH.includes(country)) {
    confidence = 'medium';
    reasons.push('Query not localized — an empty result may be a language artefact');
  }

  if (adCount === 0 && trend && trend.index >= TREND_FLOOR) {
    reasons.push(`No competing ads, demand index ${trend.index} (${trend.direction})`);
  }
  if (adCount === 0 && trend && trend.index < TREND_FLOOR) {
    reasons.push(`No ads AND no search demand (index ${trend.index}) — dead market, not a gap`);
  }
  if (adCount !== null && adCount > 0) {
    reasons.push(`${adCount} competing ad${adCount === 1 ? '' : 's'}`
      + (advertisers ? ` from ${advertisers} advertiser${advertisers === 1 ? '' : 's'}` : ''));
  }
  /* Concentration is the difference between "one incumbent" and "a
     commodity". Say it explicitly — it is the least obvious of the four
     dimensions and the one that most often flips a decision. */
  if (adCount !== null && adCount > EARLY_MAX && advertisers !== null && advertisers <= 2) {
    reasons.push(`Busy but concentrated — ${advertisers} advertiser${advertisers === 1 ? '' : 's'} hold${advertisers === 1 ? 's' : ''} the market`);
  }
  if (imageMatches > 0) {
    reasons.push(`Winning creative already running here (${imageMatches} match${imageMatches === 1 ? '' : 'es'}) — little angle headroom`);
  }
  if (feas.note) reasons.push(feas.note);

  return {
    apifyAds,
    verdict: {
      country,
      adCount,
      distinctAdvertisers: advertisers,
      imageMatches,
      trendIndex: trend?.index ?? null,
      trendDirection: trend?.direction ?? null,
      feasibility: feas.factor,
      score,
      opportunity: parts,
      verdict,
      confidence,
      reasons,
      gpsr: GPSR_COUNTRIES.includes(country),
      adLibraryUrl: buildAdLibraryUrl(terms[0], country),
      queriesUsed: terms,
    },
  };
}

/**
 * All countries, sequentially. Use ONLY where there is no 60s ceiling —
 * a local script or a background worker. Sequential (not parallel)
 * because Trends 429s hard under concurrency; the fix for slowness is
 * to call scanCountry per tick, not to fan out here.
 */
export async function scanProduct(
  target: ScanTarget,
  sourceCountry: CountryCode = 'US',
  countries: CountryCode[] = TARGET_COUNTRIES,
): Promise<MarketScan> {
  const targets = countries.filter(c => c !== sourceCountry);
  const localized = await localizeQueries([target.query], targets);
  const byCountry = localized[target.query.toLowerCase().trim()] ?? {};

  const verdicts: CountryVerdict[] = [];
  let apifyAds = 0;

  for (const country of targets) {
    const r = await scanCountry(target, country, byCountry[country] ?? [target.query]);
    verdicts.push(r.verdict);
    apifyAds += r.apifyAds;
  }

  return buildScan(target, sourceCountry, verdicts, apifyAds);
}

/** Assemble a MarketScan from verdicts gathered however the caller got
 *  them — one request per country, one tick per country, or all at once. */
export function buildScan(
  target: Pick<ScanTarget, 'name'>,
  sourceCountry: CountryCode,
  verdicts: CountryVerdict[],
  apifyAds: number,
): MarketScan {
  /* Best = the best OPPORTUNITY, not the highest number. `unknown` is
     never eligible, no matter how it sorts — that is the whole point of
     keeping its score null rather than 0. `skip` is excluded too: a
     measured dead market is a real answer, but never a recommendation.

     Tier first, score second. Without the tier, a high-demand saturated
     market outranks a quiet early one on points and the feature hands
     back exactly the crowded country the user is trying to avoid. */
  const ranked = verdicts
    .filter(v => v.score !== null && v.verdict !== 'unknown' && v.verdict !== 'skip')
    .sort((a, b) =>
      (VERDICT_TIER[a.verdict] - VERDICT_TIER[b.verdict]) || ((b.score ?? 0) - (a.score ?? 0)));

  return {
    scannedAt: new Date().toISOString(),
    sourceCountry,
    productName: target.name,
    best: ranked[0]?.country ?? null,
    verdicts,
    cost: { apifyAds, apifyUsd: Number((apifyAds * USD_PER_AD).toFixed(4)) },
  };
}

/** Compact label for the results-table column. */
export function bestMarketLabel(scan: MarketScan | null): string {
  if (!scan) return '—';
  if (!scan.best) {
    return scan.verdicts.every(v => v.verdict === 'unknown') ? 'unknown' : 'none';
  }
  const v = scan.verdicts.find(x => x.country === scan.best)!;
  return `${scan.best} ${v.verdict.toUpperCase()}`;
}
