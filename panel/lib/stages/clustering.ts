/* CLUSTERING stage — group normalized_ads that represent the same
   underlying physical product.

   V1 uses two cheap signals in combination — the same approach the old
   niche-analyze.ts used, but pointed at the new tables:
     • image perceptual hash (dHash) — Hamming distance <= SAME_CREATIVE_DISTANCE
     • distinctive-token overlap on the page name / ad headline

   A cluster of size 1 is still a canonical_product — it just won't pass
   the multi-store gate later. False MERGES are worse than false SPLITS
   (spec Part 11), so when the two signals disagree we keep them separate.

   Advertiser (page_id) is NOT a merge signal: three sellers offering the
   same product would be one cluster of 3 stores, not three clusters of 1.
*/

import { execute } from '@/lib/db';
import {
  ensureResearchSchema, getRun, type RunState,
} from '@/lib/research-runs-store';
import { hashWithCache, hammingDistance, SAME_CREATIVE_DISTANCE, promisePool } from '@/lib/image-hash';
import { contentTokens, sharesDistinctiveTokenSet, sharedTokenCountSet } from '@/lib/product-text';
import { resolveOrCreateFingerprint } from '@/lib/research/fingerprint';
import type { StageOutcome } from './dispatcher';

/* Minimum shared distinctive tokens for a text-only merge (used when
   image hashes are missing on both sides). Higher than the AND-gate
   threshold because we don't have the image corroboration. */
const TEXT_ONLY_TOKEN_THRESHOLD = 3;

const STAGE: RunState = 'CLUSTERING';

/* Shortlist size per depth. Kept tight — the mentor rubric expects a
   "small number of highly validated products", and every shortlisted
   item costs 3-4 AI/network calls downstream. */
const SHORTLIST_BY_DEPTH: Record<1 | 2 | 3, number> = { 1: 12, 2: 20, 3: 30 };

/* Minimum ad_count for a cluster to even QUALIFY for the shortlist.
   A cluster with 1-2 ads isn't a real dropship signal; grouping noise
   into the top-20 was the "Qure ~14 ads" complaint. Raising this floor
   guarantees every shortlisted product has real multi-seller advertising
   behind it. */
const MIN_ADS_FOR_SHORTLIST: Record<1 | 2 | 3, number> = { 1: 3, 2: 5, 3: 8 };

interface AdRow {
  id: number;
  page_id: string | null;
  page_name: string | null;
  headline: string | null;
  landing_domain: string | null;
  creative_url: string | null;
  ad_text: string;
  days_running: number;
  imageHash?: string | null;
}

export async function runClustering(runId: number): Promise<StageOutcome> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);

  /* Pull the ads and their existing canonical assignments. Any ad that
     already has a canonical_product_id is left alone — resumable. */
  const res = await execute(
    `SELECT id, page_id, page_name, headline, landing_domain, creative_url,
            ad_text, days_running
       FROM normalized_ads
      WHERE run_id = ? AND canonical_product_id IS NULL`,
    [runId],
  );

  const ads: AdRow[] = res.rows.map(r => ({
    id: Number(r['id']),
    page_id: (r['page_id'] as string) ?? null,
    page_name: (r['page_name'] as string) ?? null,
    headline: (r['headline'] as string) ?? null,
    landing_domain: (r['landing_domain'] as string) ?? null,
    creative_url: (r['creative_url'] as string) ?? null,
    ad_text: String(r['ad_text'] ?? ''),
    days_running: Number(r['days_running'] ?? 0),
  }));

  if (ads.length === 0) {
    return { done: true, progress: { clusters: 0, ads: 0 }, costUsd: 0, note: 'no ads to cluster' };
  }

  /* Hash creative images in parallel (cached in lib/image-hash). Bounded
     concurrency to avoid hammering the image CDN. Failures leave imageHash null. */
  await promisePool(ads, 6, async (ad: AdRow) => {
    if (!ad.creative_url) { ad.imageHash = null; return; }
    try {
      ad.imageHash = await hashWithCache(ad.creative_url);
    } catch {
      ad.imageHash = null;
    }
  });

  /* Union-find over (image-near, token-distinctive) pairs. */
  const parent = ads.map((_, i) => i);
  const find = (i: number): number => parent[i] === i ? i : (parent[i] = find(parent[i]));
  const union = (a: number, b: number) => { const ra = find(a), rb = find(b); if (ra !== rb) parent[ra] = rb; };

  const tokens = ads.map(a => contentTokens(`${a.page_name ?? ''} ${a.headline ?? ''}`));

  for (let i = 0; i < ads.length; i++) {
    for (let j = i + 1; j < ads.length; j++) {
      const bothHaveImageHash = ads[i].imageHash && ads[j].imageHash;
      const imgClose = bothHaveImageHash
        && hammingDistance(ads[i].imageHash!, ads[j].imageHash!) <= SAME_CREATIVE_DISTANCE;
      const tokDistinctive = sharesDistinctiveTokenSet(tokens[i], tokens[j]);
      const samePage = ads[i].page_id && ads[i].page_id === ads[j].page_id;

      /* Three merge paths, each tuned to a different failure mode:

         A) Image + tokens agree → strongest, always merge.
         B) Both ads from the SAME advertiser page (page_id) AND their
            token sets overlap distinctively → merge. One seller's
            variant headlines for the same product get grouped.
         C) NEITHER ad has an image hash (the Apify actor's video-only
            ads used to fail everything here) but their token overlap
            is >= TEXT_ONLY_TOKEN_THRESHOLD → merge. Higher threshold
            because we lack the image corroboration.

         False splits are still safer than false merges — a stricter
         path is preferred whenever available. */
      if (imgClose && tokDistinctive) {
        union(i, j);
      } else if (samePage && tokDistinctive) {
        union(i, j);
      } else if (!bothHaveImageHash
                 && sharedTokenCountSet(tokens[i], tokens[j]) >= TEXT_ONLY_TOKEN_THRESHOLD) {
        union(i, j);
      }
    }
  }

  /* Materialize clusters and write canonical_products + assignments. */
  const groups = new Map<number, number[]>();
  for (let i = 0; i < ads.length; i++) {
    const r = find(i);
    const arr = groups.get(r) ?? [];
    arr.push(i);
    groups.set(r, arr);
  }

  let clusters = 0;
  for (const idxs of groups.values()) {
    const members = idxs.map(i => ads[i]);
    /* Representative = the ad in the cluster with the most days running
       AND a creative URL — that's the one most likely to have the "real"
       product photo. */
    const rep = [...members]
      .filter(m => m.creative_url)
      .sort((a, b) => b.days_running - a.days_running)[0] ?? members[0];

    const distinctDomains = new Set(members.map(m => m.landing_domain).filter(Boolean)).size;
    const distinctPages = new Set(members.map(m => m.page_id).filter(Boolean)).size;
    const genericName = pickGenericName(members);
    const medianAdAge = median(members.map(m => m.days_running));

    const ins = await execute(
      `INSERT INTO canonical_products
         (run_id, generic_name, category, problem_ids_json,
          image_hash_centroid, representative_image, confidence,
          ad_count, distinct_domains, distinct_pages, median_ad_age)
       VALUES (?, ?, NULL, '[]', ?, ?, ?, ?, ?, ?, ?)`,
      [
        runId, genericName, rep.imageHash ?? null, rep.creative_url,
        clusterConfidence(members),
        members.length, distinctDomains, distinctPages, medianAdAge,
      ],
    );
    const canonicalId = Number(ins.lastInsertRowid);

    /* Phase 8 — tie this canonical to its cross-run fingerprint so
       snapshots from other runs on the same physical product accumulate
       into one history. Non-fatal: if the resolver throws (Turso hiccup,
       no image hash) we still keep the canonical, it just doesn't get
       cross-run history until a later run links it. */
    try {
      const fingerprintId = await resolveOrCreateFingerprint({
        imageHash: rep.imageHash ?? null,
        genericName,
        representativeImage: rep.creative_url,
      });
      await execute(
        `UPDATE canonical_products SET fingerprint_id = ? WHERE id = ?`,
        [fingerprintId, canonicalId],
      );
    } catch (e) {
      console.warn('[clustering] fingerprint linking failed:', (e as Error).message);
    }

    /* Assign every member to the canonical. Batched updates would be a
       hair faster but each UPDATE is a single-row primary-key hit, so
       the loop is fine and easier to read. */
    for (const m of members) {
      await execute(
        `UPDATE normalized_ads SET canonical_product_id = ? WHERE id = ?`,
        [canonicalId, m.id],
      );
    }
    clusters++;
  }

  /* Shortlist gate — rank canonicals by cheap heuristics and mark the
     top K for expensive downstream processing. The score prefers:
       - clusters with multiple ads (real advertising, not noise)
       - clusters with a working creative_url (needed for vision grading)
       - clusters with distinct landing domains (multi-seller signal)
       - clusters with an actual headline (needed for angle mining)
     Only clusters that clear MIN_ADS_FOR_SHORTLIST qualify — that's the
     minimum-signal floor that filters out one-ad noise. */
  const shortlistSize = SHORTLIST_BY_DEPTH[run.depth];
  const minAds = MIN_ADS_FOR_SHORTLIST[run.depth];
  await execute(
    `WITH ranked AS (
       SELECT cp.id AS cid,
              ROW_NUMBER() OVER (
                ORDER BY
                  (SELECT COUNT(DISTINCT landing_domain) FROM normalized_ads WHERE canonical_product_id = cp.id) DESC,
                  cp.ad_count DESC,
                  (CASE WHEN cp.representative_image IS NOT NULL AND cp.representative_image != '' THEN 1 ELSE 0 END) DESC,
                  cp.confidence DESC,
                  cp.id ASC
              ) AS rk
         FROM canonical_products cp
        WHERE cp.run_id = ? AND cp.ad_count >= ?
     )
     UPDATE canonical_products
        SET shortlist_rank = (SELECT rk FROM ranked WHERE ranked.cid = canonical_products.id)
      WHERE run_id = ?
        AND EXISTS (SELECT 1 FROM ranked WHERE ranked.cid = canonical_products.id AND ranked.rk <= ?)`,
    [runId, minAds, runId, shortlistSize],
  );

  const shortlistedRes = await execute(
    `SELECT COUNT(*) AS ct FROM canonical_products WHERE run_id = ? AND shortlist_rank IS NOT NULL`,
    [runId],
  );
  const shortlisted = Number(shortlistedRes.rows[0]?.['ct'] ?? 0);

  return {
    done: true,
    progress: {
      clusters, ads: ads.length,
      singletonClusters: [...groups.values()].filter(g => g.length === 1).length,
      shortlisted,
      shortlistCap: shortlistSize,
    },
    costUsd: 0,
  };
}

/* ─── Heuristics ─────────────────────────────────────────────── */

function pickGenericName(members: AdRow[]): string {
  /* The shortest headline in the cluster is usually the least
     branded — "no pull harness" beats "Ultimate SafetyGrip Pro V3 No-Pull
     Dog Vest Harness with LED Panel". */
  const headlines = members.map(m => m.headline).filter(Boolean) as string[];
  if (headlines.length === 0) {
    return String(members[0].page_name ?? 'unnamed product').slice(0, 120);
  }
  return headlines.sort((a, b) => a.length - b.length)[0].slice(0, 120);
}

function clusterConfidence(members: AdRow[]): number {
  /* Two boosts: (a) more members = higher confidence, (b) presence of
     image hashes in most members = higher confidence. Bounded 0..1. */
  const withHash = members.filter(m => m.imageHash).length;
  const hashCoverage = members.length === 0 ? 0 : withHash / members.length;
  const sizeBoost = Math.min(1, members.length / 5);
  return Math.min(1, 0.4 + 0.3 * hashCoverage + 0.3 * sizeBoost);
}

function median(xs: number[]): number {
  if (xs.length === 0) return 0;
  const sorted = [...xs].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 0 ? Math.round((sorted[mid - 1] + sorted[mid]) / 2) : sorted[mid];
}

/* Silences unused-import warning until structured logs land in Phase 9. */
void STAGE;
