import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const result = await execute(
    'SELECT * FROM niche_progress_pool ORDER BY added_at DESC LIMIT 100',
  );
  return NextResponse.json({ items: result.rows });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json() as Record<string, unknown>;

  await execute(`
    INSERT INTO niche_progress_pool
    (product_name, product_image, score, signal, why, ad_count, replication_count,
     days_running, store_link, store_domain, current_marketplace,
     recommended_marketplace, page_name, page_likes, ad_copy, ad_library_url, meta_json,
     market_scan_json, source_run_date)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  `, [
    String(body.product_name ?? ''),
    String(body.product_image ?? ''),
    Number(body.score ?? 0),
    String(body.signal ?? 'watch'),
    String(body.why ?? ''),
    Number(body.ad_count ?? 0),
    Number(body.replication_count ?? 0),
    Number(body.days_running ?? 0),
    String(body.store_link ?? ''),
    String(body.store_domain ?? ''),
    String(body.current_marketplace ?? ''),
    String(body.recommended_marketplace ?? ''),
    String(body.page_name ?? ''),
    Number(body.page_likes ?? 0),
    String(body.ad_copy ?? ''),
    String(body.ad_library_url ?? ''),
    String(body.meta_json ?? '{}'),
    /* Null, not '{}', when no scan was run — the team needs to tell
       "we checked the markets" apart from "nobody looked". */
    body.market_scan_json ? String(body.market_scan_json) : null,
    body.source_run_date ? String(body.source_run_date) : null,
  ]);

  return NextResponse.json({ ok: true });
}

export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 });

  await execute('DELETE FROM niche_progress_pool WHERE id = ?', [id]);
  return NextResponse.json({ ok: true });
}
