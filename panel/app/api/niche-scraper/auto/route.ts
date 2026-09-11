import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSetting } from '@/lib/db';
import {
  setSetting, markSeen, runDate, spentUsd, budgetUsd,
  S_ENABLED, S_DRY_RUN, S_BUDGET, S_PER_NIGHT,
  AUTO_NICHES, SOURCE_ROTATION, DEFAULT_JOBS_PER_NIGHT, DEFAULT_BUDGET_USD,
} from '@/lib/auto-pilot';

export const maxDuration = 55;

/* ═══════════════════════════════════════════════════════════════
   NICHE SCRAPER AUTOMATIC — the browser-facing endpoint

   Separate from the cron routes on purpose. Those authenticate with
   CRON_SECRET, which the browser must never hold; this one uses the
   normal panel session. "Run now" bridges the two server-side, where
   the secret is safe.
   ═══════════════════════════════════════════════════════════════ */

/* ─── GET: the morning report ───────────────────────────────────── */
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  /* Defaults to today, but the date is overridable so a late review
     does not silently hide the night that actually ran. */
  const date = searchParams.get('date') || runDate();
  const showAll = searchParams.get('all') === 'true';

  const [enabled, dryRun, budget, perNight, lastError] = await Promise.all([
    getSetting(S_ENABLED), getSetting(S_DRY_RUN), getSetting(S_BUDGET),
    getSetting(S_PER_NIGHT), getSetting('niche_auto_last_error'),
  ]);

  const results = await execute(
    `SELECT id, run_date, niche, product_json, market_scan, best_market, reviewed, created_at
     FROM niche_auto_results
     WHERE ${showAll ? '1=1' : 'run_date = ?'}
     ORDER BY id DESC LIMIT 200`,
    showAll ? [] : [date],
  );

  const jobs = await execute(
    `SELECT id, run_date, niche, source_country, step, status, cursor,
            error, attempts, created_at, updated_at
     FROM niche_auto_jobs
     WHERE run_date = ? ORDER BY id ASC`,
    [date],
  );

  /* Dates that actually produced something, so the UI can offer a real
     history instead of an open-ended date picker over empty nights. */
  const dates = await execute(
    `SELECT run_date, COUNT(*) AS n FROM niche_auto_results
     GROUP BY run_date ORDER BY run_date DESC LIMIT 30`,
  );

  const [spent, cap] = await Promise.all([spentUsd(date), budgetUsd()]);

  return NextResponse.json({
    date,
    settings: {
      enabled: enabled === '1',
      dryRun: dryRun === '1',
      budgetUsd: Number(budget) || DEFAULT_BUDGET_USD,
      jobsPerNight: Number(perNight) || DEFAULT_JOBS_PER_NIGHT,
      niches: AUTO_NICHES,
      sources: SOURCE_ROTATION,
    },
    spend: { spent: Number(spent.toFixed(4)), cap },
    lastError: lastError || null,
    results: results.rows,
    jobs: jobs.rows,
    dates: dates.rows,
  });
}

/* ─── POST: settings, review actions, manual trigger ─────────────── */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json() as {
    action: string;
    enabled?: boolean; dryRun?: boolean;
    budgetUsd?: number; jobsPerNight?: number;
    id?: number; productName?: string; imageHash?: string | null;
  };

  switch (body.action) {
    case 'settings': {
      if (typeof body.enabled === 'boolean') {
        await setSetting(S_ENABLED, body.enabled ? '1' : '0');
        /* Turning it back on clears the stale failure banner, so an old
           budget trip does not look like tonight's problem. */
        if (body.enabled) await setSetting('niche_auto_last_error', '');
      }
      if (typeof body.dryRun === 'boolean') {
        await setSetting(S_DRY_RUN, body.dryRun ? '1' : '0');
      }
      if (typeof body.budgetUsd === 'number' && body.budgetUsd > 0) {
        await setSetting(S_BUDGET, String(body.budgetUsd));
      }
      if (typeof body.jobsPerNight === 'number' && body.jobsPerNight > 0) {
        await setSetting(S_PER_NIGHT, String(Math.min(body.jobsPerNight, 6)));
      }
      return NextResponse.json({ ok: true });
    }

    /* Phase 3 handoff. The row is marked reviewed and the product is
       pinned in the dedup table as 'pooled' — which never expires, so
       something already in the team's pipeline can never resurface as
       a fresh find. The pool INSERT itself stays in the pool route;
       the client calls it directly, reusing the manual flow's path
       rather than a second copy of a 19-column statement. */
    case 'approve':
    case 'reject': {
      if (!body.id) return NextResponse.json({ error: 'Missing id' }, { status: 400 });
      await execute(
        'UPDATE niche_auto_results SET reviewed = 1 WHERE id = ?', [body.id],
      );
      if (body.productName) {
        await markSeen(
          body.productName, body.imageHash ?? null,
          body.action === 'approve' ? 'pooled' : 'rejected',
        );
      }
      return NextResponse.json({ ok: true });
    }

    /* Manual trigger, for testing without waiting for 02:00. Goes
       through the real enqueue route so the tested path is the one
       that runs at night, not a separate copy. */
    case 'run-now': {
      const secret = process.env.CRON_SECRET;
      if (!secret) {
        return NextResponse.json(
          { error: 'CRON_SECRET is not set on the server, so the pipeline cannot be triggered.' },
          { status: 400 },
        );
      }
      const base = process.env.APP_URL || `https://${req.headers.get('host')}`;
      try {
        const res = await fetch(`${base}/api/niche-scraper/cron/enqueue`, {
          method: 'POST',
          headers: { authorization: `Bearer ${secret}` },
        });
        // The enqueue route can, under a cold start or upstream error, return an
        // empty or HTML body. Parse defensively so this route always answers with
        // valid JSON instead of throwing and 500-ing with a non-JSON body (which
        // is what surfaced as "Unexpected end of JSON input" in the UI).
        const text = await res.text();
        let enqueue: unknown = null;
        try { enqueue = text ? JSON.parse(text) : null; } catch { enqueue = { raw: text.slice(0, 300) }; }
        if (!res.ok) {
          return NextResponse.json(
            { error: `Enqueue failed (HTTP ${res.status})`, enqueue },
            { status: 502 },
          );
        }
        return NextResponse.json({ ok: true, enqueue });
      } catch (e) {
        return NextResponse.json({ error: (e as Error).message }, { status: 500 });
      }
    }

    default:
      return NextResponse.json({ error: `Unknown action: ${body.action}` }, { status: 400 });
  }
}
