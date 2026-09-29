/* Nightly momentum recorder — the cron endpoint that turns single-run
   snapshots into a real longitudinal history.

   What it does per invocation:
     1. Pick "watched" fingerprints — the ones we care about tracking:
          a. any fingerprint tied to a canonical the user added to the pool
          b. the top-N fingerprints from recent (last 14 days) high-scoring
             runs (final_score >= 60), so newly-promising products get
             monitored even if not yet pooled
        Capped at MAX_TARGETS to keep Apify spend bounded.
     2. For each: gather the QUERIES that surfaced this fingerprint in any
        recent run (via canonical_products → normalized_ads → query_id →
        search_queries), pick a small set of high-priority ones.
     3. Run a mini Meta probe per query — same adaptive probe machinery,
        just no run/pack context. Aggregate results per fingerprint:
          active_ads (distinct external_ad_id)
          independent_operators (distinct landing_domain after normalisation)
          unique_creatives (distinct creative_url)
          oldest_ad_days, newest_ad_days
     4. Write ONE product_snapshots row per fingerprint with
        snapshot_source='cron' so the origin is traceable.

   Auth: shared-secret in a header, matched against settings.cron_secret.
   Falls back to a live user session (dev). Never exposes the secret to
   the client.

   Cost fence: hard cap on Apify probe count. A 100-fingerprint run at
   15 ads each is ~$1.13 / night, well below the operating budget.
*/

import { NextRequest, NextResponse } from 'next/server';
import { execute, getSetting } from '@/lib/db';
import { getSession } from '@/lib/auth';
import { ensureResearchSchema } from '@/lib/research-runs-store';
import { metaProvider } from '@/lib/ad-providers/meta-provider';
import type { CountryCode } from '@/lib/ad-sources/types';

export const maxDuration = 55;

/* Snapshot economics. Tune here — every value moves the nightly bill. */
const MAX_TARGETS = 50;            // fingerprints watched per invocation
const QUERIES_PER_TARGET = 2;       // probes per fingerprint
const ADS_PER_PROBE = 15;           // Apify ads per probe
const PER_PROBE_DEADLINE_MS = 20_000;
const STAGE_DEADLINE_MS = 48_000;

interface WatchedTarget {
  fingerprint_id: number;
  generic_name: string;
  country: string;
  queries: Array<{ id: number; query: string; priority: number }>;
}

export async function POST(req: NextRequest) {
  const auth = await authorize(req);
  if (!auth.ok) return NextResponse.json({ error: auth.error }, { status: 401 });

  await ensureResearchSchema();

  const targets = await pickWatchedTargets();
  if (targets.length === 0) {
    return NextResponse.json({ processed: 0, note: 'no watched fingerprints yet' });
  }

  const startedAt = Date.now();
  let snapshots = 0;
  let probes = 0;
  let probeFailures = 0;
  let costUsd = 0;

  for (const t of targets) {
    if (Date.now() - startedAt > STAGE_DEADLINE_MS) break;
    if (t.queries.length === 0) continue;

    /* Aggregate raw ads across the target's probes, then compute the
       snapshot fields in one pass. Same shape as MOMENTUM_SNAPSHOT for
       run-time snapshots, so downstream readers don't care about origin. */
    const externalAdIds = new Set<string>();
    const operators = new Set<string>();
    const creatives = new Set<string>();
    let oldestDaysRunning = 0;
    let newestDaysRunning: number | null = null;

    for (const q of t.queries) {
      if (Date.now() - startedAt > STAGE_DEADLINE_MS) break;
      probes++;

      const result = await metaProvider.runProbeSync(
        { query: q.query, country: t.country as CountryCode, maxAds: ADS_PER_PROBE },
        PER_PROBE_DEADLINE_MS,
      );
      if (!result) { probeFailures++; continue; }
      costUsd += result.costUsd;

      for (const ad of result.ads) {
        const extId = String(ad['ad_archive_id'] ?? ad['id'] ?? '');
        if (extId) externalAdIds.add(extId);
        const snap = (ad['snapshot'] ?? {}) as Record<string, unknown>;
        const linkUrl = String(snap['link_url'] ?? '');
        if (linkUrl) {
          try {
            operators.add(new URL(linkUrl).hostname.replace(/^www\./, ''));
          } catch { /* skip */ }
        }
        const creativeUrl = String(
          snap['video_hd_url'] ?? snap['video_sd_url']
          ?? snap['original_image_url'] ?? snap['resized_image_url'] ?? '',
        );
        if (creativeUrl) creatives.add(creativeUrl);

        const startMs = extractTimestampMs(ad['start_date'] ?? snap['creation_time'] ?? snap['start_date']);
        const endMs = extractTimestampMs(ad['end_date'] ?? snap['end_date']);
        if (startMs !== null) {
          const daysRunning = Math.max(0, Math.floor(((endMs ?? Date.now()) - startMs) / 86_400_000));
          if (daysRunning > oldestDaysRunning) oldestDaysRunning = daysRunning;
          if (newestDaysRunning === null || daysRunning < newestDaysRunning) newestDaysRunning = daysRunning;
        }
      }
    }

    /* Skip writing a snapshot when we got zero data — an empty row is
       indistinguishable from "product dying" and would poison the
       accelerating-trend detection. */
    if (externalAdIds.size === 0) continue;

    await execute(
      `INSERT INTO product_snapshots
         (canonical_product_id, fingerprint_id, run_id, active_ads,
          independent_operators, unique_creatives, oldest_ad_days,
          newest_ad_days, snapshot_source)
       VALUES (NULL, ?, NULL, ?, ?, ?, ?, ?, 'cron')`,
      [
        t.fingerprint_id,
        externalAdIds.size,
        operators.size,
        creatives.size,
        oldestDaysRunning,
        newestDaysRunning,
      ],
    );

    /* Bump the fingerprint's last_seen so it stays inside the watched
       window for future runs. */
    await execute(
      `UPDATE canonical_fingerprints
          SET last_seen = datetime('now')
        WHERE id = ?`,
      [t.fingerprint_id],
    );
    snapshots++;
  }

  return NextResponse.json({
    processed: targets.length,
    snapshots,
    probes,
    probeFailures,
    costUsd: Math.round(costUsd * 10000) / 10000,
    elapsedMs: Date.now() - startedAt,
    deferred: Date.now() - startedAt > STAGE_DEADLINE_MS,
  });
}

/* ─── Target picker ───────────────────────────────────────
   The union of two lists:
     • fingerprints whose canonical is in niche_scraper_pool
     • fingerprints from opportunity_scores >= 60 in the last 14 days
   Deduplicated, capped, joined to a country and to their top queries. */

async function pickWatchedTargets(): Promise<WatchedTarget[]> {
  /* Two source subqueries UNIONed. Fingerprints attached to pooled
     products are picked first (ORDER + LIMIT), then top-scored
     recents fill the remaining budget. */
  const rows = await execute(
    `WITH pooled_fps AS (
        SELECT DISTINCT cp.fingerprint_id AS fp_id, rr.country AS country
          FROM niche_scraper_pool p
          JOIN canonical_products cp ON lower(cp.generic_name) = lower(p.product_name)
          JOIN research_runs rr ON rr.id = cp.run_id
         WHERE cp.fingerprint_id IS NOT NULL
      ), scored_fps AS (
        SELECT DISTINCT cp.fingerprint_id AS fp_id, rr.country AS country
          FROM opportunity_scores os
          JOIN canonical_products cp ON cp.id = os.canonical_product_id
          JOIN research_runs rr ON rr.id = cp.run_id
         WHERE cp.fingerprint_id IS NOT NULL
           AND os.final_score >= 60
           AND datetime(os.created_at) > datetime('now', '-14 days')
      )
      SELECT fp.id AS fingerprint_id,
             fp.generic_name AS generic_name,
             COALESCE(p.country, s.country) AS country
        FROM canonical_fingerprints fp
   LEFT JOIN pooled_fps p ON p.fp_id = fp.id
   LEFT JOIN scored_fps s ON s.fp_id = fp.id
       WHERE (p.fp_id IS NOT NULL OR s.fp_id IS NOT NULL)
    ORDER BY (p.fp_id IS NOT NULL) DESC, fp.times_seen DESC, fp.id DESC
       LIMIT ?`,
    [MAX_TARGETS],
  );

  const targets: WatchedTarget[] = [];
  for (const r of rows.rows) {
    const fpId = Number(r['fingerprint_id']);
    const genericName = String(r['generic_name']);
    const country = String(r['country'] ?? 'US');

    const queries = await pickQueriesForFingerprint(fpId);
    targets.push({ fingerprint_id: fpId, generic_name: genericName, country, queries });
  }
  return targets;
}

async function pickQueriesForFingerprint(fpId: number) {
  /* Priority order: solution-type queries first (most reliable seller-
     side terms), then problem-type. LIMITs the total per target to keep
     cost predictable. */
  const rows = await execute(
    `SELECT DISTINCT sq.id, sq.query, sq.priority
       FROM canonical_products cp
       JOIN normalized_ads na ON na.canonical_product_id = cp.id
       JOIN search_queries sq ON sq.id = na.query_id
      WHERE cp.fingerprint_id = ?
   ORDER BY (sq.type = 'solution') DESC, sq.priority DESC
      LIMIT ?`,
    [fpId, QUERIES_PER_TARGET],
  );
  return rows.rows.map(r => ({
    id: Number(r['id']),
    query: String(r['query']),
    priority: Number(r['priority']),
  }));
}

/* ─── Auth ─────────────────────────────────────────────── */

async function authorize(req: NextRequest): Promise<{ ok: true } | { ok: false; error: string }> {
  const header = req.headers.get('x-cron-secret') ?? '';
  const configured = await getSetting('cron_secret');
  if (configured && header && timingSafeEq(header, configured)) return { ok: true };

  /* Dev / manual trigger: authenticated user with a session may fire
     the endpoint directly. Never bypass in production. */
  const session = await getSession();
  if (session) return { ok: true };

  return { ok: false, error: 'Unauthorized' };
}

function timingSafeEq(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

function extractTimestampMs(raw: unknown): number | null {
  if (raw === null || raw === undefined) return null;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) return n > 1e12 ? n : n * 1000;
  const s = String(raw);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) {
    const t = Date.parse(s);
    return Number.isFinite(t) ? t : null;
  }
  return null;
}

/* GET returns the same output but doesn't run — useful for a health
   check before wiring the cron. */
export async function GET() {
  const targets = await pickWatchedTargets();
  return NextResponse.json({
    would_process: targets.length,
    example: targets.slice(0, 3).map(t => ({
      fingerprint_id: t.fingerprint_id,
      generic_name: t.generic_name,
      country: t.country,
      query_count: t.queries.length,
    })),
    note: 'GET is a dry-run. POST with x-cron-secret to record snapshots.',
  });
}
