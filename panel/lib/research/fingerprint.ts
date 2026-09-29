/* Cross-run canonical fingerprint.

   A canonical_products row is per-run — IDs get regenerated on every
   scrape. To track a product across multiple runs (so momentum works),
   we resolve every canonical to a durable fingerprint:

     match = image hash Hamming <= SAME_CREATIVE_DISTANCE
             AND at least two shared distinctive name tokens
     miss  = create a new fingerprint

   Both signals together: image alone is fooled by supplier stock reuse
   across unrelated products; name alone drifts as sellers rename things.

   The fingerprint's image_hash_centroid is set once (first run) and
   never overwritten. Drift bounded — a fingerprint always refers to
   the same physical product per its FIRST creative. */

import { execute } from '@/lib/db';
import { hammingDistance, SAME_CREATIVE_DISTANCE } from '@/lib/image-hash';
import { contentTokens, sharesDistinctiveTokenSet } from '@/lib/product-text';

/* Only compare against recent fingerprints — a canonical from 6 months
   ago comparing against a brand-new one probably drifted; better to
   create a fresh fingerprint. */
const LOOKBACK_DAYS = 90;

export interface Fingerprint {
  id: number;
  image_hash_centroid: string | null;
  generic_name: string;
  representative_image: string | null;
  first_seen: string;
  last_seen: string;
  times_seen: number;
  watched: number;
}

/* Look up an existing fingerprint that matches this canonical, or create
   a new one. Idempotent — the same (imageHash, name) input always maps
   to the same fingerprint id within the lookback window. */
export async function resolveOrCreateFingerprint(args: {
  imageHash: string | null;
  genericName: string;
  representativeImage: string | null;
}): Promise<number> {
  const nameTokens = Array.from(contentTokens(args.genericName));

  /* Candidate pool: fingerprints with an image hash (we need one to
     compare) and seen in the lookback window. Small enough that
     scanning is fine. */
  const candidates = await execute(
    `SELECT id, image_hash_centroid, generic_name, name_tokens_json
       FROM canonical_fingerprints
      WHERE image_hash_centroid IS NOT NULL
        AND datetime(last_seen) > datetime('now', ?)`,
    [`-${LOOKBACK_DAYS} days`],
  );

  const argTokenSet = new Set(nameTokens);

  for (const row of candidates.rows) {
    const rowHash = row['image_hash_centroid'] as string | null;
    if (!rowHash || !args.imageHash) continue;
    const dist = hammingDistance(args.imageHash, rowHash);
    if (dist > SAME_CREATIVE_DISTANCE) continue;

    /* Token gate — image similarity alone can false-match on generic
       supplier photos. Require distinctive-token overlap too. */
    const rowTokens = safeParseTokens(row['name_tokens_json'] as string);
    if (!sharesDistinctiveTokenSet(argTokenSet, rowTokens)) continue;

    /* Match — update the last_seen + times_seen and return. */
    const id = Number(row['id']);
    await execute(
      `UPDATE canonical_fingerprints
          SET last_seen  = datetime('now'),
              times_seen = times_seen + 1
        WHERE id = ?`,
      [id],
    );
    return id;
  }

  /* No match — create a new fingerprint. */
  const ins = await execute(
    `INSERT INTO canonical_fingerprints
       (image_hash_centroid, name_tokens_json, generic_name, representative_image)
     VALUES (?, ?, ?, ?)`,
    [
      args.imageHash,
      JSON.stringify(nameTokens),
      args.genericName.slice(0, 200),
      args.representativeImage,
    ],
  );
  return Number(ins.lastInsertRowid);
}

function safeParseTokens(json: string | null | undefined): Set<string> {
  if (!json) return new Set();
  try {
    const arr = JSON.parse(json) as string[];
    return new Set(Array.isArray(arr) ? arr : []);
  } catch {
    return new Set();
  }
}
