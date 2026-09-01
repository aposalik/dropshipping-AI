import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

interface SessionRow {
  id: number;
  niche: string;
  sources: string;
  video_count: number;
  cluster_count: number;
  created_at: string;
  data_json?: string;
}

// GET /api/niche-scraper/sessions          → list of sessions (no data_json)
// GET /api/niche-scraper/sessions?id=N     → full session including data_json
// GET /api/niche-scraper/sessions?latest=1 → most recent session with data_json
export async function GET(req: NextRequest) {
  const auth = await getSession();
  if (!auth) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = req.nextUrl;
  const id = searchParams.get('id');
  const latest = searchParams.get('latest');

  if (latest) {
    const row = (await execute(
      'SELECT * FROM niche_scrape_sessions ORDER BY id DESC LIMIT 1'
    )).rows[0] as unknown as SessionRow | undefined;
    if (!row) return NextResponse.json({ error: 'No saved sessions found' }, { status: 404 });
    return NextResponse.json({
      meta: { id: row.id, niche: row.niche, sources: JSON.parse(row.sources), video_count: row.video_count, cluster_count: row.cluster_count, created_at: row.created_at },
      ...(row.data_json ? JSON.parse(row.data_json) : {}),
    });
  }

  if (id) {
    const row = (await execute(
      'SELECT * FROM niche_scrape_sessions WHERE id = ?', [Number(id)]
    )).rows[0] as unknown as SessionRow | undefined;
    if (!row) return NextResponse.json({ error: 'Session not found' }, { status: 404 });
    return NextResponse.json({
      meta: { id: row.id, niche: row.niche, sources: JSON.parse(row.sources), video_count: row.video_count, cluster_count: row.cluster_count, created_at: row.created_at },
      ...(row.data_json ? JSON.parse(row.data_json) : {}),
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
