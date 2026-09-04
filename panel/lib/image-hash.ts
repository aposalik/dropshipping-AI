import sharp from 'sharp';
import { execute } from '@/lib/db';

/* ═══════════════════════════════════════════════════════════════
   Perceptual hashing (dHash)

   Extracted from the niche-scraper route so the supplier matcher
   can compare an ad creative against a supplier catalogue photo
   using the exact same hash space — a match is only meaningful if
   both sides were hashed identically.
   ═══════════════════════════════════════════════════════════════ */

/* Same product <=> Hamming distance <= this, for ad-vs-ad comparison. */
export const SAME_CREATIVE_DISTANCE = 10;

/* Ad-vs-supplier-catalogue is a looser comparison than ad-vs-ad: the
   seller crops, adds a price flash or text overlay to the supplier's
   original photo. Measured against known-good pairs, those land in the
   11-14 band, so the gate sits just above the ad-vs-ad threshold. */
export const SUPPLIER_IMAGE_DISTANCE = 13;

export async function dHash(imageUrl: string): Promise<string | null> {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    const res = await fetch(imageUrl, { signal: controller.signal });
    clearTimeout(timer);
    if (!res.ok) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    const pixels = await sharp(buffer).greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer();
    let hash = '';
    for (let row = 0; row < 8; row++) {
      let byte = 0;
      for (let col = 0; col < 8; col++) {
        if (pixels[row * 9 + col] > pixels[row * 9 + col + 1]) {
          byte |= 1 << (7 - col);
        }
      }
      hash += byte.toString(16).padStart(2, '0');
    }
    return hash;
  } catch {
    return null;
  }
}

export function hammingDistance(a: string, b: string): number {
  if (a.length !== b.length) return 64;
  let dist = 0;
  for (let i = 0; i < a.length; i += 2) {
    const va = parseInt(a.substring(i, i + 2), 16);
    const vb = parseInt(b.substring(i, i + 2), 16);
    let xor = va ^ vb;
    while (xor) { dist++; xor &= xor - 1; }
  }
  return dist;
}

/* ─── DB-cached hash lookup ──────────────────────────────────── */

export async function getCachedHash(imageUrl: string): Promise<string | null> {
  try {
    const result = await execute(
      'SELECT dhash FROM niche_image_hashes WHERE image_url = ?',
      [imageUrl],
    );
    const row = (result.rows as unknown as Record<string, unknown>[])?.[0];
    return row ? String(row.dhash) : null;
  } catch {
    return null;
  }
}

export async function setCachedHash(imageUrl: string, hash: string): Promise<void> {
  try {
    await execute(
      'INSERT OR IGNORE INTO niche_image_hashes (image_url, dhash) VALUES (?, ?)',
      [imageUrl, hash],
    );
  } catch {
    // Non-fatal
  }
}

/* Cache-first hash. Supplier catalogue photos are stable URLs and get
   re-queried across scans, so this is nearly always a DB hit after the
   first run. */
export async function hashWithCache(imageUrl: string): Promise<string | null> {
  if (!imageUrl) return null;
  const cached = await getCachedHash(imageUrl);
  if (cached) return cached;
  const hash = await dHash(imageUrl);
  if (hash) await setCachedHash(imageUrl, hash);
  return hash;
}

/* ─── Promise pool for bounded concurrency ───────────────────── */
export async function promisePool<T>(
  items: T[],
  concurrency: number,
  fn: (item: T) => Promise<void>,
): Promise<void> {
  let idx = 0;
  const workers = Array.from(
    { length: Math.min(concurrency, items.length) },
    async () => {
      while (idx < items.length) {
        const i = idx++;
        await fn(items[i]);
      }
    },
  );
  await Promise.all(workers);
}
