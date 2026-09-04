import { getSetting } from '@/lib/db';
import {
  buildAdLibraryUrl, presenceUnknown,
  type AdSource, type SearchRequest, type SearchJob, type JobStatus,
  type RawAd, type CountryCode, type AdPresence,
} from './types';

/* ═══════════════════════════════════════════════════════════════
   APIFY AD SOURCE

   Wraps actor `curious_coder/facebook-ads-library-scraper`.

   BILLING — read before changing any cap in this file.
   The actor bills PRICE_PER_DATASET_ITEM at $0.00075/ad and its input
   schema has NO `max_ads` field. The real keys are `count` (total) and
   `limitPerSource` (per URL). Leaving both blank means "scrape ALL
   available ads", which bills until the account balance is gone. Every
   run is therefore fenced three ways: `count`, `limitPerSource`, and
   the platform-level `maxItems` query param. Keep all three in step.
   ═══════════════════════════════════════════════════════════════ */

const ACTOR_ID = 'curious_coder~facebook-ads-library-scraper';
const API = 'https://api.apify.com/v2';

export const USD_PER_AD = 0.00075;

/* Apify covers every market, unlike the Meta API whose non-EU
   commercial coverage is unconfirmed (PLAN §1). This is the fallback
   that makes the whole plan viable regardless of that answer. */
const SUPPORTED: CountryCode[] = ['US', 'GB', 'DE', 'FR', 'AU', 'CA'];

async function token(): Promise<string> {
  const t = await getSetting('apify_api_token');
  if (!t) throw new Error('Apify API token not configured. Go to Settings to add it.');
  return t;
}

/* ─── Low-level primitives ───────────────────────────────────────
   Extracted verbatim from app/api/niche-scraper/run/route.ts so both
   the existing discovery scraper and the new market-gap scanner call
   one implementation. Behaviour is intentionally unchanged.
   ─────────────────────────────────────────────────────────────── */

/** Start a run over one Ad Library URL per search term. */
export async function startRun(
  urls: string[], maxAds: number,
): Promise<SearchJob> {
  const t = await token();
  const res = await fetch(
    `${API}/acts/${ACTOR_ID}/runs?token=${encodeURIComponent(t)}&maxItems=${maxAds}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        urls: urls.map(url => ({ url })),
        count: maxAds,
        limitPerSource: Math.ceil(maxAds / Math.max(urls.length, 1)),
      }),
    },
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`Apify start failed ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = await res.json() as { data: { id: string; defaultDatasetId: string } };
  return { jobId: data.data.id, datasetId: data.data.defaultDatasetId };
}

/** Poll a run once. Never throws — an unreachable Apify during a
 *  nightly job should leave the step retryable, not kill it. */
export async function checkRun(jobId: string): Promise<JobStatus> {
  try {
    const t = await token();
    const res = await fetch(`${API}/actor-runs/${jobId}?token=${encodeURIComponent(t)}`);
    if (!res.ok) return { done: false, failed: false, datasetId: '', raw: 'UNKNOWN' };
    const data = await res.json() as { data: { status: string; defaultDatasetId: string } };
    const s = data.data.status;
    return {
      done: s === 'SUCCEEDED',
      failed: s === 'FAILED' || s === 'ABORTED' || s === 'TIMED-OUT',
      datasetId: data.data.defaultDatasetId,
      raw: s,
    };
  } catch {
    return { done: false, failed: false, datasetId: '', raw: 'UNKNOWN' };
  }
}

/** Read a finished run's dataset.
 *  `limit` must be >= the run's cap or you pay to collect ads that are
 *  never read back. */
export async function readDataset(datasetId: string, limit: number): Promise<RawAd[]> {
  const t = await token();
  const res = await fetch(
    `${API}/datasets/${datasetId}/items?token=${encodeURIComponent(t)}&limit=${limit}&clean=true`,
  );
  if (!res.ok) throw new Error(`Dataset fetch failed ${res.status}`);
  return await res.json() as RawAd[];
}

/* ─── AdSource implementation ────────────────────────────────── */

export const apifySource: AdSource = {
  name: 'apify',
  mode: 'job',
  supports: (c) => SUPPORTED.includes(c),

  async startSearch(req: SearchRequest): Promise<SearchJob> {
    const urls = req.queries.map(q => buildAdLibraryUrl(q, req.country));
    return startRun(urls, req.maxAds);
  },

  checkSearch: checkRun,

  readSearch: readDataset,
};

/* ─── Convenience: whole job in one await ────────────────────────
   For the MANUAL "Scan markets" button only, where a human is waiting
   and one product against one country is a small run.

   Deliberately NOT used by the nightly pipeline: blocking on a poll
   loop is exactly what the tick state machine exists to avoid, and a
   slow Apify run would eat the 55s budget. The nightly path uses
   startSearch/checkSearch/readSearch across separate ticks instead.
   ─────────────────────────────────────────────────────────────── */
export async function searchBlocking(
  req: SearchRequest, budgetMs = 40_000,
): Promise<RawAd[]> {
  const job = await startRun(
    req.queries.map(q => buildAdLibraryUrl(q, req.country)),
    req.maxAds,
  );
  const deadline = Date.now() + budgetMs;
  let datasetId = job.datasetId;

  while (Date.now() < deadline) {
    const status = await checkRun(job.jobId);
    if (status.datasetId) datasetId = status.datasetId;
    if (status.failed) throw new Error(`Apify run ${status.raw}`);
    if (status.done) return readDataset(datasetId, req.maxAds);
    await new Promise(r => setTimeout(r, 2_000));
  }
  throw new Error('Apify run did not finish within budget');
}

/** Presence check for the market-gap scanner. Returns `adCount: null`
 *  on failure — see the invariant in types.ts. */
export async function presenceViaApify(
  req: SearchRequest, budgetMs?: number,
): Promise<AdPresence> {
  try {
    const ads = await searchBlocking(req, budgetMs);
    return {
      country: req.country,
      adCount: ads.length,
      distinctAdvertisers: new Set(
        ads.map(a => String(a.page_id || a.page_name || '')).filter(Boolean),
      ).size,
      sampleImageHashes: [],   // filled by market-gap.ts, which owns hashing
      checkedAt: new Date().toISOString(),
      source: 'apify',
      rawAds: ads,
    };
  } catch (e) {
    return presenceUnknown(req.country, 'apify', (e as Error).message);
  }
}

/** Cost of a run, for the budget cap and the UI's pre-run estimate. */
export function estimateUsd(adCount: number): number {
  return adCount * USD_PER_AD;
}
