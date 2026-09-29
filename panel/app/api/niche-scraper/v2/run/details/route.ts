/* GET /api/niche-scraper/v2/run/details?runId=X
     → the actual DATA a run produced at each stage.
   Meant for the UI's "Pipeline Data" panel — so the user can see WHAT
   Problem Radar found, WHAT queries Search Pack generated, WHICH
   probes killed/kept, and WHAT clusters landed. All small tables,
   returned in one shot to keep polling cheap.

   Bounded — top 100 rows per section keeps the JSON payload small
   even on Deep runs.
*/

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { getRun, ensureResearchSchema } from '@/lib/research-runs-store';

export const maxDuration = 10;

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

  const [problemsRes, queriesRes, clustersRes, probeRunsRes] = await Promise.all([
    execute(
      `SELECT id, niche, name, summary, pain_level, commercial_potential,
              trend_direction, confidence, accepted, reject_reason
         FROM problem_opportunities
        WHERE run_id = ?
     ORDER BY pain_level DESC, id ASC
        LIMIT 100`,
      [runId],
    ),

    execute(
      `SELECT sq.id, sq.query, sq.type, sq.priority, sq.language,
              po.name AS problem_name, po.niche
         FROM search_queries sq
         JOIN search_packs sp ON sp.id = sq.pack_id
         JOIN problem_opportunities po ON po.id = sp.problem_id
        WHERE po.run_id = ?
     ORDER BY sq.priority DESC, sq.id ASC
        LIMIT 200`,
      [runId],
    ),

    execute(
      `SELECT cp.id, cp.generic_name, cp.ad_count, cp.distinct_domains,
              cp.distinct_pages, cp.median_ad_age, cp.shortlist_rank,
              cp.representative_image
         FROM canonical_products cp
        WHERE cp.run_id = ?
     ORDER BY (cp.shortlist_rank IS NULL), cp.shortlist_rank ASC, cp.ad_count DESC
        LIMIT 100`,
      [runId],
    ),

    execute(
      `SELECT sqr.decision, COUNT(*) AS ct, SUM(sqr.cost_usd) AS spent,
              SUM(sqr.ads_returned) AS ads
         FROM search_query_runs sqr
        WHERE sqr.run_id = ?
     GROUP BY sqr.decision`,
      [runId],
    ),
  ]);

  const problems = problemsRes.rows.map(r => ({
    id: Number(r['id']),
    niche: String(r['niche']),
    name: String(r['name']),
    summary: (r['summary'] as string) ?? '',
    painLevel: Number(r['pain_level'] ?? 0),
    commercialPotential: Number(r['commercial_potential'] ?? 0),
    trendDirection: (r['trend_direction'] as string) ?? null,
    confidence: Number(r['confidence'] ?? 0),
    accepted: Number(r['accepted']) === 1,
    rejectReason: (r['reject_reason'] as string) ?? null,
  }));

  const queries = queriesRes.rows.map(r => ({
    id: Number(r['id']),
    query: String(r['query']),
    type: String(r['type']),
    priority: Number(r['priority']),
    language: String(r['language']),
    problem: String(r['problem_name']),
    niche: String(r['niche']),
  }));

  const clusters = clustersRes.rows.map(r => ({
    id: Number(r['id']),
    name: String(r['generic_name']),
    adCount: Number(r['ad_count']),
    distinctDomains: Number(r['distinct_domains']),
    distinctPages: Number(r['distinct_pages']),
    medianAdAge: r['median_ad_age'] === null ? null : Number(r['median_ad_age']),
    shortlisted: r['shortlist_rank'] !== null,
    image: (r['representative_image'] as string) ?? null,
  }));

  const probeSummary: Record<string, { count: number; spent: number; ads: number }> = {};
  for (const r of probeRunsRes.rows) {
    probeSummary[String(r['decision'])] = {
      count: Number(r['ct']),
      spent: Number(r['spent'] ?? 0),
      ads: Number(r['ads'] ?? 0),
    };
  }

  return NextResponse.json({
    counts: {
      problems: problems.length,
      queries: queries.length,
      clusters: clusters.length,
      shortlisted: clusters.filter(c => c.shortlisted).length,
    },
    probeSummary,
    problems,
    queries,
    clusters,
  });
}
