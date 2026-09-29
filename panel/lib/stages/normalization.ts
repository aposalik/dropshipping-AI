/* NORMALIZATION stage — flatten raw_ads into the normalized_ads shape
   the rest of the pipeline reads.

   Idempotent: only processes raw_ads that don't have a normalized_ads
   row yet. Safe to re-run. */

import { execute } from '@/lib/db';
import {
  ensureResearchSchema, getRun, type RunState,
} from '@/lib/research-runs-store';
import type { StageOutcome } from './dispatcher';

const STAGE: RunState = 'NORMALIZATION';

/* Candidate-ad age window per spec Part 4. Ads outside 14-60 days
   active are not scored as CANDIDATES but their raw_ads row is kept —
   advertiser-history queries in Phase 4 need the older ones. */
const MIN_CANDIDATE_DAYS = 14;
const MAX_CANDIDATE_DAYS = 60;

/* Domains that never represent a dropship opportunity — retailers,
   marketplaces, and blocked-response hosts. If Meta's Ad Library shows
   an ad linking here, the "product" is either a retailer catalogue
   entry or an anti-bot page. Both are noise. */
export const BLOCKED_DOMAINS = new Set([
  /* Retail giants */
  'walmart.com', 'target.com', 'amazon.com', 'amazon.co.uk', 'amazon.de',
  'ebay.com', 'ebay.co.uk', 'aliexpress.com', 'aliexpress.us',
  'wayfair.com', 'homedepot.com', 'lowes.com', 'costco.com',
  'bestbuy.com', 'ikea.com', 'etsy.com', 'temu.com', 'shein.com',
  /* Social + platforms */
  'facebook.com', 'instagram.com', 'tiktok.com', 'youtube.com',
  /* App stores — reviewer's "apps.apple.com labelled Pet Hair" case */
  'apps.apple.com', 'play.google.com', 'itunes.apple.com', 'apple.com',
  /* Link-in-bio aggregators — never a real product page */
  'linktr.ee', 'linkin.bio', 'beacons.ai', 'taplink.cc', 'bit.ly',
  'tinyurl.com', 'lnk.bio', 'campsite.bio', 'stan.store',
]);

/* Path fragments that mean the landing isn't a product page. */
export const BLOCKED_PATH_FRAGMENTS = [
  /* Content / editorial */
  '/blog/', '/blogs/', '/news/', '/article/', '/articles/', '/press/',
  /* Bot / access-denied */
  '/blocked', '/robot', '/challenge', '/captcha', '/waf',
  /* Boilerplate pages */
  '/policies/', '/policy/', '/pages/faq', '/pages/about', '/pages/news',
  '/help/', '/support/', '/faq', '/terms',
  /* Lead-gen / legal / advertorial (reviewer's advocatealliancegroup/lawsuit) */
  '/lawsuit', '/legal-help', '/lead', '/leads/', '/apply',
  '/survey', '/quiz', '/sweepstakes', '/giveaway',
  '/advertorial', '/sponsored',
];

/* Title fragments that unmask non-product landings — bot-check pages,
   review widgets, category pages, template placeholders. */
export const BLOCKED_TITLE_PATTERNS: RegExp[] = [
  /^\s*(are you|robot or|verify|checking your|access denied|bot check|human verification)/i,
  /^\s*\d+(\.\d+)?\s*\/\s*\d+\s*(excellent|great|good|perfect)/i,
  /verified reviews|trustpilot|reviews\.io/i,
  /^shop\s+all|^all products/i,
  /page not found|404|error/i,
  /^\s*403(\s+forbidden)?/i,          // reviewer's "403 Forbidden" case
  /^coming soon|under construction|maintenance mode/i,
  /^\d+ reasons why|^why (you|we)|^top \d+/i,   // advertorial hook titles ("13 Reasons Why...")
];

/* Exported so landing-observe can re-run the same checks post-redirect. */
export function isBlockedByDomain(domain: string | null | undefined): boolean {
  return !!domain && BLOCKED_DOMAINS.has(domain);
}
export function isBlockedByPath(url: string | null | undefined): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return BLOCKED_PATH_FRAGMENTS.some(f => lower.includes(f));
}
export function isBlockedByTitle(title: string | null | undefined): boolean {
  if (!title) return false;
  return BLOCKED_TITLE_PATTERNS.some(re => re.test(title));
}

export async function runNormalization(runId: number): Promise<StageOutcome> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);

  const raws = await execute(
    `SELECT r.id AS raw_id, r.external_ad_id, r.page_id, r.query_id, r.payload_json
       FROM raw_ads r
  LEFT JOIN normalized_ads n ON n.raw_ad_id = r.id
      WHERE r.run_id = ? AND n.id IS NULL`,
    [runId],
  );

  /* Funnel instrumentation — each excluded ad increments a reason
     counter so the operator can see where 890 ads vanish, per the
     reviewer's #1 priority. */
  let normalized = 0;
  let excluded = 0;
  let inWindow = 0;
  const excludeReasons: Record<string, number> = {
    no_landing_url: 0,
    no_ad_text: 0,
    template_placeholder: 0,
    blocked_domain: 0,
    blocked_path: 0,
    blocked_title: 0,
  };

  for (const r of raws.rows) {
    const payload = safeParse<Record<string, unknown>>(r['payload_json'] as string, {});
    const snap = (payload['snapshot'] ?? {}) as Record<string, unknown>;
    const body = (snap['body'] ?? {}) as Record<string, unknown>;

    const startDate = extractStartDate(payload);
    const endDate = extractEndDate(payload);
    const daysRunning = computeDaysRunning(startDate, endDate);
    const active = endDate === null;
    const landingUrl = String(snap['link_url'] ?? '') || null;
    const landingDomain = landingUrl ? extractDomain(landingUrl) : null;
    const cta = String(snap['cta_text'] ?? '') || null;
    const creativeType = detectCreativeType(snap);
    const creativeUrl = extractCreativeUrl(snap);
    const adText = String(body['text'] ?? '');
    /* Headline cascade: snapshot.title → first line of ad_text → page name.
       Many ads have title=null; falling back to the first sentence keeps
       clustering's token overlap useful. */
    const rawTitle = String(snap['title'] ?? '').trim();
    const headline = rawTitle
      || firstSentence(adText)
      || String(snap['page_name'] ?? payload['page_name'] ?? '')
      || null;
    const description = String(snap['caption'] ?? snap['link_description'] ?? '') || null;
    const pageName = String(payload['page_name'] ?? snap['page_name'] ?? '') || null;

    /* Candidate window is exclusive of both ends by convention here —
       exactly 14 = included, exactly 60 = included. */
    const inCandidateWindow = daysRunning >= MIN_CANDIDATE_DAYS && daysRunning <= MAX_CANDIDATE_DAYS;
    if (inCandidateWindow) inWindow++;

    /* Exclusion ladder — each rejection increments a reason counter so
       the funnel is inspectable. Order matters: cheapest checks first. */
    if (!landingUrl)                          { excluded++; excludeReasons.no_landing_url++; continue; }
    if (!adText)                              { excluded++; excludeReasons.no_ad_text++; continue; }
    if (isTemplatePlaceholder(headline) || isTemplatePlaceholder(adText)) {
      excluded++; excludeReasons.template_placeholder++; continue;
    }
    if (landingDomain && BLOCKED_DOMAINS.has(landingDomain)) {
      excluded++; excludeReasons.blocked_domain++; continue;
    }
    if (landingUrl && hasBlockedPath(landingUrl)) {
      excluded++; excludeReasons.blocked_path++; continue;
    }
    if (headline && hasBlockedTitle(headline)) {
      excluded++; excludeReasons.blocked_title++; continue;
    }

    await execute(
      `INSERT INTO normalized_ads
         (raw_ad_id, run_id, query_id, external_ad_id, page_id, page_name,
          country, start_date, end_date, active, days_running,
          ad_text, headline, description, cta, landing_url, landing_domain,
          creative_type, creative_url)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        Number(r['raw_id']),
        runId,
        r['query_id'] !== null ? Number(r['query_id']) : null,
        r['external_ad_id'] as string ?? null,
        r['page_id'] as string ?? null,
        pageName,
        run.country,
        startDate,
        endDate,
        active ? 1 : 0,
        daysRunning,
        adText.slice(0, 4000),
        headline,
        description,
        cta,
        landingUrl,
        landingDomain,
        creativeType,
        creativeUrl,
      ],
    );
    normalized++;
  }

  return {
    done: true,
    progress: {
      normalized, excluded, inCandidateWindow: inWindow,
      source: raws.rows.length,
      /* Funnel breakdown — where every rejected ad went. */
      excludedBy: excludeReasons,
    },
    costUsd: 0,
  };
}

function hasBlockedPath(url: string): boolean {
  return isBlockedByPath(url);
}

function hasBlockedTitle(title: string): boolean {
  return isBlockedByTitle(title);
}

/* ─── Helpers ────────────────────────────────────────────────── */

function extractStartDate(payload: Record<string, unknown>): string | null {
  const snap = (payload['snapshot'] ?? {}) as Record<string, unknown>;
  const raw = payload['start_date'] ?? snap['creation_time'] ?? snap['start_date'];
  return toIso(raw);
}

function extractEndDate(payload: Record<string, unknown>): string | null {
  const snap = (payload['snapshot'] ?? {}) as Record<string, unknown>;
  const raw = payload['end_date'] ?? snap['end_date'];
  return toIso(raw);
}

function toIso(raw: unknown): string | null {
  if (!raw) return null;
  const n = Number(raw);
  if (Number.isFinite(n) && n > 0) {
    /* Apify emits UNIX seconds; if it's already ms, this still works. */
    const ms = n > 1e12 ? n : n * 1000;
    return new Date(ms).toISOString();
  }
  const s = String(raw);
  if (/^\d{4}-\d{2}-\d{2}/.test(s)) return s;
  return null;
}

function computeDaysRunning(startIso: string | null, endIso: string | null): number {
  if (!startIso) return 0;
  const start = new Date(startIso).getTime();
  const end = endIso ? new Date(endIso).getTime() : Date.now();
  if (!Number.isFinite(start) || !Number.isFinite(end)) return 0;
  return Math.max(0, Math.floor((end - start) / 86_400_000));
}

function extractDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, '');
  } catch {
    return url;
  }
}

/* Apify's `curious_coder/facebook-ads-library-scraper` puts creatives
   inside ARRAYS on the snapshot — not root fields. Verified against
   real payloads in run 3 (see scripts/diagnose-run.mjs):
     snapshot.videos[]   → { video_hd_url, video_sd_url, video_preview_image_url }
     snapshot.images[]   → { original_image_url, resized_image_url }
     snapshot.cards[]    → carousel entries with their own image/video
   The previous root-level lookups (snap.video_hd_url, snap.original_image_url)
   never fired — that's why 1197 rows landed with creative_url=null. */

function detectCreativeType(snap: Record<string, unknown>): string {
  const videos = snap['videos'];
  const images = snap['images'];
  const cards = snap['cards'];
  if (Array.isArray(videos) && videos.length > 0) return 'video';
  if (Array.isArray(cards) && cards.length > 0) return 'carousel';
  if (Array.isArray(images) && images.length > 0) return 'image';
  return 'unknown';
}

function extractCreativeUrl(snap: Record<string, unknown>): string | null {
  /* Preference order:
     1. Video poster frame — this is what creative-analysis vision-grades.
        video_preview_image_url is a JPEG the ad-library serves, not the
        (fbcdn.net signed, expiring) video URL, so it's stable enough for
        dHash + downstream fetches.
     2. Video HD/SD if no poster.
     3. Image ad's original / resized.
     4. First carousel card's image.
     Falls through null if none. */
  const videos = snap['videos'];
  if (Array.isArray(videos) && videos.length > 0) {
    const first = videos[0] as Record<string, unknown>;
    const url = String(
      first['video_preview_image_url']
      ?? first['video_hd_url']
      ?? first['video_sd_url']
      ?? '',
    );
    if (url) return url;
  }

  const images = snap['images'];
  if (Array.isArray(images) && images.length > 0) {
    const first = images[0] as Record<string, unknown>;
    const url = String(
      first['original_image_url']
      ?? first['resized_image_url']
      ?? '',
    );
    if (url) return url;
  }

  const cards = snap['cards'];
  if (Array.isArray(cards) && cards.length > 0) {
    const first = cards[0] as Record<string, unknown>;
    const url = String(
      first['original_image_url']
      ?? first['resized_image_url']
      ?? first['video_preview_image_url']
      ?? '',
    );
    if (url) return url;
  }

  return null;
}

/* Unrendered Liquid / Shopify template placeholder (e.g. {{product.name}},
   {{cart.total}}). Any ad that shows one is a preview/broken template,
   not a real product to score. */
function isTemplatePlaceholder(text: string | null | undefined): boolean {
  if (!text) return false;
  return /\{\{[^}]{2,60}\}\}/.test(text);
}

/* First 6-8 words of the ad body, terminated at a sentence break. Cheap
   headline substitute when snapshot.title is null. */
function firstSentence(text: string): string {
  if (!text) return '';
  const clean = text.trim().replace(/^\W+/, '');
  const cut = clean.split(/[.!?\n]/, 1)[0];
  const words = cut.split(/\s+/).slice(0, 10).join(' ');
  return words.trim();
}

function safeParse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try { return JSON.parse(json) as T; } catch { return fallback; }
}

/* Reserved for future — silences unused-import warnings until STAGE is
   used by structured logs added in Phase 9. */
void STAGE;
