import { NextRequest, NextResponse } from 'next/server';
import { after } from 'next/server';
import { execute, getSetting } from '@/lib/db';
import { startRun, checkRun, readDataset } from '@/lib/ad-sources/apify';
import { buildAdLibraryUrl, type CountryCode } from '@/lib/ad-sources/types';
import {
  analyzeAds, MAX_ADS_PASS1, DATASET_READ_LIMIT,
  META_AD_SEARCH_TERMS, hookQueries, dayIndex, type MetaProduct,
} from '@/lib/niche-analyze';
import {
  TIKTOK_DEFAULT_ITEMS, splitTikTokBudget, tiktokHookQueries, startTikTokPass,
  checkTikTokRun, readTikTokDataset, qualifyTikTokVideos, analyzeTikTokVideos, crossrefPlatforms,
  type MergedProduct,
} from '@/lib/tiktok-analyze';
import { localizeQueries, type LocalizedTerms } from '@/lib/localize';
import {
  scanCountry, buildScan, TARGET_COUNTRIES,
  type CountryVerdict,
} from '@/lib/market-gap';
import {
  claimNextJob, advance, failJob, filterSeen, markSeen,
  isEnabled, isDryRun, budgetUsd, spentUsd, projectedJobCost, killSwitch,
  acquireLease, releaseLease, PRODUCTS_PER_JOB,
  type AutoJob, type Step,
} from '@/lib/auto-pilot';

export const maxDuration = 55;

/* ═══════════════════════════════════════════════════════════════
   NIGHTLY TICK — one bounded step per invocation

   Vercel Hobby kills a function at 60s. A full night is one Apify
   discovery run plus 10 products × 5 countries = 50 more Apify runs
   and 50 Trends lookups: comfortably an hour of wall time. It cannot
   be a loop inside one request, so it is a state machine in the
   database, and the request does exactly one step.

   The chain is self-driving: each tick returns 202 immediately, does
   its step in `after()`, and then pings itself. The response is sent
   before the work starts, so the caller never waits and the chain
   never nests. If a link breaks — a cold start times out, a deploy
   lands mid-night — the external watchdog re-enters the chain and
   nothing is lost, because all progress is committed to the row
   before the next step begins.
   ═══════════════════════════════════════════════════════════════ */

/* A discovery run that has not finished by now is not going to.
   Apify runs of this size settle in 2-6 minutes. */
const DISCOVER_TIMEOUT_MS = 12 * 60 * 1000;

/* Leaves headroom inside the 55s cap: one scanCountry is an Apify run
   polled up to ~40s plus a Trends call. Past this we stop and let the
   next tick take the following pair rather than risk a kill that
   discards a country we already paid for. */
const STEP_BUDGET_MS = 42_000;

/* The nightly job runs TikTok SINGLE-pass (hooks only — there is no
   seed-mining step in the state machine), so the whole default budget
   goes to Pass 1. Derived from the same splitter the manual flow uses so
   the two can never drift apart. */
const CRON_TIKTOK_ITEMS = splitTikTokBudget(TIKTOK_DEFAULT_ITEMS, false).pass1;

interface JobPayload {
  /* Trimmed products. The full MergedProduct is persisted so the morning
     review and the pool handoff have every field the manual flow has —
     including `platform`, which says which list the row belongs to. */
  products?: MergedProduct[];
  terms?: LocalizedTerms;
  /* Verdicts accumulate here, keyed by product index. */
  verdicts?: Record<string, CountryVerdict[]>;
  /* Ads Apify actually returned, i.e. what we were billed for. */
  apifyAds?: number;
  targets?: CountryCode[];
  startedAt?: number;
  skippedSeen?: number;
  note?: string;
  /* ── TikTok leg ──────────────────────────────────────────────
     Kept in the payload rather than in AutoJob columns because the row
     already carries exactly one apify_run_id/dataset_id pair and that
     pair belongs to the Meta run the watchdog and timeout logic key
     off. A second set of columns for a leg that is allowed to fail
     would be schema churn for no gain. */
  ttRunId?: string;
  ttDatasetId?: string;
  ttStartedAt?: number;
  ttNote?: string;
  ttProductGate?: {
    qualified: number;
    rejected: Record<string, number>;
  };
  /* Meta products parked between discover_analyze and tiktok_crossref.
     `products` stays the FINAL (cross-referenced, deduped, sliced) list
     every later step reads; each row carries `platform`, so finalize can
     split the night back into a Facebook list and a TikTok list without
     any later step needing to know how they were selected. */
  fbProducts?: MetaProduct[];
}

function readPayload(job: AutoJob): JobPayload {
  try { return JSON.parse(job.payload_json || '{}') as JobPayload; }
  catch { return {}; }
}

async function savePayload(id: number, p: JobPayload, patch: Partial<AutoJob> = {}) {
  await advance(id, { payload_json: JSON.stringify(p), ...patch });
}

/* ═══ Steps ═══════════════════════════════════════════════════════ */

async function stepDiscoverStart(job: AutoJob, p: JobPayload) {
  const nicheKey = job.niche.toLowerCase();
  /* Rotate which phrase represents each hook category. run_date is the
     rotation index, so consecutive nights sweep all phrases per category
     instead of re-buying one night's searches forever. Derived through
     the shared dayIndex() so the Ad Library and TikTok legs of this job
     rotate on exactly the same integer. */
  const rotation = dayIndex(job.run_date);
  const terms = (META_AD_SEARCH_TERMS[nicheKey] ?? hookQueries(rotation)).slice(0, 6);
  const urls = terms.map(t => buildAdLibraryUrl(t, job.source_country));

  /* MAX_ADS_PASS1 is the brief's "max 1000 ads". It is passed through
     the adapter, which sets count/limitPerSource/maxItems together —
     the actor has no max_ads field and an unfenced run bills until the
     account balance is gone. */
  const run = await startRun(urls, MAX_ADS_PASS1);

  /* TikTok starts here so both actors run against the wall clock in
     parallel; by the time the Meta dataset is analysed the TikTok one is
     usually finished too. A start failure is recorded and the night
     continues Meta-only — the second source is an enrichment, never a
     precondition. */
  try {
    const tt = await startTikTokPass(tiktokHookQueries(rotation, job.niche), CRON_TIKTOK_ITEMS);
    p.ttRunId = tt.jobId;
    p.ttDatasetId = tt.datasetId;
    p.ttStartedAt = Date.now();
  } catch (e) {
    p.ttNote = `TikTok start failed: ${(e as Error).message}`;
  }

  p.startedAt = Date.now();
  await savePayload(job.id, p, {
    step: 'discover_wait', status: 'running',
    apify_run_id: run.jobId, dataset_id: run.datasetId,
    attempts: 0, error: null,
  });
}

async function stepDiscoverWait(job: AutoJob, p: JobPayload) {
  if (!job.apify_run_id) throw new Error('discover_wait without a run id');

  const status = await checkRun(job.apify_run_id);

  /* Fail fast rather than waiting out the 12-minute timeout on a run
     Apify has already given up on. */
  if (status.failed) {
    throw new Error(`Apify discovery run ${job.apify_run_id} ended as ${status.raw}`);
  }

  if (status.done) {
    /* Apify can reassign the dataset between start and finish, so the
       status value wins over the one recorded at start. */
    await savePayload(job.id, p, {
      step: 'discover_analyze', status: 'running',
      dataset_id: status.datasetId || job.dataset_id,
      attempts: 0,
    });
    return;
  }

  if (p.startedAt && Date.now() - p.startedAt > DISCOVER_TIMEOUT_MS) {
    throw new Error(`Apify discovery run ${job.apify_run_id} still not finished after 12 minutes`);
  }

  /* Not an error and not progress. Touch updated_at so the watchdog can
     tell a slow run apart from a dead chain. */
  await advance(job.id, { status: 'running' });
}

async function stepDiscoverAnalyze(job: AutoJob, p: JobPayload) {
  if (!job.dataset_id) throw new Error('discover_analyze without a dataset id');

  const ads = await readDataset(job.dataset_id, DATASET_READ_LIMIT);
  p.apifyAds = (p.apifyAds ?? 0) + ads.length;

  /* prevDomainsByKey is a manual-flow refinement (it compares against
     the previous session for the same niche/market). The nightly run
     has no prior session of its own, so it is omitted — analyzeAds
     treats it as optional and the collationDelta simply reads null. */
  const { products } = await analyzeAds(ads, job.source_country);

  /* Parked, not picked. Selection waits until the TikTok leg is in,
     because the night's quota is split between the two platforms — a
     Meta-only pick made now would spend the whole quota on Facebook. */
  p.fbProducts = products;
  await savePayload(job.id, p, { step: 'tiktok_crossref', status: 'running', attempts: 0 });
}

/* Waits out the TikTok run, cross-references both lists, then does the
   selection, dedup and budget gate for whatever came back. Reached on
   every night, including ones where TikTok never started — with no
   TikTok products `crossrefPlatforms` returns the Meta list tagged
   [FB only] and an empty TikTok list. */
async function stepTikTokCrossref(job: AutoJob, p: JobPayload) {
  const fb = p.fbProducts ?? [];
  let tt: ReturnType<typeof analyzeTikTokVideos>['products'] = [];

  if (p.ttRunId) {
    const status = await checkTikTokRun(p.ttRunId);
    const expired = p.ttStartedAt !== undefined
      && Date.now() - p.ttStartedAt > DISCOVER_TIMEOUT_MS;

    if (!status.done && !status.failed && !expired) {
      /* Still running. Touch and come back — never block the 55s cap on
         a second actor. */
      await advance(job.id, { status: 'running' });
      return;
    }

    if (status.failed || expired) {
      p.ttNote = `TikTok run ${p.ttRunId} ${expired ? 'timed out' : `ended as ${status.raw}`}`;
    } else {
      try {
        const videos = await readTikTokDataset(
          status.datasetId || p.ttDatasetId || '', CRON_TIKTOK_ITEMS,
        );
        const qualification = await qualifyTikTokVideos(videos);
        const analyzed = analyzeTikTokVideos(qualification.videos);
        tt = analyzed.products;
        p.ttProductGate = {
          qualified: qualification.videos.length,
          rejected: qualification.rejected,
        };
        p.apifyAds = (p.apifyAds ?? 0) + videos.length;
      } catch (e) {
        /* Includes ActorHealthError. A broken TikTok actor degrades the
           night to Meta-only; it does not fail the job. */
        p.ttNote = `TikTok analysis skipped: ${(e as Error).message}`;
      }
    }
  }

  const { facebook, tiktok } = crossrefPlatforms(fb, tt);
  delete p.fbProducts;   // consumed; keeps the payload row small

  /* Both lists arrive ranked by their own table. Dedup runs AFTER that
     ranking, so a night that finds ten repeats still surfaces the
     eleventh-best fresh product rather than returning an empty page —
     and it runs per list, because one shared pass would let Facebook's
     repeats eat TikTok's share of the night. */
  const [fbSeen, ttSeen] = await Promise.all([filterSeen(facebook), filterSeen(tiktok)]);
  const skipped = fbSeen.skipped + ttSeen.skipped;

  /* Half the quota to each platform, with anything the other side
     cannot fill handed over. A fixed half would turn a failed TikTok
     run into a five-product night; a shared top-10 would rank an ad
     score against a plays score, which is the comparison this whole
     change exists to stop making. */
  const half = Math.floor(PRODUCTS_PER_JOB / 2);
  const fbPick = fbSeen.fresh.slice(0, Math.max(half, PRODUCTS_PER_JOB - ttSeen.fresh.length));
  const ttPick = ttSeen.fresh.slice(0, PRODUCTS_PER_JOB - fbPick.length);

  /* One market scan per PRODUCT, not per row. A cross-validated product
     belongs in both lists, but scanning it twice buys the same five
     Apify runs twice — and the Facebook row already carries the
     [FB+TT ✓] badge and the TikTok metrics behind it. */
  const fbIds = new Set(fbPick.map(x => x.id));
  const picked = [
    ...fbPick,
    ...ttPick.filter(x => !x.pairId || !fbIds.has(x.pairId)),
  ];

  p.products = picked;
  p.skippedSeen = skipped;
  p.verdicts = {};
  p.targets = TARGET_COUNTRIES.filter(c => c !== job.source_country);

  if (!picked.length) {
    p.note = skipped
      ? `All ${skipped} candidates were already reviewed`
      : 'Discovery returned no qualifying products';
    await savePayload(job.id, p, { step: 'finalize', status: 'running', attempts: 0 });
    return;
  }

  /* Budget gate, before any per-country spend. Checked here rather than
     at enqueue because only now is the real product count known. */
  const [spent, cap] = await Promise.all([spentUsd(job.run_date), budgetUsd()]);
  const projected = projectedJobCost(picked.length);
  if (spent + projected > cap) {
    await killSwitch(
      `Nightly budget would be exceeded: $${spent.toFixed(2)} spent + $${projected.toFixed(2)} projected > $${cap.toFixed(2)} cap. Automation disabled.`,
    );
    p.note = 'Stopped before scanning: nightly budget cap reached';
    await savePayload(job.id, p, { step: 'finalize', status: 'running', attempts: 0 });
    return;
  }

  await savePayload(job.id, p, { step: 'localize', status: 'running', attempts: 0 });
}

async function stepLocalize(job: AutoJob, p: JobPayload) {
  const products = p.products ?? [];
  const targets = p.targets ?? [];

  /* One batched translation call for the whole night, not one per
     product-country pair. Cached in the DB by lib/localize, so a
     retried night costs nothing. */
  try {
    p.terms = await localizeQueries(
      products.map(x => x.productQuery || x.name).filter(Boolean),
      targets,
    );
  } catch {
    /* Falls back to the English query everywhere. scanCountry marks the
       resulting verdicts medium-confidence on its own, so a translation
       outage degrades the report rather than stopping the night. */
    p.terms = {};
  }

  await savePayload(job.id, p, { step: 'scan', status: 'running', cursor: 0, attempts: 0 });
}

async function stepScan(job: AutoJob, p: JobPayload, deadline: number) {
  const products = p.products ?? [];
  const targets = p.targets ?? [];
  const total = products.length * targets.length;

  let cursor = job.cursor;
  p.verdicts = p.verdicts ?? {};

  /* More than one pair per tick when time allows — the deadline, not a
     fixed count, decides. A slow Apify night does one; a fast one does
     three or four and the night finishes hours earlier. */
  while (cursor < total && Date.now() < deadline) {
    const pi = Math.floor(cursor / targets.length);
    const ci = cursor % targets.length;
    const product = products[pi];
    const country = targets[ci];

    const target = {
      query: product.productQuery || product.name,
      name: product.name,
      imageHash: product.imageHash,
    };
    const localized = p.terms?.[target.query.toLowerCase().trim()]?.[country];

    try {
      const { verdict, apifyAds } = await scanCountry(
        target, country, localized?.length ? localized : [target.query],
      );
      (p.verdicts[String(pi)] ??= []).push(verdict);
      p.apifyAds = (p.apifyAds ?? 0) + apifyAds;
    } catch (e) {
      /* One country failing must not drop it from the report — an
         absent row reads as "no ads there", which is the exact wrong
         conclusion. Record it as an explicit unknown. */
      (p.verdicts[String(pi)] ??= []).push({
        country, adCount: null, distinctAdvertisers: null, imageMatches: 0,
        trendIndex: null, trendDirection: null,
        feasibility: 1, score: null, verdict: 'unknown', confidence: 'low',
        reasons: [`Lookup failed: ${(e as Error).message}`],
        gpsr: false, adLibraryUrl: buildAdLibraryUrl(target.query, country),
        queriesUsed: localized ?? [target.query],
      });
    }

    cursor++;
    /* Committed after every pair. A kill between pairs loses at most
       the one in flight, never the ones already paid for. */
    await savePayload(job.id, p, { cursor, status: 'running', attempts: 0 });
  }

  if (cursor >= total) {
    await savePayload(job.id, p, { step: 'finalize', status: 'running', attempts: 0 });
  }
}

async function stepFinalize(job: AutoJob, p: JobPayload) {
  const products = p.products ?? [];
  const verdicts = p.verdicts ?? {};
  const totalAds = p.apifyAds ?? 0;

  /* Discovery ads are a per-job cost, not a per-product one; attributing
     the whole bill to each row would report 10× the real spend. */
  const perProduct = products.length ? Math.round(totalAds / products.length) : 0;

  for (let i = 0; i < products.length; i++) {
    const product = products[i];
    const scan = buildScan(
      { name: product.name },
      job.source_country as CountryCode,
      verdicts[String(i)] ?? [],
      perProduct,
    );

    await execute(
      `INSERT INTO niche_auto_results
         (run_date, niche, product_json, market_scan, best_market)
       VALUES (?, ?, ?, ?, ?)`,
      [job.run_date, job.niche, JSON.stringify(product), JSON.stringify(scan), scan.best],
    );

    /* Marked seen on publication, not on approval: the point of dedup
       is not showing Salik the same row twice, and it has now been
       shown. The pool handoff re-marks it as 'pooled' (never expires)
       when he accepts it. */
    await markSeen(product.name, product.imageHash, 'shown');
  }

  /* The rows go in flat, each carrying its own `platform` inside
     product_json — that is what lets the morning review split the night
     into a Facebook list and a TikTok list. Splitting here instead would
     need a schema column for something the payload already states. */
  await advance(job.id, {
    step: 'finalize', status: 'done', attempts: 0,
    payload_json: JSON.stringify({
      apifyAds: totalAds, skippedSeen: p.skippedSeen ?? 0,
      products: products.length,
      facebook: products.filter(x => (x.platform ?? 'facebook') === 'facebook').length,
      tiktok: products.filter(x => x.platform === 'tiktok').length,
      note: p.note,
    }),
  });
}

/* ═══ Dispatcher ══════════════════════════════════════════════════ */

type StepHandler = (j: AutoJob, p: JobPayload, deadline: number) => Promise<void>;

const STEPS: Record<Step, StepHandler> = {
  discover_start:   (j, p) => stepDiscoverStart(j, p),
  discover_wait:    (j, p) => stepDiscoverWait(j, p),
  discover_analyze: (j, p) => stepDiscoverAnalyze(j, p),
  tiktok_crossref:  (j, p) => stepTikTokCrossref(j, p),
  localize:         (j, p) => stepLocalize(j, p),
  scan:             stepScan,
  finalize:         (j, p) => stepFinalize(j, p),
};

/* Jobs already parked on the old step name when the rename deployed.
   The step is a plain string in the DB, so without this a mid-flight row
   dispatches to undefined and the night dies at the point where the
   discovery run has already been paid for. */
const LEGACY_STEPS: Record<string, StepHandler> = {
  tiktok_merge: STEPS.tiktok_crossref,
};

/** Runs one step. Returns whether the chain should keep going. */
async function runOneStep(deadline: number): Promise<{ more: boolean; detail: string }> {
  if (!(await isEnabled())) return { more: false, detail: 'automation disabled' };

  const job = await claimNextJob();
  if (!job) return { more: false, detail: 'no pending jobs' };

  if (await isDryRun()) {
    /* Dry run proves the plumbing — rotation, claiming, chaining — with
       zero Apify spend, so the first night can be watched safely. */
    await advance(job.id, {
      status: 'done', step: 'finalize',
      payload_json: JSON.stringify({ dryRun: true, niche: job.niche, source: job.source_country }),
    });
    return { more: true, detail: `dry run: ${job.niche}/${job.source_country}` };
  }

  const payload = readPayload(job);
  const step = job.step;

  try {
    const handler = STEPS[step] ?? LEGACY_STEPS[step as string];
    if (!handler) throw new Error(`unknown step '${step}'`);
    await handler(job, payload, deadline);
  } catch (e) {
    await failJob(job, `${step}: ${(e as Error).message}`);
  }

  return { more: true, detail: `${job.niche}/${job.source_country} @ ${step}` };
}

async function chain(req: NextRequest) {
  const base = process.env.APP_URL || `https://${req.headers.get('host')}`;
  const secret = process.env.CRON_SECRET;
  if (!base || !secret) return;
  try {
    /* Fire and forget. The child answers in milliseconds because it
       does its own work in after() too, so this never nests. */
    await fetch(`${base}/api/niche-scraper/cron/tick`, {
      method: 'POST',
      headers: { authorization: `Bearer ${secret}` },
    });
  } catch { /* the watchdog re-enters the chain */ }
}

function authorized(req: NextRequest): boolean {
  const secret = process.env.CRON_SECRET;
  if (!secret) return false;
  const header = req.headers.get('authorization');
  /* Vercel Cron sends the same bearer when CRON_SECRET is set, so this
     covers the scheduled trigger, the watchdog and the manual button. */
  return header === `Bearer ${secret}`;
}

export async function POST(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  if (!(await acquireLease())) {
    return NextResponse.json({ skipped: 'another tick holds the lease' }, { status: 200 });
  }

  /* Respond first, work after. Keeps the caller — Vercel Cron, the
     watchdog, or the previous link — from waiting on a 45-second step. */
  after(async () => {
    const deadline = Date.now() + STEP_BUDGET_MS;
    let more = false;
    try {
      ({ more } = await runOneStep(deadline));
    } catch { /* never let the chain die on an unexpected throw */ }
    finally {
      await releaseLease();
    }
    if (more) await chain(req);
  });

  return NextResponse.json({ accepted: true }, { status: 202 });
}

/** Read-only status, for the UI panel. */
export async function GET(req: NextRequest) {
  if (!authorized(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }
  const jobs = await execute(
    `SELECT id, run_date, niche, source_country, step, status, cursor, error, attempts, updated_at
     FROM niche_auto_jobs ORDER BY id DESC LIMIT 20`,
  );
  return NextResponse.json({
    enabled: (await getSetting('niche_auto_enabled')) === '1',
    jobs: jobs.rows,
  });
}
