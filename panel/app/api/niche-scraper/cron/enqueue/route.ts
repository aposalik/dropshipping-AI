import { NextRequest, NextResponse } from 'next/server';
import { after } from 'next/server';
import { execute } from '@/lib/db';
import {
  isEnabled, jobsPerNight, nextRotation, runDate, budgetUsd, spentUsd,
} from '@/lib/auto-pilot';

export const maxDuration = 55;

/* ═══════════════════════════════════════════════════════════════
   NIGHTLY ENQUEUE — the only thing Vercel Cron actually triggers

   Vercel Hobby allows daily-only schedules and at most two cron jobs,
   so this is the single scheduled entry point. It creates the night's
   jobs and kicks the chain; the tick route drives everything after.

   Deliberately cheap: no network, no Apify, no analysis. If this
   somehow runs twice, the run_date guard makes the second call a
   no-op instead of a doubled bill.
   ═══════════════════════════════════════════════════════════════ */

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get('authorization') === `Bearer ${secret}`;
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!(await isEnabled())) {
    return NextResponse.json({ skipped: 'automation is off' });
  }

  const date = runDate();

  /* Idempotence. Vercel can retry a cron invocation, and the watchdog
     may call this too — a second set of jobs for the same night would
     silently double the spend. */
  const existing = await execute(
    'SELECT COUNT(*) AS n FROM niche_auto_jobs WHERE run_date = ?', [date],
  );
  if (Number((existing.rows[0] as unknown as { n: number }).n) > 0) {
    after(() => kick(req));
    return NextResponse.json({ skipped: `jobs already exist for ${date}`, date });
  }

  /* If yesterday's night overran its cap the toggle is already off, but
     check anyway — the cap is per-night and this is the moment a new
     night begins. */
  const [spent, cap] = await Promise.all([spentUsd(date), budgetUsd()]);
  if (spent >= cap) {
    return NextResponse.json({ skipped: 'budget already exhausted for today', spent, cap });
  }

  const count = await jobsPerNight();
  const picks = await nextRotation(count);

  for (const pick of picks) {
    await execute(
      `INSERT INTO niche_auto_jobs (run_date, niche, source_country, step, status)
       VALUES (?, ?, ?, 'discover_start', 'pending')`,
      [date, pick.niche, pick.source],
    );
  }

  after(() => kick(req));

  return NextResponse.json({
    date,
    enqueued: picks.map(p => `${p.niche} (${p.source})`),
  });
}

/* Vercel Cron issues GET. Same behaviour, one implementation. */
export async function GET(req: NextRequest) {
  return POST(req);
}

async function kick(req: NextRequest) {
  const base = process.env.APP_URL || `https://${req.headers.get('host')}`;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) return;
  try {
    await fetch(`${base}/api/niche-scraper/cron/tick`, {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}` },
    });
  } catch { /* the watchdog starts it instead */ }
}
