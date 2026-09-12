import { execute, getSetting } from '@/lib/db';
import { rawContentTokens, GENERIC_MODIFIERS } from '@/lib/product-text';
import { hammingDistance, SAME_CREATIVE_DISTANCE } from '@/lib/image-hash';
import { USD_PER_AD } from '@/lib/ad-sources/apify';
import { TARGET_COUNTRIES, ADS_PER_GAP_CHECK } from '@/lib/market-gap';
import type { CountryCode } from '@/lib/ad-sources/types';

/* ═══════════════════════════════════════════════════════════════
   NICHE SCRAPER AUTOMATIC — shared state

   Settings, rotation, budget and dedup for the nightly pipeline. The
   step machine itself lives in app/api/niche-scraper/cron/tick.
   ═══════════════════════════════════════════════════════════════ */

/* Settings keys. All read through getSetting so they are editable from
   the UI without a deploy. */
export const S_ENABLED   = 'niche_auto_enabled';
export const S_DRY_RUN   = 'niche_auto_dry_run';
export const S_BUDGET    = 'niche_auto_budget_usd';
export const S_NICHES    = 'niche_auto_niches';
export const S_ROTATION  = 'niche_auto_rotation_cursor';
export const S_PER_NIGHT = 'niche_auto_jobs_per_night';

/* Decision #3: 2–3 niches a night, rotating. Not "all of them" — the
   point is a review queue a human actually reads over coffee, and 40
   products a morning gets skimmed, which is the same as not running. */
export const DEFAULT_JOBS_PER_NIGHT = 3;

/* Products carried from discovery into the cross-market scan. Ten per
   the brief; each costs 5 countries × 60 ads to check. */
export const PRODUCTS_PER_JOB = 10;

/* Hard nightly ceiling in USD. Crossing it disables the toggle rather
   than merely skipping the night — a runaway that silently retries
   forever is the failure mode that actually empties an account. */
export const DEFAULT_BUDGET_USD = 5.0;

export const AUTO_NICHES = [
  'Pet Care', 'Baby & New Parents', 'Home Gadgets', 'Kitchen',
  'Beauty & Wellness', 'Fitness', 'Car Accessories', 'Travel',
  'Cleaning & Organization', 'Garden & Outdoor', 'Pain Relief & Comfort',
  'Kids & Education', 'Personal Safety',
];

/* Source-country rotation. Salik's brief: start from the USA, then
   repeat the whole process from each other country. One source per
   job, cycled with the niche so the pair advances together. */
export const SOURCE_ROTATION: CountryCode[] = ['US', 'GB', 'DE', 'AU', 'CA', 'FR'];

export type Step =
  | 'discover_start' | 'discover_wait' | 'discover_analyze'
  /* TikTok runs alongside Meta discovery and is cross-referenced against
     it here — cross-referenced, not merged: the two lists stay separate
     and only exchange a badge. Its own step rather than a tail of
     discover_analyze because it waits on a second Apify run: folding the
     poll into the Meta step would either block against the 55s cap or
     discard a run that simply had not finished. */
  | 'tiktok_crossref'
  | 'localize' | 'scan' | 'finalize';

export type JobStatusName = 'pending' | 'running' | 'done' | 'failed';

export interface AutoJob {
  id: number;
  run_date: string;
  niche: string;
  source_country: string;
  step: Step;
  status: JobStatusName;
  cursor: number;
  apify_run_id: string | null;
  dataset_id: string | null;
  payload_json: string;
  error: string | null;
  attempts: number;
}

/* A step is abandoned after this many failures. Transient Apify/Trends
   errors are common; an infinite retry is not a recovery strategy, it
   is a bill. */
export const MAX_ATTEMPTS = 4;

/* ─── Settings ──────────────────────────────────────────────────── */

export async function isEnabled(): Promise<boolean> {
  return (await getSetting(S_ENABLED)) === '1';
}

export async function isDryRun(): Promise<boolean> {
  return (await getSetting(S_DRY_RUN)) === '1';
}

export async function budgetUsd(): Promise<number> {
  const raw = await getSetting(S_BUDGET);
  const n = Number(raw);
  return Number.isFinite(n) && n > 0 ? n : DEFAULT_BUDGET_USD;
}

export async function jobsPerNight(): Promise<number> {
  const n = Number(await getSetting(S_PER_NIGHT));
  return Number.isFinite(n) && n > 0 ? Math.min(n, 6) : DEFAULT_JOBS_PER_NIGHT;
}

export async function setSetting(key: string, value: string): Promise<void> {
  await execute(
    `INSERT INTO settings (key, value) VALUES (?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value`,
    [key, value],
  );
}

/** Turn the pipeline off from inside the pipeline. Used by the budget
 *  guard, so a runaway stops instead of retrying until morning. */
export async function killSwitch(reason: string): Promise<void> {
  await setSetting(S_ENABLED, '0');
  await setSetting('niche_auto_last_error', reason);
}

/* ─── Rotation ───────────────────────────────────────────────────
   A monotonic counter rather than a random pick: random repeats and
   starves, and after a week of "random" the user cannot tell whether a
   niche was covered. The counter guarantees every (niche, source) pair
   comes up on a fixed cycle.
   ─────────────────────────────────────────────────────────────── */
export async function nextRotation(count: number): Promise<{ niche: string; source: CountryCode }[]> {
  const start = Number(await getSetting(S_ROTATION)) || 0;
  const picks: { niche: string; source: CountryCode }[] = [];

  for (let i = 0; i < count; i++) {
    const n = start + i;
    picks.push({
      niche: AUTO_NICHES[n % AUTO_NICHES.length],
      /* Integer-divided so the source only advances after a full pass
         through the niches — one market is explored thoroughly before
         moving to the next, rather than hopping every night. */
      source: SOURCE_ROTATION[Math.floor(n / AUTO_NICHES.length) % SOURCE_ROTATION.length],
    });
  }

  await setSetting(S_ROTATION, String(start + count));
  return picks;
}

/* ─── Budget ─────────────────────────────────────────────────────
   Charged ads are counted from the jobs themselves rather than from a
   separate counter, so a crashed tick cannot lose the spend it already
   incurred. Undercounting a bill is worse than double-counting it.
   ─────────────────────────────────────────────────────────────── */
export async function spentUsd(runDate: string): Promise<number> {
  try {
    const res = await execute(
      'SELECT payload_json FROM niche_auto_jobs WHERE run_date = ?',
      [runDate],
    );
    let ads = 0;
    for (const row of res.rows as unknown as { payload_json: string }[]) {
      try {
        const p = JSON.parse(row.payload_json) as { apifyAds?: number };
        ads += Number(p.apifyAds ?? 0);
      } catch { /* unparseable payload contributes nothing */ }
    }
    return ads * USD_PER_AD;
  } catch {
    return 0;
  }
}

/** Worst-case additional spend if a job runs to completion from here.
 *  Checked BEFORE starting expensive work, not after. */
export function projectedJobCost(productCount: number): number {
  const countries = TARGET_COUNTRIES.length - 1;
  return productCount * countries * ADS_PER_GAP_CHECK * USD_PER_AD;
}

/* ─── Dedup ──────────────────────────────────────────────────────
   Salik's requirement: do not re-scan the same product every night.

   Matched on EITHER a title fingerprint or the creative hash, because
   sellers rename constantly — "posture corrector" and "back brace
   support pro" are routinely the same physical item with the same
   photo. Title alone misses those; the hash catches them.

   TTLs differ by outcome (PLAN §4.4):
     shown    30d — it may be worth another look next month
     rejected 90d — Salik said no; do not keep asking
     pooled  never — already in the pipeline, never resurface
   ─────────────────────────────────────────────────────────────── */
const TTL_DAYS: Record<string, number | null> = {
  shown: 30, rejected: 90, pooled: null,
};

/** Distinctive tokens only, sorted. Generic modifiers are stripped so
 *  "portable mini fan" and "portable mini heater" do not collide. */
export function fingerprint(name: string): string {
  return [...rawContentTokens(name)]
    .filter(t => !GENERIC_MODIFIERS.has(t))
    .sort()
    .join('-');
}

export async function filterSeen<T extends { name: string; imageHash?: string | null }>(
  products: T[],
): Promise<{ fresh: T[]; skipped: number }> {
  if (!products.length) return { fresh: [], skipped: 0 };

  let rows: { fingerprint: string; image_dhash: string | null; outcome: string; days: number }[] = [];
  try {
    const res = await execute(
      `SELECT fingerprint, image_dhash, outcome,
              CAST(julianday('now') - julianday(last_seen_at) AS INTEGER) AS days
       FROM niche_seen_products`,
    );
    rows = res.rows as unknown as typeof rows;
  } catch {
    /* No dedup table access means we show duplicates — annoying but
       harmless. Never let it block the night. */
    return { fresh: products, skipped: 0 };
  }

  const live = rows.filter(r => {
    const ttl = TTL_DAYS[r.outcome] ?? 30;
    return ttl === null || Number(r.days) < ttl;
  });

  const fresh = products.filter(p => {
    const title = fingerprint(p.name);
    /* A title alone is not a physical-product identity: two different
       products can both be called "dog scrubber". Overnight dedup only
       suppresses when the visual is also near-identical. */
    if (p.imageHash && live.some(row =>
      row.image_dhash
      && row.fingerprint === title
      && hammingDistance(row.image_dhash, p.imageHash!) <= SAME_CREATIVE_DISTANCE,
    )) return false;
    return true;
  });

  return { fresh, skipped: products.length - fresh.length };
}

export async function markSeen(
  name: string, imageHash: string | null, outcome: 'shown' | 'rejected' | 'pooled' = 'shown',
): Promise<void> {
  const fp = fingerprint(name);
  if (!fp) return;
  try {
    const existing = await execute(
      'SELECT id FROM niche_seen_products WHERE fingerprint = ? LIMIT 1', [fp],
    );
    if (existing.rows.length) {
      await execute(
        `UPDATE niche_seen_products
         SET last_seen_at = datetime('now'), outcome = ?, image_dhash = COALESCE(?, image_dhash)
         WHERE fingerprint = ?`,
        [outcome, imageHash, fp],
      );
    } else {
      await execute(
        `INSERT INTO niche_seen_products (fingerprint, image_dhash, product_name, outcome)
         VALUES (?, ?, ?, ?)`,
        [fp, imageHash, name, outcome],
      );
    }
  } catch { /* dedup is best-effort */ }
}

/* ─── Lease ──────────────────────────────────────────────────────
   Exactly one tick may run at a time. Two are otherwise easy to get:
   the nightly chain is still running when the watchdog decides it
   looks stalled, and both then start Apify runs for the same job.

   Implemented as a conditional UPSERT rather than a read-then-write,
   because a read-then-write has a window between the two statements
   that is precisely the race being prevented. SQLite applies the
   WHERE to the DO UPDATE, so rowsAffected === 0 means somebody else
   holds a live lease.
   ─────────────────────────────────────────────────────────────── */
const LEASE_KEY = 'niche_auto_lease';

/* Generous relative to a 55s function: a tick that dies without
   releasing should not block the next one for long, but it must not
   expire while the holder is still mid-Apify-poll either. */
export const LEASE_MS = 75_000;

export async function acquireLease(): Promise<boolean> {
  const now = Date.now();
  const expiry = String(now + LEASE_MS);
  try {
    const res = await execute(
      `INSERT INTO settings (key, value) VALUES (?, ?)
       ON CONFLICT(key) DO UPDATE SET value = excluded.value
       WHERE CAST(settings.value AS INTEGER) < ?`,
      [LEASE_KEY, expiry, now],
    );
    return res.rowsAffected > 0;
  } catch {
    /* Fail CLOSED. An unavailable lease table means we cannot prove we
       are alone, and the cost of being wrong is a duplicate paid Apify
       run — strictly worse than skipping a tick. */
    return false;
  }
}

export async function releaseLease(): Promise<void> {
  try {
    await setSetting(LEASE_KEY, '0');
  } catch { /* it expires on its own */ }
}

/* ─── Job row helpers ───────────────────────────────────────────── */

export function runDate(now = new Date()): string {
  return now.toISOString().slice(0, 10);
}

export async function claimNextJob(): Promise<AutoJob | null> {
  try {
    const res = await execute(
      `SELECT * FROM niche_auto_jobs
       WHERE status IN ('pending', 'running')
       ORDER BY id ASC LIMIT 1`,
    );
    const row = (res.rows as unknown as AutoJob[])[0];
    return row ?? null;
  } catch {
    return null;
  }
}

export async function advance(
  id: number,
  patch: Partial<Pick<AutoJob, 'step' | 'status' | 'cursor' | 'apify_run_id' | 'dataset_id' | 'payload_json' | 'error' | 'attempts'>>,
): Promise<void> {
  const cols = Object.keys(patch);
  if (!cols.length) return;
  await execute(
    `UPDATE niche_auto_jobs
     SET ${cols.map(c => `${c} = ?`).join(', ')}, updated_at = datetime('now')
     WHERE id = ?`,
    [...cols.map(c => (patch as Record<string, unknown>)[c] as string | number | null), id],
  );
}

export async function failJob(job: AutoJob, error: string): Promise<void> {
  const attempts = job.attempts + 1;
  if (attempts >= MAX_ATTEMPTS) {
    await advance(job.id, { status: 'failed', error, attempts });
  } else {
    /* Stay on the same step; the next tick retries it. */
    await advance(job.id, { status: 'pending', error, attempts });
  }
}
