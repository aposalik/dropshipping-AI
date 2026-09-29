/* LANDING_OBSERVE stage — pull ground-truth data off each canonical
   product's representative landing page.

   Reuses landing_page_cache filled by OPERATOR_RESOLUTION when possible.
   For cache misses (products whose landing wasn't touched during operator
   resolution, e.g. because the domain slipped past that stage's deadline),
   this stage fetches fresh — same helper, same cache, same rules.

   Why per-canonical, not per-ad?
     • Every ad in a cluster ultimately points at the same physical
       product; scraping every ad's landing would be pointless duplicated
       work.
     • Different sellers of the same product can price it differently, but
       the mentor rubric asks for A price to compute markup — the median
       or the representative page is fine at V1 fidelity.

   Representative page choice:
     1. The landing URL of the cluster's most-viewed ad (highest days_running).
     2. Fallback: any ad in the cluster with a landing URL.

   Stage cost: usually $0 (cache hits). Wall-clock is the constraint on
   cold cache: budget 40s for up to ~20 fetches at 8s each in parallel. */

import { execute } from '@/lib/db';
import {
  ensureResearchSchema, getRun, type RunState,
} from '@/lib/research-runs-store';
import { record } from '@/lib/budget-manager';
import { fetchLandingPage } from '@/lib/landing-page-fetch';
import { parseLanding } from '@/lib/research/landing-parse';
import { fetchShopifyProduct } from '@/lib/research/shopify-json';
import { isBlockedByDomain, isBlockedByPath, isBlockedByTitle } from './normalization';
import type { StageOutcome } from './dispatcher';

const STAGE: RunState = 'RISK_ANALYSIS'; // observation runs inside the risk stage in V1
const STAGE_DEADLINE_MS = 30_000;

/* Called by risk-analysis.ts BEFORE the LLM classifier so the classifier
   can read the extracted title/description. Also called on its own as a
   pipeline stage if we later split the two. */
export async function observeLandings(runId: number): Promise<StageOutcome> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);

  const targets = await pickRepresentatives(runId);
  if (targets.length === 0) {
    return { done: true, progress: { observed: 0 }, costUsd: 0, note: 'no landings to observe' };
  }

  const deadline = Date.now() + STAGE_DEADLINE_MS;
  let observed = 0;
  let priced = 0;
  let cacheHits = 0;
  let cacheMisses = 0;
  let unreachable = 0;
  let blockedPostRedirect = 0;

  for (const t of targets) {
    if (Date.now() > deadline) {
      return {
        done: false,
        progress: { observed, priced, cacheHits, cacheMisses, unreachable, total: targets.length },
        costUsd: 0,
        note: 'deferred: wall-clock',
      };
    }

    /* Fast path — try Shopify's /products/<handle>.json first. Direct
       structured data: title, vendor, product_type, variant prices,
       weight. Zero regex, zero LLM. Falls through to HTML parse when the
       URL isn't Shopify-shaped or the endpoint doesn't return JSON. */
    let obs = null as ReturnType<typeof parseLanding> | null;
    let pageStatus = 0;
    let landingUrl = t.landing_url;

    const shopify = await fetchShopifyProduct(t.landing_url);
    if (shopify) {
      /* Compose an "observation" from the Shopify JSON. Provenance is
         shopify-json = high trust. Signals default to conservative false;
         downstream risk classifier still reads product_type. */
      obs = {
        sellPrice: shopify.price,
        currency: shopify.currency,
        priceProvenance: 'shopify-json' as const,
        title: shopify.title,
        description: shopify.productType
          ? `${shopify.productType}${shopify.vendor ? ` by ${shopify.vendor}` : ''}`
          : (shopify.vendor ?? null),
        weightGrams: shopify.weightGrams,
        dimensions: null,
        signals: {
          mentionsBattery: false, mentionsLiquid: false, mentionsMedical: false,
          mentionsElectrical: false, mentionsEdibleConsumable: false,
          mentionsCounterfeitTrademark: false,
        },
      };
      pageStatus = 200;
      if (shopify.price !== null) priced++;
    } else {
      /* Slow path — fetch HTML, parse. */
      const page = await fetchLandingPage(t.landing_url);
      if (!page) {
        unreachable++;
        await execute(
          `INSERT INTO product_landing_observations
             (canonical_product_id, landing_url, price_provenance, page_status, signals_json)
           VALUES (?, ?, 'none', 0, '{}')
           ON CONFLICT(canonical_product_id) DO UPDATE SET
             landing_url = excluded.landing_url,
             page_status = 0,
             observed_at = datetime('now')`,
          [t.canon_id, t.landing_url],
        );
        continue;
      }
      if (page.fromCache) cacheHits++; else cacheMisses++;

      /* Post-redirect blocklist recheck (reviewer's #1 priority).
         The ad may have advertised a Shopify link that redirects to
         apps.apple.com, a link-in-bio, or a lawsuit leadgen. Filter
         at ingest missed those because the resolved URL only appears
         AFTER the fetch. Also catch 4xx status pages that snuck
         through as "response OK but bot-check body". */
      const finalDomain = extractDomain(page.url);
      const observedTitleQuick = extractTitleQuick(page.html);
      if (
        page.status >= 400
        || isBlockedByDomain(finalDomain)
        || isBlockedByPath(page.url)
        || isBlockedByTitle(observedTitleQuick)
      ) {
        blockedPostRedirect++;
        /* Drop from shortlist so downstream stages skip it. Row stays
           in the DB with a marker so the funnel counter is honest. */
        await execute(
          `UPDATE canonical_products SET shortlist_rank = NULL WHERE id = ?`,
          [t.canon_id],
        );
        await execute(
          `INSERT INTO product_landing_observations
             (canonical_product_id, landing_url, price_provenance, page_status, signals_json)
           VALUES (?, ?, 'none', ?, ?)
           ON CONFLICT(canonical_product_id) DO UPDATE SET
             landing_url = excluded.landing_url,
             page_status = excluded.page_status,
             signals_json = excluded.signals_json,
             observed_at = datetime('now')`,
          [t.canon_id, page.url, page.status, JSON.stringify({ blocked_post_redirect: true })],
        );
        continue;
      }

      obs = parseLanding(page.html);
      pageStatus = page.status;
      landingUrl = page.url;
      if (obs.sellPrice !== null) priced++;
    }
    if (!obs) continue;

    await execute(
      `INSERT INTO product_landing_observations
         (canonical_product_id, landing_url, observed_sell_price, price_currency,
          price_provenance, title, description, weight_grams, dimensions_json,
          signals_json, page_status)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
       ON CONFLICT(canonical_product_id) DO UPDATE SET
         landing_url = excluded.landing_url,
         observed_sell_price = excluded.observed_sell_price,
         price_currency = excluded.price_currency,
         price_provenance = excluded.price_provenance,
         title = excluded.title,
         description = excluded.description,
         weight_grams = excluded.weight_grams,
         dimensions_json = excluded.dimensions_json,
         signals_json = excluded.signals_json,
         page_status = excluded.page_status,
         observed_at = datetime('now')`,
      [
        t.canon_id, landingUrl,
        obs.sellPrice, obs.currency, obs.priceProvenance,
        obs.title, obs.description,
        obs.weightGrams,
        obs.dimensions ? JSON.stringify(obs.dimensions) : null,
        JSON.stringify(obs.signals),
        pageStatus,
      ],
    );
    observed++;
  }

  await record({
    runId, stage: STAGE, provider: 'other',
    action: 'landing-observe', units: observed, unitCost: 0,
  });

  return {
    done: true,
    progress: {
      observed, priced, cacheHits, cacheMisses, unreachable,
      blockedPostRedirect, total: targets.length,
    },
    costUsd: 0,
  };
}

/* Tiny inline utilities — kept here to avoid pulling landing-parse's
   full JSON-LD parser just to grab a title for a blocklist check. */
function extractTitleQuick(html: string): string {
  const og = html.match(/<meta[^>]+property=["']og:title["'][^>]+content=["']([^"']+)/i);
  if (og) return og[1].trim();
  const t = html.match(/<title[^>]*>([^<]+)</i);
  return t ? t[1].trim() : '';
}
function extractDomain(url: string): string {
  try { return new URL(url).hostname.replace(/^www\./, ''); } catch { return ''; }
}

/* ─── Representative pick ───────────────────────────────── */

interface Target {
  canon_id: number;
  landing_url: string;
}

async function pickRepresentatives(runId: number): Promise<Target[]> {
  /* Only shortlisted canonicals get landing-observed. A wide-scrape run
     can produce 300+ canonicals; observing every one blocks the pipeline
     for an hour for products that won't score anyway. */
  const rows = await execute(
    `SELECT cp.id AS canon_id,
            (SELECT na.landing_url
               FROM normalized_ads na
              WHERE na.canonical_product_id = cp.id
                AND na.landing_url IS NOT NULL
                AND na.landing_url != ''
              ORDER BY na.days_running DESC, na.id ASC
              LIMIT 1) AS landing_url
       FROM canonical_products cp
      WHERE cp.run_id = ? AND cp.shortlist_rank IS NOT NULL
   ORDER BY cp.shortlist_rank ASC`,
    [runId],
  );

  return rows.rows
    .map(r => ({
      canon_id: Number(r['canon_id']),
      landing_url: String(r['landing_url'] ?? ''),
    }))
    .filter(t => t.landing_url);
}
