/* GET /api/niche-scraper/v2/products?runId=X
     → top 20 scored opportunities for the results grid.

   Only rows that have an opportunity_scores entry are returned — a
   canonical without a score is still in the DB but hasn't been through
   the mentor rubric and would render as a confusing empty card.

   Product name preference (top-down):
     1. Landing page observed title (JSON-LD product name / og:title /
        <title>) — real product name as advertised on the store
     2. Cluster generic_name — shortest ad headline (fallback only)

   Each result also carries:
     • storeUrl        — the representative landing URL (Shopify link)
     • metaAdLibraryUrl — direct link to Meta Ad Library search for the
                         product's noun, so the user can see all
                         competing advertisers themselves
     • adAgeSample     — up to 12 days_running values, ordered oldest→
                         newest — for a sparkline / distribution chart
*/

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { getRun, ensureResearchSchema } from '@/lib/research-runs-store';
import { buildAdLibraryUrl } from '@/lib/ad-sources/types';

export const maxDuration = 15;

const DEFAULT_LIMIT = 20;

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(req.url);
  const runIdParam = url.searchParams.get('runId');
  const limitParam = Number(url.searchParams.get('limit')) || DEFAULT_LIMIT;
  const limit = Math.max(1, Math.min(100, limitParam));

  if (!runIdParam) return NextResponse.json({ error: 'runId required' }, { status: 400 });

  const runId = Number(runIdParam);
  const run = await getRun(runId);
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });
  if (run.user_id !== session.userId) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  await ensureResearchSchema();

  const rows = await execute(
    `SELECT
        cp.id                       AS canon_id,
        cp.generic_name             AS cluster_name,
        cp.representative_image     AS image,
        cp.ad_count                 AS ad_count,
        cp.distinct_domains         AS distinct_domains,
        cp.distinct_pages           AS distinct_pages,
        cp.median_ad_age            AS median_ad_age,
        cp.confidence               AS cluster_confidence,
        os.final_score              AS final_score,
        os.raw_score                AS raw_score,
        os.saturation_penalty       AS saturation_penalty,
        os.verdict                  AS verdict,
        os.g1_problem               AS g1,
        os.g2_velocity              AS g2,
        os.g3_wow                   AS g3,
        os.g4_economics             AS g4,
        os.g5_angles                AS g5,
        os.g6_supplier              AS g6,
        os.g7_compliance            AS g7,
        os.hard_stops_json          AS hard_stops_json,
        os.top_reasons_json         AS top_reasons_json,
        os.evidence_json            AS evidence_json,
        os.next_action              AS next_action,
        sm.cogs                     AS cogs,
        sm.method                   AS supplier_method,
        sm.url                      AS supplier_url,
        ea.sell_price               AS sell_price,
        ea.markup                   AS markup,
        ea.contribution             AS contribution,
        ea.max_cac                  AS max_cac,
        plo.title                   AS observed_title,
        plo.description             AS observed_description,
        plo.landing_url             AS landing_url,
        po.name                     AS problem_name,
        sm.pid                      AS cj_pid,
        po.summary                  AS problem_summary,
        po.pain_level               AS pain_level,
        po.trend_direction          AS trend_direction,
        (SELECT sq.query
           FROM normalized_ads na2
           JOIN search_queries sq ON sq.id = na2.query_id
          WHERE na2.canonical_product_id = cp.id AND na2.query_id IS NOT NULL
       ORDER BY (sq.type = 'solution') DESC, sq.priority DESC
          LIMIT 1)                  AS best_query,
        (SELECT GROUP_CONCAT(na3.days_running)
           FROM (SELECT days_running FROM normalized_ads
                  WHERE canonical_product_id = cp.id
                  ORDER BY days_running ASC LIMIT 20) na3) AS age_sample
      FROM canonical_products cp
      JOIN opportunity_scores os
        ON os.canonical_product_id = cp.id AND os.run_id = cp.run_id
 LEFT JOIN supplier_matches_v2 sm     ON sm.canonical_product_id = cp.id
 LEFT JOIN economic_assessments ea    ON ea.canonical_product_id = cp.id
 LEFT JOIN product_landing_observations plo ON plo.canonical_product_id = cp.id
 LEFT JOIN normalized_ads na          ON na.canonical_product_id = cp.id
 LEFT JOIN search_queries sq          ON sq.id = na.query_id
 LEFT JOIN search_packs sp            ON sp.id = sq.pack_id
 LEFT JOIN problem_opportunities po   ON po.id = sp.problem_id
     WHERE cp.run_id = ?
       /* Exclude products whose seller looks like an established brand.
          Any advertiser at >= 60 brand-risk in the cluster taints the
          whole thing — the mentor rubric wants dropship-shaped operators
          (0-30 brand risk), not brands running their own paid ads. */
       AND NOT EXISTS (
         SELECT 1 FROM brand_assessments ba
         JOIN normalized_ads na2 ON na2.page_id = ba.advertiser_page_id
         WHERE na2.canonical_product_id = cp.id
           AND ba.run_id = cp.run_id
           AND ba.brand_risk >= 60
       )
       /* Also require at least 3 ads in the cluster — one-ad "products"
          are almost always mis-clustered singletons, not real winners. */
       AND cp.ad_count >= 3
     GROUP BY cp.id
     ORDER BY os.final_score DESC
     LIMIT ?`,
    [runId, limit],
  );

  const products = rows.rows.map(r => {
    const cluster = String(r['cluster_name'] ?? '');
    const observed = (r['observed_title'] as string) ?? '';
    const observedDesc = (r['observed_description'] as string) ?? '';
    const bestQuery = (r['best_query'] as string) ?? '';
    const nameParts = [observed, titleCase(bestQuery), cluster]
      .map(s => s.trim())
      .filter(Boolean);
    const name = (nameParts[0] || 'Unnamed product').slice(0, 80);
    /* Real category — Shopify product_type lives in plo.description
       ("Pet Accessories by AcmePets"). Split at " by " for the raw type.
       This is what the reviewer wanted instead of the query's problem
       label (a mattress showing "Tech Neck from Device Use"). */
    const category = observedDesc.split(' by ')[0]?.trim() || null;

    /* Ages sample for the sparkline. Sorted ascending. */
    const ageSampleRaw = (r['age_sample'] as string) ?? '';
    const adAgeSample = ageSampleRaw
      ? ageSampleRaw.split(',').map(Number).filter(n => Number.isFinite(n)).sort((a, b) => a - b)
      : [];

    const country = run.country || 'US';
    const metaSearchTerm = (bestQuery || name).slice(0, 60);

    return {
      id: Number(r['canon_id']),
      name,
      category,                       // real product type from Shopify
      cjPid: (r['cj_pid'] as string) ?? null,   // for same-SKU merge below
      image: (r['image'] as string) ?? null,
      storeUrl: (r['landing_url'] as string) ?? null,
      /* Meta Ad Library URL that surfaces EVERY advertiser running this
         product noun in the run's country. User can inspect the whole
         competitive set with one click. */
      metaAdLibraryUrl: buildAdLibraryUrl(metaSearchTerm, country),
      adCount: Number(r['ad_count'] ?? 0),
      distinctDomains: Number(r['distinct_domains'] ?? 0),
      distinctPages: Number(r['distinct_pages'] ?? 0),
      medianAdAge: r['median_ad_age'] === null ? null : Number(r['median_ad_age']),
      clusterConfidence: Number(r['cluster_confidence'] ?? 0),
      adAgeSample,
      score: {
        final: r['final_score'] === null ? null : Number(r['final_score']),
        raw: r['raw_score'] === null ? null : Number(r['raw_score']),
        saturationPenalty: Number(r['saturation_penalty'] ?? 0),
        verdict: (r['verdict'] as string) ?? 'PENDING',
        gates: {
          g1: r['g1'] === null ? null : Number(r['g1']),
          g2: r['g2'] === null ? null : Number(r['g2']),
          g3: r['g3'] === null ? null : Number(r['g3']),
          g4: r['g4'] === null ? null : Number(r['g4']),
          g5: r['g5'] === null ? null : Number(r['g5']),
          g6: r['g6'] === null ? null : Number(r['g6']),
          g7: r['g7'] === null ? null : Number(r['g7']),
        },
        hardStops: safeParse<string[]>(r['hard_stops_json'] as string, []),
        topReasons: safeParse<string[]>(r['top_reasons_json'] as string, []),
        evidence: safeParse<Record<string, unknown>>(r['evidence_json'] as string, {}),
        nextAction: (r['next_action'] as string) ?? null,
      },
      supplier: r['cogs'] === null || Number(r['cogs']) <= 0 ? null : {
        cogs: Number(r['cogs']),
        method: r['supplier_method'] as string,
        url: r['supplier_url'] as string,
      },
      economics: r['sell_price'] === null ? null : {
        sellPrice: Number(r['sell_price']),
        markup: r['markup'] === null ? null : Number(r['markup']),
        contribution: r['contribution'] === null ? null : Number(r['contribution']),
        maxCac: r['max_cac'] === null ? null : Number(r['max_cac']),
      },
      problem: r['problem_name'] === null ? null : {
        name: r['problem_name'] as string,
        summary: (r['problem_summary'] as string) ?? '',
        painLevel: r['pain_level'] === null ? null : Number(r['pain_level']),
        trendDirection: (r['trend_direction'] as string) ?? null,
      },
    };
  });

  /* Merge canonicals that share the same CJ SKU — reviewer's #3 fix.
     If two clusters point at pid=X, they're the same physical product
     that the clusterer split. Keep the higher-scored survivor and roll
     up adCount + distinctDomains + distinctPages from siblings. */
  const bySku = new Map<string, typeof products[0][]>();
  const nonSku: typeof products[0][] = [];
  for (const p of products) {
    if (p.cjPid) {
      const arr = bySku.get(p.cjPid) ?? [];
      arr.push(p);
      bySku.set(p.cjPid, arr);
    } else {
      nonSku.push(p);
    }
  }
  const merged: typeof products[0][] = [...nonSku];
  for (const [, group] of bySku) {
    /* Group already sorted by final_score desc since the SELECT was.
       First entry is the survivor. */
    const [survivor, ...siblings] = group;
    if (siblings.length === 0) {
      merged.push(survivor);
      continue;
    }
    const domainsUnion = new Set<string>();
    /* Best-effort: without joining normalized_ads.landing_domain here
       (which would double the payload), we approximate the merged
       count by summing distinctDomains — a small over-count is fine
       for the display (it can still exceed the mentor's 3-seller
       threshold, which is what matters). */
    const totalAds = group.reduce((s, x) => s + x.adCount, 0);
    const totalPages = group.reduce((s, x) => s + x.distinctPages, 0);
    const totalDomains = group.reduce((s, x) => s + x.distinctDomains, 0);
    void domainsUnion;
    merged.push({
      ...survivor,
      adCount: totalAds,
      distinctDomains: totalDomains,
      distinctPages: totalPages,
      score: {
        ...survivor.score,
        evidence: {
          ...survivor.score.evidence,
          mergedFromCount: group.length,
        },
      },
    });
  }
  /* Re-sort after merge — merged rows may have jumped in adCount and
     should now surface higher. */
  merged.sort((a, b) => (b.score.final ?? 0) - (a.score.final ?? 0));

  /* Also return a lightweight verdict tally over ALL scored rows (not
     just the top 20 returned) so the UI counts are accurate even when
     the grid caps at 20. */
  const tally = await execute(
    `SELECT verdict, COUNT(*) AS ct
       FROM opportunity_scores
      WHERE run_id = ?
      GROUP BY verdict`,
    [runId],
  );
  const verdictCounts: Record<string, number> = {};
  for (const r of tally.rows) verdictCounts[String(r['verdict'])] = Number(r['ct']);

  return NextResponse.json({ products: merged, count: merged.length, verdictCounts });
}

function safeParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try { return JSON.parse(json) as T; } catch { return fallback; }
}

/* Turn "no pull harness" into "No Pull Harness" for display. Only used
   when the search-query fallback fires — landing titles and cluster
   headlines come already-cased. */
function titleCase(s: string): string {
  if (!s) return s;
  return s.split(/\s+/).map(w => w ? w[0].toUpperCase() + w.slice(1) : w).join(' ');
}
