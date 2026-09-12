import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

/* ═══════════════════════════════════════════════════════════════
   PRODUCT POOL

   The pool is the ONE durable artefact of the whole scraper. Everything
   upstream — datasets, sessions, market scans — is disposable evidence
   that expires with the Apify run; a pooled product is a decision, and
   it has to survive a refresh, a redeploy and next week.

   That is why every field the research produced is written at save
   time rather than re-derived on read: the ad library URL rots, the
   Apify dataset is garbage-collected, and the supplier price moves. The
   row is a snapshot of what we knew when we decided.
   ═══════════════════════════════════════════════════════════════ */

const VALID_STATUS = ['new', 'researching', 'testing', 'winner', 'rejected'];

/* Every handler here talks to the database, and a database error used to
   escape as an opaque Next.js 500 with no body — the client could only report
   "HTTP 500" and the actual cause ("no such column: market_scan_json") lived
   only in a server log nobody was reading. A save that fails silently is the
   one outcome this feature cannot afford, so the reason travels to the UI. */
function fail(where: string, e: unknown) {
  const message = e instanceof Error ? e.message : String(e);
  console.error(`[pool] ${where}:`, message);
  return NextResponse.json({ error: message }, { status: 500 });
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const status = searchParams.get('status');

  try {
    const result = status && VALID_STATUS.includes(status)
      ? await execute(
          'SELECT * FROM niche_progress_pool WHERE status = ? ORDER BY added_at DESC LIMIT 500',
          [status],
        )
      : await execute('SELECT * FROM niche_progress_pool ORDER BY added_at DESC LIMIT 500');

    return NextResponse.json({ items: result.rows });
  } catch (e) {
    return fail('GET', e);
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => ({})) as Record<string, unknown>;
  const name = String(body.product_name ?? '').trim();
  if (!name) return NextResponse.json({ error: 'Missing product_name' }, { status: 400 });

  /* Duplicate guard. The button is on every row of a list that gets
     re-rendered on every tab switch and re-run, so double-adds are the
     normal case, not an edge one. Matched on name + store domain rather
     than name alone: the same product sold by two different stores is
     two research subjects, and collapsing them would hide the second. */
  const domain = String(body.store_domain ?? '');

  /* Coerce once, here. A NaN reaching a bound parameter is rejected by the
     driver with a message that says nothing about which field was bad, and
     the upstream values are optional on a [TT only] row. */
  const num = (v: unknown) => {
    const n = Number(v ?? 0);
    return Number.isFinite(n) ? n : 0;
  };

  try {
    const dupe = await execute(
      `SELECT id FROM niche_progress_pool
        WHERE lower(product_name) = lower(?) AND ifnull(store_domain,'') = ?
        LIMIT 1`,
      [name, domain],
    );
    if (dupe.rows.length > 0) {
      const id = Number((dupe.rows[0] as Record<string, unknown>).id);
      return NextResponse.json({ ok: true, id, duplicate: true });
    }

    const result = await execute(`
      INSERT INTO niche_progress_pool
      (product_name, product_image, score, signal, why, ad_count, replication_count,
       days_running, store_link, store_domain, current_marketplace,
       recommended_marketplace, page_name, page_likes, ad_copy, ad_library_url, meta_json,
       market_scan_json, source_run_date)
      VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    `, [
      name,
      String(body.product_image ?? ''),
      num(body.score),
      String(body.signal ?? 'watch'),
      String(body.why ?? ''),
      num(body.ad_count),
      num(body.replication_count),
      num(body.days_running),
      String(body.store_link ?? ''),
      domain,
      String(body.current_marketplace ?? ''),
      String(body.recommended_marketplace ?? ''),
      String(body.page_name ?? ''),
      num(body.page_likes),
      String(body.ad_copy ?? ''),
      String(body.ad_library_url ?? ''),
      String(body.meta_json ?? '{}'),
      /* Null, not '{}', when no scan was run — the team needs to tell
         "we checked the markets" apart from "nobody looked". */
      body.market_scan_json ? String(body.market_scan_json) : null,
      body.source_run_date ? String(body.source_run_date) : null,
    ]);

    /* The client needs the id to PATCH status or DELETE without a refetch. */
    const id = Number(result.lastInsertRowid ?? 0) || null;
    return NextResponse.json({ ok: true, id, duplicate: false });
  } catch (e) {
    return fail('POST', e);
  }
}

/** Advance a pooled product through the research workflow. */
export async function PATCH(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json().catch(() => ({})) as
    { id?: number; status?: string; market_scan_json?: string };
  if (!body.id) return NextResponse.json({ error: 'Missing id' }, { status: 400 });

  if (body.status !== undefined && !VALID_STATUS.includes(body.status)) {
    return NextResponse.json(
      { error: `status must be one of ${VALID_STATUS.join(', ')}` }, { status: 400 },
    );
  }

  try {
    if (body.status !== undefined) {
      await execute(
        'UPDATE niche_progress_pool SET status = ? WHERE id = ?', [body.status, body.id],
      );
    }

    /* A market scan run AFTER the product was pooled — the common order,
       since Find Best Market costs money and is usually the second step. */
    if (body.market_scan_json !== undefined) {
      await execute(
        'UPDATE niche_progress_pool SET market_scan_json = ? WHERE id = ?',
        [body.market_scan_json || null, body.id],
      );
    }

    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail('PATCH', e);
  }
}

export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const id = searchParams.get('id');
  if (!id) return NextResponse.json({ error: 'Missing id' }, { status: 400 });

  try {
    await execute('DELETE FROM niche_progress_pool WHERE id = ?', [id]);
    return NextResponse.json({ ok: true });
  } catch (e) {
    return fail('DELETE', e);
  }
}
