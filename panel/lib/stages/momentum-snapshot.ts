/* MOMENTUM_SNAPSHOT stage — record the current state of every canonical
   at end-of-run.

   Runs LAST in V1_STAGES so it captures the fully-analyzed cluster
   (post scoring). One row per canonical in product_snapshots, keyed by
   fingerprint_id (durable across runs) with canonical_product_id as a
   back-pointer to this run.

   Deltas (accelerating ad count, creative birth rate) are computed at
   SCORING time by reading the last N snapshots for the fingerprint;
   this stage just LAYS DOWN the row so future runs / the nightly cron
   can compare against it. */

import { execute } from '@/lib/db';
import {
  ensureResearchSchema, getRun, type RunState,
} from '@/lib/research-runs-store';
import { record } from '@/lib/budget-manager';
import type { StageOutcome } from './dispatcher';

const STAGE: RunState = 'MOMENTUM_SNAPSHOT';

export async function runMomentumSnapshot(runId: number): Promise<StageOutcome> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);

  /* One computed row per canonical. All aggregates come from
     normalized_ads because that's where days_running / operator_id
     already live post NORMALIZATION + OPERATOR_RESOLUTION. */
  const rows = await execute(
    `SELECT
        cp.id                                   AS canon_id,
        cp.fingerprint_id                       AS fingerprint_id,
        cp.ad_count                             AS active_ads,
        COUNT(DISTINCT na.operator_id)          AS independent_operators,
        COUNT(DISTINCT na.creative_url)         AS unique_creatives,
        MAX(na.days_running)                    AS oldest_ad_days,
        MIN(na.days_running)                    AS newest_ad_days,
        cp.median_ad_age                        AS median_ad_age
      FROM canonical_products cp
 LEFT JOIN normalized_ads na
        ON na.canonical_product_id = cp.id
     WHERE cp.run_id = ?
     GROUP BY cp.id`,
    [runId],
  );

  let snapshots = 0;
  let withFingerprint = 0;

  for (const r of rows.rows) {
    const canonId = Number(r['canon_id']);
    const fingerprintId = r['fingerprint_id'] === null ? null : Number(r['fingerprint_id']);
    if (fingerprintId !== null) withFingerprint++;

    await execute(
      `INSERT INTO product_snapshots
         (canonical_product_id, fingerprint_id, run_id, active_ads,
          independent_operators, unique_creatives, oldest_ad_days,
          newest_ad_days, median_ad_age, snapshot_source)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'run')`,
      [
        canonId, fingerprintId, runId,
        Number(r['active_ads'] ?? 0),
        Number(r['independent_operators'] ?? 0),
        Number(r['unique_creatives'] ?? 0),
        r['oldest_ad_days'] === null ? null : Number(r['oldest_ad_days']),
        r['newest_ad_days'] === null ? null : Number(r['newest_ad_days']),
        r['median_ad_age'] === null ? null : Number(r['median_ad_age']),
      ],
    );
    snapshots++;
  }

  /* Log the free stage — useful when someone wonders why the run took
     an extra couple of seconds at the end. */
  await record({
    runId, stage: STAGE, provider: 'other',
    action: 'momentum-snapshot', units: snapshots, unitCost: 0,
  });

  return {
    done: true,
    progress: { snapshots, withFingerprint, orphaned: snapshots - withFingerprint },
    costUsd: 0,
  };
}
