/* BRAND_FILTER stage — assign a Brand Risk score (0-100) to every
   advertiser (page_id) seen in this run.

   Spec's Part 12/13 signal weighting:
     STRONG (biggest lift):
       - branded packaging in imagery         (needs vision — Phase 7)
       - proprietary product family           (Phase 5)
       - verified social account              (skip in V1)
     MEDIUM:
       - domain_age >= 2 years                (RDAP — free)
       - large consistent catalog             (landing page: productLinks + nav)
       - long-term ad history                 (partial via ad longevity)
     WEAK — signals only, not proof:
       - >= 5K page_likes
       - long-running ad (>60d)
       - Shopify presence
       - custom (non-templated) design        (skip in V1)

   V1 formula lands in 0-100 as:
     start = 20 (neutral prior — "unknown until proven")
     + medium signals (each +10 to +18)
     + weak signals (each +3 to +8)
     - dropship signals (each -5 to -10; supplier-image reuse, generic name)

   Scores >= 60 → likely brand, downstream downgrades the product's
   opportunity score. <= 30 → likely generic dropship, treat as promising.
   30-60 → ambiguous, no adjustment.

   Cost: RDAP is free but rate-limited (~1 req/sec per registrar). Landing
   page fetch has a 24h cache. Stage is FREE to the budget but wall-clock
   bound by both.
*/

import { execute } from '@/lib/db';
import {
  ensureResearchSchema, getRun, type RunState,
} from '@/lib/research-runs-store';
import { record } from '@/lib/budget-manager';
import { domainAgeBatch, registrableDomain } from '@/lib/domain-age';
import { fetchLandingPage } from '@/lib/landing-page-fetch';
import { detectShopify, extractCatalogEvidence } from '@/lib/research/operator-signals';
import type { StageOutcome } from './dispatcher';

const STAGE: RunState = 'BRAND_FILTER';
const STAGE_DEADLINE_MS = 44_000;

/* Hard ceiling on advertisers processed per invocation. A run with a
   thin cluster gate can produce 500-1500 unique page_ids, and RDAP +
   landing-fetch per advertiser is O(seconds). We rank by ad_count DESC
   so the heaviest advertisers get graded first; the tail is left as
   `pending` for the next tick or skipped when the stage exhausts its
   deadline. */
const MAX_ADVERTISERS_PER_TICK = 40;

/* Per-advertiser summary the stage builds up. */
interface AdvertiserRow {
  page_id: string;
  page_name: string | null;
  page_likes: number;
  max_days_running: number;
  landing_domains: string[];
  ad_count: number;
}

export async function runBrandFilter(runId: number): Promise<StageOutcome> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);

  /* Gather per-advertiser rollups from normalized_ads. Skip advertisers
     already graded on this run (idempotent — re-invocations pick up where
     the previous tick left off) and skip ads without page_id. Ordered by
     ad_count DESC + capped so a huge scrape doesn't stall the pipeline. */
  const rollup = await execute(
    `SELECT na.page_id AS page_id,
            MAX(na.page_name) AS page_name,
            COUNT(*) AS ad_count,
            MAX(na.days_running) AS max_days_running,
            GROUP_CONCAT(DISTINCT na.landing_domain) AS landing_domains
       FROM normalized_ads na
  LEFT JOIN brand_assessments ba
         ON ba.advertiser_page_id = na.page_id AND ba.run_id = na.run_id
      WHERE na.run_id = ? AND na.page_id IS NOT NULL AND ba.id IS NULL
      GROUP BY na.page_id
   ORDER BY ad_count DESC
      LIMIT ?`,
    [runId, MAX_ADVERTISERS_PER_TICK],
  );

  const advertisers: AdvertiserRow[] = rollup.rows.map(r => ({
    page_id: String(r['page_id']),
    page_name: (r['page_name'] as string) ?? null,
    page_likes: 0, // filled below from any raw_ads payload that carried it
    ad_count: Number(r['ad_count']),
    max_days_running: Number(r['max_days_running'] ?? 0),
    landing_domains: String(r['landing_domains'] ?? '')
      .split(',')
      .map(d => d.trim())
      .filter(Boolean),
  }));

  if (advertisers.length === 0) {
    return { done: true, progress: { assessed: 0 }, costUsd: 0, note: 'no advertisers' };
  }

  /* Pull page_likes and any other advertiser-level fields the raw payload
     carries. Keeps the loop bound to O(unique advertisers), not O(ads). */
  await enrichPageLikes(runId, advertisers);

  /* Batch-resolve domain ages via RDAP — cheap when cached. */
  const allDomains = Array.from(new Set(advertisers.flatMap(a => a.landing_domains).map(registrableDomain).filter(Boolean)));
  const domainAges = await domainAgeBatch(allDomains, 30_000);

  /* Landing-page evidence per ADVERTISER — pick the most-repeated domain.
     Fetching every distinct domain is unnecessary; one representative
     page tells us whether it's a real catalog or a one-product page. */
  const deadline = Date.now() + STAGE_DEADLINE_MS;
  let landingsFetched = 0;
  let assessed = 0;
  let brandLike = 0;
  let dropshipLike = 0;

  for (const a of advertisers) {
    if (Date.now() > deadline) {
      return {
        done: false,
        progress: { assessed, brandLike, dropshipLike, landingsFetched, total: advertisers.length },
        costUsd: 0,
        note: 'deferred: wall-clock deadline',
      };
    }

    const primaryDomain = a.landing_domains[0];
    const primaryDomainReg = primaryDomain ? registrableDomain(primaryDomain) : '';
    const domainAgeDays = primaryDomainReg ? domainAges.get(primaryDomainReg) ?? null : null;

    /* Landing fetch — a "brand" tends to have a real navigation.
       If the domain is unreachable we don't hold it against them. */
    let shopify = false;
    let catalogLinks = 0;
    let navGroups = 0;
    if (primaryDomain) {
      const page = await fetchLandingPage(`https://${primaryDomain}`);
      if (page) {
        landingsFetched++;
        shopify = detectShopify(page.html);
        const ev = extractCatalogEvidence(page.html);
        catalogLinks = ev.productLinks;
        navGroups = ev.navGroups;
      }
    }

    const { risk, signals } = scoreBrandRisk({
      pageLikes: a.page_likes,
      maxDaysRunning: a.max_days_running,
      domainAgeDays,
      shopify,
      catalogLinks,
      navGroups,
      adCount: a.ad_count,
    });

    if (risk >= 60) brandLike++;
    else if (risk <= 30) dropshipLike++;

    /* Upsert advertiser row + brand assessment. UPSERT keeps the
       advertiser table cross-run stable — a page seen in three runs has
       one row that accumulates first_seen and gets its brand_risk
       refreshed on the latest signal. */
    await execute(
      `INSERT INTO advertisers (page_id, page_name, page_likes, first_seen, brand_risk, brand_signals_json)
       VALUES (?, ?, ?, datetime('now'), ?, ?)
       ON CONFLICT(page_id) DO UPDATE SET
         page_name = COALESCE(excluded.page_name, page_name),
         page_likes = MAX(page_likes, excluded.page_likes),
         brand_risk = excluded.brand_risk,
         brand_signals_json = excluded.brand_signals_json,
         updated_at = datetime('now')`,
      [a.page_id, a.page_name, a.page_likes, risk, JSON.stringify(signals)],
    );

    await execute(
      `INSERT INTO brand_assessments (advertiser_page_id, run_id, brand_risk, evidence_json)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(advertiser_page_id, run_id) DO UPDATE SET
         brand_risk = excluded.brand_risk,
         evidence_json = excluded.evidence_json,
         assessed_at = datetime('now')`,
      [a.page_id, runId, risk, JSON.stringify(signals)],
    );
    assessed++;
  }

  /* Log a $0 cost row so the run's activity trail shows the RDAP + fetch
     hits — useful when a slow stage is investigated later. */
  if (assessed > 0) {
    await record({
      runId, stage: STAGE, provider: 'other',
      action: 'brand-filter', units: assessed, unitCost: 0,
    });
  }

  /* Signal "not done" if we hit the per-tick cap AND there are more
     advertisers to process. Router re-invokes on next tick, and the
     LEFT JOIN gate above ensures we don't re-grade the same advertisers. */
  const remaining = await countUnassessed(runId);
  const done = remaining === 0;

  return {
    done,
    progress: { assessed, brandLike, dropshipLike, landingsFetched, remaining, cap: MAX_ADVERTISERS_PER_TICK },
    costUsd: 0,
    note: done ? undefined : `deferred: ${remaining} advertisers remaining`,
  };
}

async function countUnassessed(runId: number): Promise<number> {
  const r = await execute(
    `SELECT COUNT(DISTINCT na.page_id) AS ct
       FROM normalized_ads na
  LEFT JOIN brand_assessments ba
         ON ba.advertiser_page_id = na.page_id AND ba.run_id = na.run_id
      WHERE na.run_id = ? AND na.page_id IS NOT NULL AND ba.id IS NULL`,
    [runId],
  );
  return Number(r.rows[0]?.['ct'] ?? 0);
}

/* ─── Enrich ────────────────────────────────────────────────
   Reads page_likes out of raw_ads payloads. The Apify actor puts it at
   payload.snapshot.page_like_count OR payload.page_like_count depending
   on the ad, so try both. */

async function enrichPageLikes(runId: number, advertisers: AdvertiserRow[]): Promise<void> {
  if (advertisers.length === 0) return;
  const pageIds = advertisers.map(a => a.page_id);
  const placeholders = pageIds.map(() => '?').join(',');
  const res = await execute(
    `SELECT page_id, payload_json
       FROM raw_ads
      WHERE run_id = ? AND page_id IN (${placeholders})`,
    [runId, ...pageIds],
  );
  const likesByPage = new Map<string, number>();
  for (const row of res.rows) {
    const pageId = String(row['page_id']);
    let payload: Record<string, unknown> = {};
    try { payload = JSON.parse(row['payload_json'] as string); } catch { continue; }
    const snap = (payload['snapshot'] ?? {}) as Record<string, unknown>;
    const likes = Number(snap['page_like_count'] ?? payload['page_like_count'] ?? 0);
    if (Number.isFinite(likes) && likes > (likesByPage.get(pageId) ?? 0)) {
      likesByPage.set(pageId, likes);
    }
  }
  for (const a of advertisers) {
    a.page_likes = likesByPage.get(a.page_id) ?? 0;
  }

  /* Add the brand_assessments composite key if it doesn't exist — done
     lazily here so a prior run without this constraint still works. */
  try {
    await execute(
      `CREATE UNIQUE INDEX IF NOT EXISTS idx_brand_assess_uniq
         ON brand_assessments(advertiser_page_id, run_id)`,
    );
  } catch { /* index already exists */ }
}

/* ─── Scorer ────────────────────────────────────────────────
   Every signal contributes explicit +/- points. Kept as a plain list so
   the UI can render "why is this an 82 brand risk" as a bulleted trail. */

interface BrandInputs {
  pageLikes: number;
  maxDaysRunning: number;
  domainAgeDays: number | null;
  shopify: boolean;
  catalogLinks: number;
  navGroups: number;
  adCount: number;
}

interface SignalTrail {
  label: string;
  delta: number;
  strength: 'strong' | 'medium' | 'weak';
}

function scoreBrandRisk(i: BrandInputs): { risk: number; signals: SignalTrail[] } {
  const signals: SignalTrail[] = [];
  let risk = 20; // neutral prior; "unknown until proven"

  /* Medium signals — the reliable movers. */
  if (i.domainAgeDays !== null) {
    if (i.domainAgeDays >= 730 * 3) {           // >= 6 years
      risk += 18; signals.push({ label: `Domain age ${Math.round(i.domainAgeDays / 365)}y`, delta: +18, strength: 'medium' });
    } else if (i.domainAgeDays >= 730) {        // >= 2 years
      risk += 12; signals.push({ label: `Domain age ${Math.round(i.domainAgeDays / 365)}y`, delta: +12, strength: 'medium' });
    } else if (i.domainAgeDays <= 180) {        // <= 6 months
      risk -= 8;  signals.push({ label: `Domain age ${i.domainAgeDays}d (new)`, delta: -8, strength: 'medium' });
    }
  }
  if (i.catalogLinks >= 30) {
    risk += 15; signals.push({ label: `${i.catalogLinks} product links (catalog)`, delta: +15, strength: 'medium' });
  } else if (i.catalogLinks >= 10) {
    risk += 8;  signals.push({ label: `${i.catalogLinks} product links`, delta: +8, strength: 'medium' });
  } else if (i.catalogLinks <= 2) {
    risk -= 10; signals.push({ label: `${i.catalogLinks} product links (single-product page)`, delta: -10, strength: 'medium' });
  }

  /* Weak signals — informative but weight-capped. */
  if (i.pageLikes >= 100_000) { risk += 8; signals.push({ label: `${i.pageLikes.toLocaleString()} page likes`, delta: +8, strength: 'weak' }); }
  else if (i.pageLikes >= 10_000) { risk += 5; signals.push({ label: `${i.pageLikes.toLocaleString()} page likes`, delta: +5, strength: 'weak' }); }
  else if (i.pageLikes >= 5_000) { risk += 3; signals.push({ label: `${i.pageLikes.toLocaleString()} page likes`, delta: +3, strength: 'weak' }); }

  if (i.maxDaysRunning >= 180) { risk += 6; signals.push({ label: `Longest ad ${i.maxDaysRunning}d`, delta: +6, strength: 'weak' }); }
  else if (i.maxDaysRunning >= 60) { risk += 3; signals.push({ label: `Longest ad ${i.maxDaysRunning}d`, delta: +3, strength: 'weak' }); }

  if (i.navGroups >= 2) { risk += 4; signals.push({ label: `${i.navGroups} navigation groups`, delta: +4, strength: 'weak' }); }

  /* Dropship-shape signals — Shopify is NOT proof of dropshipping, so
     the delta is tiny and only fires when combined with a thin catalog. */
  if (i.shopify && i.catalogLinks <= 3) {
    risk -= 5; signals.push({ label: `Shopify single-product page`, delta: -5, strength: 'weak' });
  }

  risk = Math.max(0, Math.min(100, Math.round(risk)));
  return { risk, signals };
}
