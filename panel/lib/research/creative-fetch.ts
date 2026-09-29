/* Creative image fetch — bounded HTTP download + base64 encode for the
   Anthropic vision API.

   The Meta Ad Library exposes a `resized_image_url` (video poster or
   image ad still) via the Apify scraper. That URL is the highest-signal
   frame we can grab without decoding video, which is exactly what a
   3-sec hook analyzer needs: advertisers pick their thumbnail to *be*
   the hook.

   Mirrors the fence pattern from lib/tiktok-product-vision.ts:
     • 6-second per-image timeout
     • 5 MB hard cap
     • jpeg/png/webp/gif only
     • returns null on any failure — the caller marks that creative
       "unassessable" rather than crashing the run.

   No Turso cache here — creatives are large and vary per run, and the
   in-memory result is used exactly once per canonical during the
   creative-analysis stage. */

const TIMEOUT_MS = 6_000;
const MAX_BYTES = 5_000_000;

export type ImageMediaType = 'image/jpeg' | 'image/png' | 'image/webp' | 'image/gif';

export interface FetchedImage {
  mediaType: ImageMediaType;
  base64: string;
  byteLength: number;
  finalUrl: string;
}

const ALLOWED: readonly ImageMediaType[] = ['image/jpeg', 'image/png', 'image/webp', 'image/gif'];

export async function fetchCreativeImage(url: string): Promise<FetchedImage | null> {
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'follow' });
    if (!res.ok) return null;

    /* Content-length is advisory — some Meta CDNs omit it. Check it as a
       cheap early reject, then re-check after reading. */
    const advertised = Number(res.headers.get('content-length') || 0);
    if (advertised > MAX_BYTES) return null;

    const rawType = (res.headers.get('content-type') || '').split(';')[0].trim().toLowerCase();
    if (!ALLOWED.includes(rawType as ImageMediaType)) return null;

    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.byteLength > MAX_BYTES) return null;

    return {
      mediaType: rawType as ImageMediaType,
      base64: buf.toString('base64'),
      byteLength: buf.byteLength,
      finalUrl: res.url || url,
    };
  } catch {
    return null;
  }
}
