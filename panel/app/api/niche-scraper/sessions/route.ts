import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { filterExplicitlyHiddenProducts } from '@/lib/product-visibility-store';
import { nicheVisibilityInput, tiktokVisibilityInput } from '@/lib/product-visibility-adapters';
import type { MetaProduct } from '@/lib/niche-analyze';
import type { TikTokProduct, MergedProduct } from '@/lib/tiktok-analyze';

interface SessionRow {
  id: number;
  niche: string;
  sources: string;
  video_count: number;
  cluster_count: number;
  created_at: string;
  data_json?: string;
}

async function visibleSessionData(row: SessionRow, userId: number): Promise<Record<string, unknown>> {
  if (!row.data_json) return {};
  const data = JSON.parse(row.data_json) as Record<string, unknown>;
  if (Array.isArray(data.facebook)) {
    data.facebook = await filterExplicitlyHiddenProducts(
      userId, data.facebook as MergedProduct[], nicheVisibilityInput,
    );
  }
  if (Array.isArray(data.tiktok)) {
    data.tiktok = await filterExplicitlyHiddenProducts(
      userId, data.tiktok as MergedProduct[], nicheVisibilityInput,
    );
  }
  if (Array.isArray(data.products)) {
    data.products = row.niche.endsWith('::tiktok')
      ? await filterExplicitlyHiddenProducts(userId, data.products as TikTokProduct[], tiktokVisibilityInput)
      : await filterExplicitlyHiddenProducts(userId, data.products as MetaProduct[], nicheVisibilityInput);
  }
  return data;
}

// GET /api/niche-scraper/sessions          → list of sessions (no data_json)
// GET /api/niche-scraper/sessions?id=N     → full session including data_json
// GET /api/niche-scraper/sessions?latest=1       → most recent session with data_json
// GET /api/niche-scraper/sessions?latest=display → most recent displayable session (skips internal ::tiktok rows)
export async function GET(req: NextRequest) {
  const auth = await getSession();
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = req.nextUrl;
  const id = searchParams.get('id');
  const latest = searchParams.get('latest');

  if (latest) {
    /* `::tiktok` rows are internal staging records. Returning one during
       a refresh can replace 20 visible Meta products with an empty
       TikTok work row, so the client asks for the newest displayable
       (plain-niche) session instead. */
    const sql = latest === 'display'
      ? "SELECT * FROM niche_scrape_sessions WHERE niche NOT LIKE '%::tiktok' ORDER BY id DESC LIMIT 1"
      : 'SELECT * FROM niche_scrape_sessions ORDER BY id DESC LIMIT 1';
    const row = (await execute(sql)).rows[0] as unknown as SessionRow | undefined;
    if (!row) return NextResponse.json({ error: 'No saved sessions found' }, { status: 404 });
    return NextResponse.json({
      meta: { id: row.id, niche: row.niche, sources: JSON.parse(row.sources), video_count: row.video_count, cluster_count: row.cluster_count, created_at: row.created_at },
      ...await visibleSessionData(row, auth.userId),
    });
  }

  if (id) {
    const row = (await execute(
      'SELECT * FROM niche_scrape_sessions WHERE id = ?', [Number(id)]
    )).rows[0] as unknown as SessionRow | undefined;
    if (!row) return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    return NextResponse.json({
      meta: { id: row.id, niche: row.niche, sources: JSON.parse(row.sources), video_count: row.video_count, cluster_count: row.cluster_count, created_at: row.created_at },
      ...await visibleSessionData(row, auth.userId),
    });
  }

  // List — omit data_json (could be large)
  const rows = (await execute(
    'SELECT id, niche, sources, video_count, cluster_count, created_at FROM niche_scrape_sessions ORDER BY id DESC LIMIT 20'
  )).rows as unknown as SessionRow[];

  return NextResponse.json(rows.map(r => ({
    id: r.id,
    niche: r.niche,
    sources: JSON.parse(r.sources),
    video_count: r.video_count,
    cluster_count: r.cluster_count,
    created_at: r.created_at,
  })));
}

// DELETE /api/niche-scraper/sessions?id=N → delete a specific session
export async function DELETE(req: NextRequest) {
  const auth = await getSession();
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const id = req.nextUrl.searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'id required' }, { status: 400 });

  await execute('DELETE FROM niche_scrape_sessions WHERE id = ?', [Number(id)]);
  return NextResponse.json({ ok: true });
}
