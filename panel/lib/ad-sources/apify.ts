import { getSetting } from '@/lib/db';
import { logApifyUsage } from '@/lib/usage';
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
  const ads = await res.json() as RawAd[];
  // The actor bills per scraped ad ($0.00075/item). Logging here captures every
  // scrape (discovery, presence checks, market scans) at its real item count so
  // Apify spend appears on the dashboard instead of being invisible.
  if (Array.isArray(ads) && ads.length > 0) {
    await logApifyUsage(`ad-scrape:${ads.length}-ads`, estimateUsd(ads.length));
  }
  return ads;
}

/* ─── Actor health check ─────────────────────────────────────────
   Apify returns HTTP 200 whether the actor scraped 1000 ads or silently
   scraped nothing. Meta changes the Ad Library DOM, the actor breaks,
   and the pipeline happily processes an empty array into "0 winning
   products found" — indistinguishable from a genuinely thin niche.
   This turns that silence into a loud failure.

   TWO THINGS THE NAIVE VERSION GETS WRONG, both load-bearing:

   1. DISCOVERY ONLY. `adCount === 0` is a *legitimate and valuable*
      answer for the market-gap presence check — an empty DE library is
      the gap we are hunting for. Throwing on a small result set there
      would convert every real opportunity into an error. So this is
      opt-in per call site, never inside readDataset().

   2. SAMPLE, DON'T SPOT-CHECK items[0]. A single malformed record at
      index 0 (Apify does emit the occasional partial) would fail an
      otherwise healthy 1000-ad run. Requiring the field on a MAJORITY
      of a sample separates "one bad ad" from "the actor is broken".
   ─────────────────────────────────────────────────────────────── */

export class ActorHealthError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ActorHealthError';
  }
}

/* 3. ONE PROFILE PER ACTOR SHAPE. The first version hard-coded the Ad
      Library's field names and was then reused for the TikTok actor,
      whose records have no `ad_archive_id` and never will — so every
      healthy TikTok run failed with "ad_archive_id missing on 5/5".
      A health check that cannot pass is worse than none: it converts a
      working source into a permanent outage. Each actor therefore
      declares the fields that prove IT is alive. */

interface HealthField { label: string; get: (item: RawAd) => unknown }

/** Read the first non-empty of several dotted paths. Community actors
 *  rename fields between versions (`text` vs `desc`), and a health check
 *  pinned to one spelling fails on a perfectly good run. */
function readPath(item: RawAd, ...paths: string[]): unknown {
  for (const p of paths) {
    let cur: unknown = item;
    for (const seg of p.split('.')) {
      if (cur === null || typeof cur !== 'object') { cur = undefined; break; }
      cur = (cur as Record<string, unknown>)[seg];
    }
    if (cur !== undefined && cur !== null && cur !== '') return cur;
  }
  return undefined;
}

/* `link_title` lives under `snapshot`, not at the top level — checking
   for a top-level `link_title` would fail 100% of healthy runs. */
const FACEBOOK_HEALTH_FIELDS: HealthField[] = [
  { label: 'ad_archive_id', get: a => a.ad_archive_id },
  { label: 'page_name', get: a => a.page_name },
  {
    label: 'snapshot.link_title',
    get: (a) => {
      const s = a.snapshot as Record<string, unknown> | undefined;
      /* An ad with no link_title but a link_url is still a usable
         record — the clusterer falls back to body copy. The actor is
         only "broken" if the whole snapshot object is gone. */
      return s ? (s.link_title ?? s.link_url ?? s.body) : undefined;
    },
  },
];

/* Mirrors normalizeVideo() in lib/ad-sources/tiktok.ts — every path it
   reads is listed here, so "healthy" means exactly "normalisation will
   produce a usable record". Caption is checked as text-OR-hashtags
   because a silent product demo with only tags is a real video, not a
   broken one. */
const TIKTOK_HEALTH_FIELDS: HealthField[] = [
  { label: 'id', get: v => readPath(v, 'id', 'videoId', 'awemeId') },
  { label: 'caption', get: v => readPath(v, 'text', 'desc', 'description', 'title', 'hashtags') },
  { label: 'author', get: v => readPath(v, 'authorMeta.name', 'author.uniqueId', 'authorName', 'author') },
];

export type HealthProfile = 'facebook' | 'tiktok';

const HEALTH_PROFILES: Record<HealthProfile, { fields: HealthField[]; noun: string; hint: string }> = {
  facebook: {
    fields: FACEBOOK_HEALTH_FIELDS,
    noun: 'ads',
    hint: 'Meta may have changed the Ad Library, or the actor is rate-limited.',
  },
  tiktok: {
    fields: TIKTOK_HEALTH_FIELDS,
    noun: 'videos',
    hint: 'TikTok may have changed its search page, or the actor is rate-limited.',
  },
};

export function assertActorHealth(
  items: RawAd[], context: string, minItems = 10,
  profile: HealthProfile = 'facebook',
): void {
  const { fields, noun, hint } = HEALTH_PROFILES[profile] ?? HEALTH_PROFILES.facebook;

  if (items.length < minItems) {
    throw new ActorHealthError(
      `Actor health fail (${context}): only ${items.length} ${noun} returned, expected ${minItems}+. ${hint}`,
    );
  }

  const sample = items.slice(0, 5);
  for (const field of fields) {
    const present = sample.filter(a => {
      const v = field.get(a);
      if (Array.isArray(v)) return v.length > 0;
      return v !== undefined && v !== null && v !== '';
    }).length;
    if (present * 2 <= sample.length) {
      throw new ActorHealthError(
        `Actor health fail (${context}): field "${field.label}" missing on `
        + `${sample.length - present}/${sample.length} sampled ${noun}. Actor may be broken.`,
      );
    }
  }
}

/** Read a discovery dataset and refuse to return a silently-broken one.
 *  Use this everywhere the pipeline expects a BULK result; keep plain
 *  readDataset() for presence checks where 0 is a valid answer. */
export async function readDiscoveryDataset(
  datasetId: string, limit: number, context: string, minItems = 10,
): Promise<RawAd[]> {
  const ads = await readDataset(datasetId, limit);
  assertActorHealth(ads, context, minItems);
  return ads;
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
