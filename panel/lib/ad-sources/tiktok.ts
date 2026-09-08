import { getSetting } from '@/lib/db';
import { assertActorHealth } from './apify';

/* ═══════════════════════════════════════════════════════════════
   TIKTOK SOURCE (Apify)

   Deliberately NOT an `AdSource`. That interface answers "does this
   product have ads in country X" for the market-gap scanner, and its
   whole contract is built on the Ad Library's ad-shaped records. TikTok
   returns organic videos with plays and creators — different questions,
   different metadata, different scoring table. Forcing it through the
   same interface would mean mapping plays onto `adCount`, which is the
   kind of shortcut that later reads as a lie in the UI.

   BILLING: capped at MAX_TIKTOK_ITEMS per run. Unlike the Ad Library
   actor this one is priced per run + per result, so the cap is the only
   fence that matters. ~$0.30-$0.50 per run at 200 items.
   ═══════════════════════════════════════════════════════════════ */

const API = 'https://api.apify.com/v2';

/* Overridable from Settings: these community actors get renamed and
   deprecated more often than Meta's, and a hard-coded id that 404s
   would take the whole TikTok leg down until a redeploy. */
const DEFAULT_ACTOR = 'clockworks~tiktok-scraper';

export const MAX_TIKTOK_ITEMS = 200;
export const MIN_TIKTOK_ITEMS = 20;

/* The chosen limit is a budget for the WHOLE search, not a per-request
   page size. Two multipliers used to blow past it silently:

   1. `resultsPerPage` is per QUERY. Five queries x a 200-sized page is
      1 000 items, not 200 — and the old `Math.max(10, ...)` floor meant
      even a small budget still bought >= 10 per query.
   2. `maxProfilesPerQuery` must be >= 1 (0 is a schema 400), so every
      query also crawls one creator profile and returns that creator's
      recent videos ON TOP of the search hits.

   So the real fence is: budget / (queries x PROFILE_EXPANSION). We size
   the page down, and when the budget is too small for a usable page we
   drop QUERIES rather than shrink pages to noise — three well-covered
   searches beat eight one-video ones. */
const PROFILE_EXPANSION = 2;   // search hits + the one profile crawl per query
const MIN_RESULTS_PER_QUERY = 5;

export interface TikTokRunPlan {
  terms: string[];
  resultsPerPage: number;
  /** Upper bound on items the actor can return under this plan. */
  projectedItems: number;
}

/** Fit `terms` and page size inside a hard item budget. Pure — the UI
 *  and both server passes call this so they agree on the arithmetic. */
export function planTikTokRun(terms: string[], maxItems: number): TikTokRunPlan {
  const budget = Math.max(1, Math.floor(maxItems));
  const affordable = Math.floor(budget / (MIN_RESULTS_PER_QUERY * PROFILE_EXPANSION));
  const queries = Math.max(1, Math.min(terms.length || 1, affordable));
  const resultsPerPage = Math.max(
    MIN_RESULTS_PER_QUERY,
    Math.floor(budget / (queries * PROFILE_EXPANSION)),
  );
  return {
    terms: terms.slice(0, queries),
    resultsPerPage,
    projectedItems: queries * resultsPerPage * PROFILE_EXPANSION,
  };
}

export function clampTikTokItems(n: unknown): number {
  const v = Math.floor(Number(n));
  if (!Number.isFinite(v)) return MAX_TIKTOK_ITEMS;
  return Math.max(MIN_TIKTOK_ITEMS, Math.min(MAX_TIKTOK_ITEMS, v));
}

export interface TikTokVideo {
  id: string;
  text: string;
  playCount: number;
  diggCount: number;
  commentCount: number;
  shareCount: number;
  collectCount: number;
  createTimeMs: number | null;
  authorName: string;
  authorFans: number;
  hashtags: string[];
  cover: string;
  webUrl: string;
}

async function token(): Promise<string> {
  const t = await getSetting('apify_api_token');
  if (!t) throw new Error('Apify API token not configured. Go to Settings to add it.');
  return t;
}

async function actorId(): Promise<string> {
  const custom = (await getSetting('tiktok_actor_id'))?.trim();
  return (custom || DEFAULT_ACTOR).replace('/', '~');
}

/** Start a search run over hashtag/keyword terms, held to `maxItems`. */
export async function startTikTokRun(
  terms: string[], maxItems = MAX_TIKTOK_ITEMS,
): Promise<{ jobId: string; datasetId: string; plan: TikTokRunPlan }> {
  const t = await token();
  const plan = planTikTokRun(terms, maxItems);
  const res = await fetch(
    /* Apify's own run-level fence. Kept even though the plan already fits
       the budget: it is the only cap the ACTOR cannot talk its way past,
       and this actor bills per result. */
    `${API}/acts/${await actorId()}/runs?token=${encodeURIComponent(t)}&maxItems=${maxItems}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        searchQueries: plan.terms,
        resultsPerPage: plan.resultsPerPage,
        /* Must be >= 1. The actor's input schema rejects 0 with a 400 and
           the run never starts — which reads downstream as "TikTok found
           nothing", not as a failure. 1 is the minimum that satisfies it;
           its cost is priced into PROFILE_EXPANSION above. */
        maxProfilesPerQuery: 1,
        shouldDownloadVideos: false,
        shouldDownloadCovers: false,
      }),
    },
  );
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`TikTok actor start failed ${res.status}: ${text.slice(0, 300)}`);
  }
  const data = await res.json() as { data: { id: string; defaultDatasetId: string } };
  return { jobId: data.data.id, datasetId: data.data.defaultDatasetId, plan };
}

export async function checkTikTokRun(
  jobId: string,
): Promise<{ done: boolean; failed: boolean; datasetId: string; raw: string }> {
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

/* Field names differ between the community actors (`text` vs `desc`,
   `authorMeta.fans` vs `authorStats.followerCount`), so normalisation
   reads every shape rather than pinning one actor's schema. */
function num(v: unknown): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : 0;
}

function pick(obj: Record<string, unknown>, ...paths: string[]): unknown {
  for (const p of paths) {
    let cur: unknown = obj;
    for (const seg of p.split('.')) {
      if (cur === null || typeof cur !== 'object') { cur = undefined; break; }
      cur = (cur as Record<string, unknown>)[seg];
    }
    if (cur !== undefined && cur !== null && cur !== '') return cur;
  }
  return undefined;
}

export function normalizeVideo(raw: Record<string, unknown>): TikTokVideo {
  const created = num(pick(raw, 'createTime', 'createTimeISO', 'createTimestamp'));
  /* Actors emit either epoch seconds or an ISO string. Anything under
     10^12 is seconds; an unparseable value becomes null, never Date.now(),
     which would make every video look brand new and trip the +25 band. */
  let createTimeMs: number | null = null;
  const rawCreated = pick(raw, 'createTimeISO', 'createTime', 'createTimestamp');
  if (typeof rawCreated === 'string') {
    const ms = Date.parse(rawCreated);
    createTimeMs = Number.isNaN(ms) ? null : ms;
  } else if (created > 0) {
    createTimeMs = created < 1e12 ? created * 1000 : created;
  }

  const tags = pick(raw, 'hashtags') as unknown;
  const hashtags = Array.isArray(tags)
    ? tags.map(h => String(
        typeof h === 'string' ? h : (h as Record<string, unknown>)?.name ?? '',
      ).toLowerCase()).filter(Boolean)
    : [];

  return {
    id: String(pick(raw, 'id', 'videoId', 'awemeId') ?? ''),
    text: String(pick(raw, 'text', 'desc', 'description', 'title') ?? ''),
    playCount: num(pick(raw, 'playCount', 'stats.playCount', 'videoMeta.playCount')),
    diggCount: num(pick(raw, 'diggCount', 'stats.diggCount')),
    commentCount: num(pick(raw, 'commentCount', 'stats.commentCount')),
    shareCount: num(pick(raw, 'shareCount', 'stats.shareCount')),
    collectCount: num(pick(raw, 'collectCount', 'stats.collectCount')),
    createTimeMs,
    authorName: String(pick(raw, 'authorMeta.name', 'author.uniqueId', 'authorName', 'author') ?? ''),
    authorFans: num(pick(raw, 'authorMeta.fans', 'author.followerCount', 'authorStats.followerCount')),
    hashtags,
    cover: String(pick(raw, 'covers.default', 'videoMeta.coverUrl', 'covers.origin', 'cover') ?? ''),
    webUrl: String(pick(raw, 'webVideoUrl', 'shareUrl', 'url') ?? ''),
  };
}

export async function readTikTokDataset(
  datasetId: string, limit = MAX_TIKTOK_ITEMS,
): Promise<TikTokVideo[]> {
  const cap = Math.max(1, Math.floor(limit));
  const t = await token();
  const res = await fetch(
    `${API}/datasets/${datasetId}/items?token=${encodeURIComponent(t)}&limit=${cap}&clean=true`,
  );
  if (!res.ok) throw new Error(`TikTok dataset fetch failed ${res.status}`);
  const raw = await res.json() as Record<string, unknown>[];

  /* Same silent-failure class as the Ad Library actor — a 200 with an
     empty body means the actor broke, not that TikTok has no videos
     about pet hair. Threshold is lower because the run cap is 200, and
     never above the caller's own budget: asking for 20 items and then
     failing the run for returning fewer than 5%-of-200 would be absurd.
     The 'tiktok' profile matters — the default (Facebook) one tests
     `ad_archive_id`, which no TikTok video has ever had, so every
     healthy run failed 5/5. */
  assertActorHealth(raw, 'tiktok', Math.min(5, cap), 'tiktok');

  /* Final truncation. `?limit=` already caps the read, but the caller's
     budget is the contract and a dataset is cheap to over-read. */
  return raw.map(normalizeVideo).filter(v => v.id || v.text).slice(0, cap);
}
