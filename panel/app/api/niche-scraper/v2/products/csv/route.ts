/* GET /api/niche-scraper/v2/products/csv?runId=X
     → CSV download of every scored product for a run.

   Meant for spreadsheet triage — one row per product, columns pick the
   fields that matter for a human review (name, ads, sellers, days,
   verdict, supplier COGS, links). Includes ALL scored rows, not just
   the UI's top 20, so users can filter/sort in Excel themselves.

   Content-Disposition set so the browser downloads the file instead of
   opening it. RFC 4180 quoting: everything wrapped in double quotes,
   embedded quotes doubled. */

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { getRun, ensureResearchSchema } from '@/lib/research-runs-store';
import { buildAdLibraryUrl } from '@/lib/ad-sources/types';

export const maxDuration = 20;

const COLUMNS = [
  'rank', 'verdict', 'score', 'name', 'problem',
  'ads', 'sellers', 'median_days',
  'brand_risk', 'hard_stops',
  'supplier_cogs', 'supplier_match', 'supplier_url',
  'sell_price', 'markup', 'contribution',
  'store_url', 'meta_ad_library_url',
] as const;

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const runIdParam = new URL(req.url).searchParams.get('runId');
  if (!runIdParam) return NextResponse.json({ error: 'runId required' }, { status: 400 });

  const runId = Number(runIdParam);
  const run = await getRun(runId);
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });
  if (run.user_id !== session.userId) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  await ensureResearchSchema();

  /* Same joins as /products but no LIMIT — the user asked for "download
     ALL outputs". */
  const rows = await execute(
    `SELECT
        cp.id                     AS canon_id,
        cp.generic_name           AS cluster_name,
        cp.ad_count               AS ad_count,
        cp.distinct_domains       AS distinct_domains,
        cp.median_ad_age          AS median_ad_age,
        os.final_score            AS final_score,
        os.verdict                AS verdict,
        os.hard_stops_json        AS hard_stops_json,
        sm.cogs                   AS cogs,
        sm.method                 AS supplier_method,
        sm.url                    AS supplier_url,
        ea.sell_price             AS sell_price,
        ea.markup                 AS markup,
        ea.contribution           AS contribution,
        plo.title                 AS observed_title,
        plo.landing_url           AS landing_url,
        po.name                   AS problem_name,
        (SELECT MAX(ba.brand_risk)
           FROM brand_assessments ba
           JOIN normalized_ads na ON na.page_id = ba.advertiser_page_id
          WHERE na.canonical_product_id = cp.id AND ba.run_id = cp.run_id) AS max_brand_risk,
        (SELECT sq.query
           FROM normalized_ads na2
           JOIN search_queries sq ON sq.id = na2.query_id
          WHERE na2.canonical_product_id = cp.id AND na2.query_id IS NOT NULL
       ORDER BY (sq.type = 'solution') DESC, sq.priority DESC
          LIMIT 1) AS best_query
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
     GROUP BY cp.id
     ORDER BY os.final_score DESC`,
    [runId],
  );

  const country = run.country || 'US';
  const csvLines: string[] = [COLUMNS.join(',')];

  rows.rows.forEach((r, idx) => {
    const observed = (r['observed_title'] as string) ?? '';
    const bestQ = (r['best_query'] as string) ?? '';
    const cluster = (r['cluster_name'] as string) ?? '';
    const name = (observed || titleCase(bestQ) || cluster || 'Unnamed').slice(0, 120);
    const hardStops = safeParse<string[]>(r['hard_stops_json'] as string, []);
    const metaUrl = buildAdLibraryUrl((bestQ || name).slice(0, 60), country);

    const row = {
      rank: idx + 1,
      verdict: String(r['verdict'] ?? ''),
      score: r['final_score'] === null ? '' : Number(r['final_score']).toFixed(1),
      name,
      problem: (r['problem_name'] as string) ?? '',
      ads: Number(r['ad_count'] ?? 0),
      sellers: Number(r['distinct_domains'] ?? 0),
      median_days: r['median_ad_age'] === null ? '' : Number(r['median_ad_age']),
      brand_risk: r['max_brand_risk'] === null ? '' : Number(r['max_brand_risk']),
      hard_stops: hardStops.join('; '),
      supplier_cogs: r['cogs'] === null ? '' : Number(r['cogs']).toFixed(2),
      supplier_match: (r['supplier_method'] as string) ?? '',
      supplier_url: (r['supplier_url'] as string) ?? '',
      sell_price: r['sell_price'] === null ? '' : Number(r['sell_price']).toFixed(2),
      markup: r['markup'] === null ? '' : Number(r['markup']).toFixed(2),
      contribution: r['contribution'] === null ? '' : Number(r['contribution']).toFixed(2),
      store_url: (r['landing_url'] as string) ?? '',
      meta_ad_library_url: metaUrl,
    };

    csvLines.push(COLUMNS.map(c => csvField(String(row[c] ?? ''))).join(','));
  });

  const filename = `sellora-run-${runId}-${new Date().toISOString().slice(0, 10)}.csv`;
  return new NextResponse(csvLines.join('\n'), {
    headers: {
      'Content-Type': 'text/csv; charset=utf-8',
      'Content-Disposition': `attachment; filename="${filename}"`,
    },
  });
}

/* RFC 4180 quoting: wrap every value in double quotes, escape embedded
   quotes by doubling. Excel + Google Sheets both parse this cleanly. */
function csvField(v: string): string {
  return `"${v.replace(/"/g, '""')}"`;
}

function safeParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try { return JSON.parse(json) as T; } catch { return fallback; }
}

function titleCase(s: string): string {
  if (!s) return s;
  return s.split(/\s+/).map(w => w ? w[0].toUpperCase() + w.slice(1) : w).join(' ');
}
