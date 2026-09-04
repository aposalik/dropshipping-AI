import { NextRequest, NextResponse } from 'next/server';
import { after } from 'next/server';
import { execute } from '@/lib/db';
import { isEnabled, runDate, MAX_ATTEMPTS } from '@/lib/auto-pilot';

export const maxDuration = 55;

/* ═══════════════════════════════════════════════════════════════
   WATCHDOG — re-enters a broken chain

   The nightly pipeline is a chain of self-invoking ticks. Chains break:
   a cold start times out, a deploy lands mid-night, a fetch is dropped.
   Nothing is lost when that happens — every step commits before the
   next begins — but nothing restarts either, and Salik wakes up to a
   half-finished queue.

   So an EXTERNAL scheduler (cron-job.org, every 5 minutes) hits this.
   It has to be external: Vercel Hobby caps crons at daily, which is
   useless for recovering a stall that started twenty minutes ago.

   This endpoint is intentionally almost inert. It does not run steps
   itself — it only decides whether the chain is stalled and, if so,
   pings the tick route once. The lease inside tick makes a false alarm
   harmless.
   ═══════════════════════════════════════════════════════════════ */

/* A live chain touches updated_at every step, and the slowest step
   (scan) is bounded at ~45s. Three minutes of silence therefore means
   the chain is gone, not busy. */
const STALL_MS = 3 * 60 * 1000;

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  return req.headers.get('authorization') === `Bearer ${secret}`;
}

async function handle(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!(await isEnabled())) {
    return NextResponse.json({ ok: true, note: 'automation is off' });
  }

  const stalled = await execute(
    `SELECT id, niche, source_country, step, attempts,
            CAST((julianday('now') - julianday(updated_at)) * 86400000 AS INTEGER) AS idle_ms
     FROM niche_auto_jobs
     WHERE run_date = ? AND status IN ('pending', 'running')
     ORDER BY id ASC`,
    [runDate()],
  );

  const rows = stalled.rows as unknown as {
    id: number; niche: string; source_country: string;
    step: string; attempts: number; idle_ms: number;
  }[];

  const dead = rows.filter(r => Number(r.idle_ms) > STALL_MS);

  /* Jobs that burned through their retries are parked, not retried
     forever. Left visible in the morning report so a systematic failure
     (expired Apify token, changed actor schema) is obvious rather than
     showing up as an empty night. */
  for (const r of rows) {
    if (r.attempts >= MAX_ATTEMPTS) {
      await execute(
        `UPDATE niche_auto_jobs SET status = 'failed', updated_at = datetime('now')
         WHERE id = ? AND status != 'failed'`,
        [r.id],
      );
    }
  }

  if (!dead.length) {
    return NextResponse.json({ ok: true, pending: rows.length, revived: 0 });
  }

  /* One ping is enough — the tick route chains onward by itself. */
  after(async () => {
    const base = process.env.APP_URL || `https://${req.headers.get('host')}`;
    const secret = process.env.CRON_SECRET;
    if (!base || !secret) return;
    try {
      await fetch(`${base}/api/niche-scraper/cron/tick`, {
        method: 'POST',
        headers: { authorization: `Bearer ${secret}` },
      });
    } catch { /* next watchdog pass tries again */ }
  });

  return NextResponse.json({
    ok: true,
    pending: rows.length,
    revived: dead.length,
    stalledAt: dead.map(d => `${d.niche}/${d.source_country} @ ${d.step} (${Math.round(d.idle_ms / 1000)}s idle)`),
  });
}

export async function POST(req: NextRequest) { return handle(req); }
export async function GET(req: NextRequest) { return handle(req); }
