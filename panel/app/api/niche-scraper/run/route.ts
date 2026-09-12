import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSetting } from '@/lib/db';
import {
  buildSupplierQuery, matchProducts, applySupplierGate,
  type MatchTarget,
} from '@/lib/supplier-match';
/* Apify HTTP calls live in the adapter so the market-gap scanner and
   this scraper share one implementation of the billing fences. */
import {
  startRun, checkRun, readDataset, readDiscoveryDataset, ActorHealthError,
} from '@/lib/ad-sources/apify';
/* Supplier waterfall, used here only for the cheap pre-Pass-2 seed gate. */
import { gateSeeds } from '@/lib/suppliers';
import { buildAdLibraryUrl } from '@/lib/ad-sources/types';
/* Ad-analysis machinery lives in lib/ so the nightly cron can reuse it —
   Next.js route files may only export HTTP handlers and route config. */
import {
  analyzeAds,
  MAX_ADS_PASS1, MAX_ADS_PASS2, DATASET_READ_LIMIT,
  MARKETPLACE_CODES, META_AD_SEARCH_TERMS, SUPPLIER_BUDGET_MS, SIGNAL_RANK,
  normalizeProductUrl, extractProductTerms, extractProductNouns, hookQueries, dayIndex,
  type MetaProduct,
} from '@/lib/niche-analyze';
/* TikTok runs as a peer pipeline, not a stage of the Meta one — see the
   header of lib/tiktok-analyze.ts. It is started, polled and analysed
   through its own actions here, and the two only meet at
   ?action=crossref — which cross-references them, it does not merge
   them: the two lists come back separate. */
import {
  TIKTOK_DEFAULT_ITEMS, splitTikTokBudget, tiktokHookQueries,
  startTikTokPass, checkTikTokRun, readTikTokDataset,
  qualifyTikTokVideos, analyzeTikTokVideos, extractTikTokProductTerms, crossrefPlatforms,
  type TikTokProduct, type MergedProduct,
} from '@/lib/tiktok-analyze';
import { clampTikTokItems } from '@/lib/ad-sources/tiktok';
import { filterSeenProducts, rememberShownProducts } from '@/lib/product-visibility-store';
import { nicheVisibilityInput, tiktokVisibilityInput } from '@/lib/product-visibility-adapters';

/* Session rows for the TikTok leg are parked under a suffixed niche key
   so the Meta lookups (`WHERE niche = ?`, latest row) keep resolving to
   Meta results. The crossref writes BOTH lists back under the plain key
   as `{ facebook, tiktok }`, which is what `?action=supplier` then
   enriches — each list still ranked and displayed on its own. */
const ttKey = (niche: string) => `${niche}::tiktok`;

/* Per-list cap, applied to Facebook and TikTok separately. */
const TOP_PER_PLATFORM = 20;

/* Which hook phrase represents each category this run — one shared
   index for BOTH legs (Ad Library + TikTok), so a manual run and that
   night's cron run pick the same phrases. See dayIndex(). */
const rotationForToday = () => dayIndex();

export const maxDuration = 55;

/* ═══════════════════════════════════════════════════════════════
   ASYNC ENDPOINTS (all under 55s, Vercel Hobby safe)
   ═══════════════════════════════════════════════════════════════ */

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json() as {
    niche: string; market: string; twoPass?: boolean; tiktok?: boolean;
    tiktokLimit?: number;
  };
  /* twoPass defaults ON. It is the mode that actually finds products —
     Pass 1 only buys hook ads, Pass 2 searches the product nouns those
     ads revealed — so defaulting it off meant the common case was the
     weak one. Explicit `false` from the client still disables it. */
  const { niche, market, twoPass = true, tiktok = true } = body;
  const tiktokLimit = clampTikTokItems(body.tiktokLimit ?? TIKTOK_DEFAULT_ITEMS);
  const ttBudget = splitTikTokBudget(tiktokLimit, twoPass);

  const apifyToken = await getSetting('apify_api_token');
  if (!apifyToken) {
    return NextResponse.json({ error: 'Apify API token not configured. Go to Settings to add it.' }, { status: 400 });
  }

  const countryCode = MARKETPLACE_CODES[market] ?? 'US';
  const nicheKey = niche === 'all' ? 'all' : niche.toLowerCase();

  const rotation = rotationForToday();

  try {
    /* The 'all' niche now draws one phrase per hook CATEGORY (six URLs,
       same bill as the old flat list) with the representative phrase
       rotating daily. Per-niche term lists are unchanged. */
    const terms = (
      nicheKey === 'all'
        ? hookQueries(rotation)
        : META_AD_SEARCH_TERMS[nicheKey] ?? hookQueries(rotation)
    ).slice(0, 6);
    const urls = terms.map(t => buildAdLibraryUrl(t, countryCode));
    const job = await startRun(urls, MAX_ADS_PASS1);

    /* TikTok starts in the same request but is INDEPENDENT: its own
       hooks, its own dataset, its own failure mode. A broken TikTok
       actor must not take the Meta leg down with it, so a start failure
       is reported and the scan continues Meta-only. */
    let tiktokJob: { jobId: string; datasetId: string; plan?: { projectedItems: number } } | null = null;
    let tiktokError: string | null = null;
    if (tiktok) {
      try {
        tiktokJob = await startTikTokPass(tiktokHookQueries(rotation, nicheKey), ttBudget.pass1);
      } catch (e) {
        tiktokError = (e as Error).message;
      }
    }

    return NextResponse.json({
      runId: job.jobId,
      datasetId: job.datasetId,
      market: countryCode,
      niche: nicheKey,
      twoPass,
      phase: 'pass1',
      tiktokRunId: tiktokJob?.jobId ?? null,
      tiktokDatasetId: tiktokJob?.datasetId ?? null,
      /* Echoed back so the client can pass it to every follow-up GET.
         Both ends then recompute the same split from the same two
         numbers — no server-side session state to go stale. */
      tiktokLimit,
      tiktokPass1Items: ttBudget.pass1,
      tiktokPass2Items: ttBudget.pass2,
      tiktokProjectedItems: tiktokJob?.plan?.projectedItems ?? 0,
      tiktokError,
    });
  } catch (e) {
    return NextResponse.json({ error: (e as Error).message }, { status: 500 });
  }
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const action = searchParams.get('action');
  const runId = searchParams.get('runId');
  const datasetId = searchParams.get('datasetId');
  const market = searchParams.get('market') ?? 'US';
  const nicheKey = searchParams.get('niche') ?? 'all';
  const twoPass = searchParams.get('twoPass') === 'true';
  const pass1DatasetId = searchParams.get('pass1DatasetId');
  const tiktokRunId = searchParams.get('tiktokRunId');
  const tiktokDatasetId = searchParams.get('tiktokDatasetId');
  const tiktokPass1DatasetId = searchParams.get('tiktokPass1DatasetId');
  /* Recomputed, not trusted from the client as two independent numbers:
     the client sends the same budget + twoPass it opened the run with,
     and the split arithmetic lives in one place. */
  const ttBudget = splitTikTokBudget(
    clampTikTokItems(searchParams.get('tiktokLimit') ?? TIKTOK_DEFAULT_ITEMS),
    twoPass,
  );

  const apifyToken = await getSetting('apify_api_token');
  if (!apifyToken) {
    return NextResponse.json({ error: 'Apify API token not configured.' }, { status: 400 });
  }

  /* ── status: check Apify run (~1s) ── */
  if (action === 'status') {
    if (!runId) return NextResponse.json({ error: 'Missing runId' }, { status: 400 });
    const status = await checkRun(runId);
    return NextResponse.json({ status: status.raw, datasetId: status.datasetId });
  }

  /* ── pass2: start two-pass search from pass1 results ── */
  if (action === 'pass2') {
    if (!pass1DatasetId) return NextResponse.json({ error: 'Missing pass1DatasetId' }, { status: 400 });
    const pass2Deadline = Date.now() + 35_000;   // handler cap is 55s
    try {
      const pass1Ads = await readDiscoveryDataset(
        pass1DatasetId, DATASET_READ_LIMIT, 'pass1',
      );
      // Prefer real product-page titles; fall back to body bigrams only
      // when Pass 1 returned nothing with a usable link_title.
      let productNouns = extractProductTerms(pass1Ads);
      let seedSource: 'product_titles' | 'body_bigrams' = 'product_titles';
      if (productNouns.length === 0) {
        productNouns = extractProductNouns(pass1Ads);
        seedSource = 'body_bigrams';
      }
      if (productNouns.length === 0) {
        return NextResponse.json({ skip: true, reason: 'No product nouns found' });
      }
      /* ── Supplier gate, BEFORE the expensive pass ──────────────
         Pass 2 is the bill: N seeds × MAX_ADS_PASS2 ads. Asking the
         supplier waterfall "can this even be sourced?" costs a few
         throttled keyword searches and removes seeds whose winner we
         could never fulfil anyway.

         Deliberately advisory: gateSeeds() keeps everything when no
         supplier is configured, when the budget runs out, or when every
         seed comes back empty (a CJ outage must not silently produce a
         scan that finds nothing). Dropped seeds are reported so the UI
         can say *why* a term disappeared. */
      const gate = await gateSeeds(productNouns, pass2Deadline);
      const seeds = gate.kept.length > 0 ? gate.kept : productNouns;

      const countryCode = MARKETPLACE_CODES[market] ?? 'US';
      const pass2Urls = seeds.map(t => buildAdLibraryUrl(t, countryCode));
      const job = await startRun(pass2Urls, MAX_ADS_PASS2);
      return NextResponse.json({
        runId: job.jobId,
        datasetId: job.datasetId,
        productNouns: seeds,
        seedSource,
        supplierGate: {
          bypassed: gate.bypassed,
          dropped: gate.dropped,
          kept: gate.kept.length,
        },
      });
    } catch (e) {
      if (e instanceof ActorHealthError) {
        return NextResponse.json({ error: e.message, actorHealth: false }, { status: 502 });
      }
      return NextResponse.json({ error: (e as Error).message }, { status: 500 });
    }
  }

  /* ── results: fetch dataset → filter → hash → cluster → score (~20-40s) ── */
  if (action === 'results') {
    if (!datasetId) return NextResponse.json({ error: 'Missing datasetId' }, { status: 400 });
    try {
      /* Fetch dataset(s). The primary read is health-checked: a 200 with
         an empty or field-less payload means the actor broke, not that
         the niche is empty, and the two must not look alike downstream. */
      let allAds = await readDiscoveryDataset(datasetId, DATASET_READ_LIMIT, 'results');

      if (twoPass && pass1DatasetId && pass1DatasetId !== datasetId) {
        try {
          const pass1Ads = await readDataset(pass1DatasetId, DATASET_READ_LIMIT);
          allAds = [...pass1Ads, ...allAds];
        } catch { /* Non-fatal */ }
      }

      // Load previous session for domain-count diff
      let prevDomainsByKey: Map<string, number> | undefined;
      try {
        const result = await execute(
          'SELECT data_json FROM niche_scrape_sessions WHERE niche = ? ORDER BY id DESC LIMIT 1',
          [nicheKey],
        );
        const row = (result.rows as unknown as Record<string, unknown>[])?.[0];
        if (row?.data_json) {
          const prev = JSON.parse(String(row.data_json)) as {
            products?: { storeLink?: string; name?: string; distinctDomains?: number }[];
          };
          if (prev.products?.length) {
            prevDomainsByKey = new Map();
            for (const p of prev.products) {
              const key = normalizeProductUrl(p.storeLink ?? '') || (p.name ?? '').toLowerCase();
              if (key && p.distinctDomains !== undefined) prevDomainsByKey.set(key, p.distinctDomains);
            }
          }
        }
      } catch { /* Non-fatal */ }

      // Filter → hash → cluster → score → suppress products shown recently.
      const analyzed = await analyzeAds(allAds, market, prevDomainsByKey);
      const visibility = await filterSeenProducts(
        session.userId, 'facebook', analyzed.products, nicheVisibilityInput,
      );
      const products = visibility.fresh;
      const rejected = analyzed.rejected;

      // Persist session
      try {
        await execute(`
          INSERT INTO niche_scrape_sessions (niche, sources, video_count, cluster_count, data_json)
          VALUES (?, ?, ?, ?, ?)
        `, [
          nicheKey,
          JSON.stringify(['meta_ads']),
          allAds.length,
          products.length,
          JSON.stringify({ products, totalAds: allAds.length }),
        ]);
        await execute(`
          DELETE FROM niche_scrape_sessions
          WHERE id NOT IN (SELECT id FROM niche_scrape_sessions ORDER BY id DESC LIMIT 20)
        `);
      } catch { /* Non-fatal */ }

      await rememberShownProducts(session.userId, products, nicheVisibilityInput);

      return NextResponse.json({
        products,
        stats: {
          totalAdsScraped: allAds.length,
          distinctAdvertisers: new Set(allAds.map(a => String(a.page_id || a.page_name))).size,
          productsFound: products.length,
          multiSellerProducts: products.filter(p => p.distinctDomains >= 2).length,
          testNow: products.filter(p => p.signal === 'test').length,
          investigate: products.filter(p => p.signal === 'investigate').length,
          watch: products.filter(p => p.signal === 'watch').length,
          seenBefore: visibility.skipped,
          rejected,
        },
        market,
        niche: nicheKey,
      });
    } catch (e) {
      return NextResponse.json({
        error: (e as Error).message,
        /* Distinguishes "the scraper is broken" from "this niche is
           thin", which look identical in an empty product list. */
        actorHealth: e instanceof ActorHealthError ? false : undefined,
        products: [],
        stats: { totalAdsScraped: 0, distinctAdvertisers: 0, productsFound: 0, testNow: 0, investigate: 0, watch: 0, rejected: { domain: 0, offerType: {} } },
      }, { status: e instanceof ActorHealthError ? 502 : 500 });
    }
  }

  /* ═══════════════════════════════════════════════════════════════
     TIKTOK LEG — same shape as the Meta actions above (status → pass2 →
     results), deliberately separate endpoints so a TikTok failure never
     touches Meta results. Merge is the only place they meet.
     ═══════════════════════════════════════════════════════════════ */

  if (action === 'tiktok-status') {
    if (!tiktokRunId) return NextResponse.json({ error: 'Missing tiktokRunId' }, { status: 400 });
    const status = await checkTikTokRun(tiktokRunId);
    return NextResponse.json({ status: status.raw, datasetId: status.datasetId, failed: status.failed });
  }

  if (action === 'tiktok-pass2') {
    if (!tiktokPass1DatasetId) return NextResponse.json({ error: 'Missing tiktokPass1DatasetId' }, { status: 400 });
    const deadline = Date.now() + 35_000;
    try {
      const videos = await readTikTokDataset(tiktokPass1DatasetId, ttBudget.pass1);
      const seedTerms = extractTikTokProductTerms(videos);
      if (seedTerms.length === 0) {
        return NextResponse.json({ skip: true, reason: 'No repeated product terms in TikTok Pass 1' });
      }
      /* Same supplier pre-check as the Meta pass, for the same reason:
         Pass 2 is the bill, and a term nothing can fulfil is not worth
         scraping. Advisory — see gateSeeds(). */
      const gate = await gateSeeds(seedTerms, deadline);
      const seeds = gate.kept.length > 0 ? gate.kept : seedTerms;
      /* Pass 2 spends only what Pass 1 left of the single budget. If the
         user asked for a limit so small that the split leaves nothing,
         skip the run rather than start a billed one that returns noise. */
      if (ttBudget.pass2 < 1) {
        return NextResponse.json({ skip: true, reason: 'TikTok item budget exhausted by Pass 1' });
      }
      const job = await startTikTokPass(seeds, ttBudget.pass2);
      return NextResponse.json({
        tiktokRunId: job.jobId,
        tiktokDatasetId: job.datasetId,
        productNouns: seeds,
        tiktokPass2Items: ttBudget.pass2,
        supplierGate: { bypassed: gate.bypassed, dropped: gate.dropped, kept: gate.kept.length },
      });
    } catch (e) {
      if (e instanceof ActorHealthError) {
        return NextResponse.json({ error: e.message, actorHealth: false }, { status: 502 });
      }
      return NextResponse.json({ error: (e as Error).message }, { status: 500 });
    }
  }

  if (action === 'tiktok-results') {
    if (!tiktokDatasetId) return NextResponse.json({ error: 'Missing tiktokDatasetId' }, { status: 400 });
    try {
      /* Single-pass runs never started a Pass 2, so tiktokDatasetId IS
         the Pass 1 dataset and gets the whole budget. */
      const readCap = ttBudget.pass2 > 0 ? ttBudget.pass2 : ttBudget.pass1;
      let videos = await readTikTokDataset(tiktokDatasetId, readCap);
      if (tiktokPass1DatasetId && tiktokPass1DatasetId !== tiktokDatasetId) {
        try {
          videos = [...await readTikTokDataset(tiktokPass1DatasetId, ttBudget.pass1), ...videos];
        } catch { /* Non-fatal — Pass 2 alone is still a result */ }
      }
      /* Belt and braces on the sum: pass1 + pass2 == the user's number by
         construction, but the two reads are independent HTTP calls and
         the contract the user sees is the total. */
      videos = videos.slice(0, ttBudget.pass1 + ttBudget.pass2);

      /* Hard gate before clustering/scoring. Claude vision is bounded to
         product-like candidates; views are not an input to candidate
         selection and cannot rescue a non-product video. */
      const qualification = await qualifyTikTokVideos(videos);
      const analyzed = analyzeTikTokVideos(qualification.videos);
      const visibility = await filterSeenProducts(
        session.userId, 'tiktok', analyzed.products, tiktokVisibilityInput,
      );
      const products = visibility.fresh;
      const rejected = { ...analyzed.rejected, ...qualification.rejected };

      /* Parked under the suffixed key so the Meta session lookups are
         untouched; ?action=crossref reads it back. */
      try {
        await execute(`
          INSERT INTO niche_scrape_sessions (niche, sources, video_count, cluster_count, data_json)
          VALUES (?, ?, ?, ?, ?)
        `, [
          ttKey(nicheKey), JSON.stringify(['tiktok']),
          videos.length, products.length,
          JSON.stringify({
            products,
            totalVideos: videos.length,
            qualifiedVideos: qualification.videos.length,
            productGateRejected: qualification.rejected,
          }),
        ]);
      } catch { /* Non-fatal */ }

      await rememberShownProducts(session.userId, products, tiktokVisibilityInput);

      return NextResponse.json({
        products,
        stats: {
          totalVideosScraped: videos.length,
          productQualifiedVideos: qualification.videos.length,
          distinctCreators: new Set(qualification.videos.map(v => v.authorName).filter(Boolean)).size,
          productsFound: products.length,
          multiCreatorProducts: products.filter(p => p.distinctCreators >= 3).length,
          seenBefore: visibility.skipped,
          rejected,
        },
        niche: nicheKey,
      });
    } catch (e) {
      return NextResponse.json({
        error: (e as Error).message,
        actorHealth: e instanceof ActorHealthError ? false : undefined,
        products: [],
      }, { status: e instanceof ActorHealthError ? 502 : 500 });
    }
  }

  /* ── crossref: cross-reference the two finished lists ───────────
     Reads the latest persisted list from each leg rather than taking
     them in the request body, so a page reload between the legs does
     not lose a paid scan. Either side may legitimately be missing — one
     platform's results are still results.

     NOT a merge. A product found on both platforms produces two rows —
     one in each list — carrying the same [FB+TT ✓] badge and NO score
     bonus. Facebook ranks on distinct advertising domains, TikTok on
     distinct creators and plays; a single ordering over both would be
     comparing two different measurements, and the winner of that
     comparison is whichever platform happens to score higher, not the
     better product. `merge` stays accepted so an open tab from before
     the rename does not 400.
     ─────────────────────────────────────────────────────────────── */
  if (action === 'crossref' || action === 'merge') {
    try {
      const load = async <T,>(key: string): Promise<T[]> => {
        const r = await execute(
          'SELECT data_json FROM niche_scrape_sessions WHERE niche = ? ORDER BY id DESC LIMIT 1',
          [key],
        );
        const row = (r.rows as unknown as Record<string, unknown>[])?.[0];
        if (!row?.data_json) return [];
        const parsed = JSON.parse(String(row.data_json)) as { products?: T[] };
        return parsed.products ?? [];
      };

      const [fbProducts, ttProducts] = await Promise.all([
        load<MetaProduct>(nicheKey),
        load<TikTokProduct>(ttKey(nicheKey)),
      ]);

      if (fbProducts.length === 0 && ttProducts.length === 0) {
        return NextResponse.json({ error: 'Nothing to cross-reference — run a scan first' }, { status: 404 });
      }

      const { facebook, tiktok, crossValidated } = crossrefPlatforms(fbProducts, ttProducts);
      /* Each list is capped independently. A weak TikTok run must never
         cost Facebook rows, and vice versa — that is exactly the
         crowding-out a single merged top-20 produced. */
      const fbTop = facebook.slice(0, TOP_PER_PLATFORM);
      const ttTop = tiktok.slice(0, TOP_PER_PLATFORM);

      /* Written back under the plain key so ?action=supplier runs the
         waterfall over both lists, TikTok-only rows included. */
      try {
        await execute(`
          INSERT INTO niche_scrape_sessions (niche, sources, video_count, cluster_count, data_json)
          VALUES (?, ?, ?, ?, ?)
        `, [
          nicheKey, JSON.stringify(['meta_ads', 'tiktok']),
          0, fbTop.length + ttTop.length,
          JSON.stringify({ facebook: fbTop, tiktok: ttTop, crossref: true }),
        ]);
        await execute(`
          DELETE FROM niche_scrape_sessions
          WHERE id NOT IN (SELECT id FROM niche_scrape_sessions ORDER BY id DESC LIMIT 20)
        `);
      } catch { /* Non-fatal */ }

      return NextResponse.json({
        facebook: fbTop,
        tiktok: ttTop,
        stats: {
          facebookOnly: fbTop.filter(p => p.sourceTag === '[FB only]').length,
          tiktokOnly: ttTop.filter(p => p.sourceTag === '[TT only]').length,
          /* Counted from the pairing, not by filtering one list, because
             a cross-validated product appears once on each side. */
          crossValidated,
          productsFound: fbTop.length + ttTop.length,
        },
        niche: nicheKey,
      });
    } catch (e) {
      return NextResponse.json({
        error: (e as Error).message, facebook: [], tiktok: [],
      }, { status: 500 });
    }
  }

  /* ── supplier: CJ match gate over the latest session's products ──
     A separate call rather than part of `results` because CJ throttles
     to ~1 req/sec: twenty products is ~22s of pure waiting, which on top
     of the hashing and O(n²) clustering `results` already does would run
     past Vercel's 55s cap. Same split reasoning as pass2/results.
     ─────────────────────────────────────────────────────────────── */
  if (action === 'supplier') {
    const strict = searchParams.get('strict') === '1';
    const deadline = Date.now() + SUPPLIER_BUDGET_MS;

    try {
      const result = await execute(
        'SELECT id, data_json FROM niche_scrape_sessions WHERE niche = ? ORDER BY id DESC LIMIT 1',
        [nicheKey],
      );
      const row = (result.rows as unknown as Record<string, unknown>[])?.[0];
      if (!row?.data_json) {
        return NextResponse.json({ error: 'No scan results to enrich — run a scan first' }, { status: 404 });
      }

      const session = JSON.parse(String(row.data_json)) as {
        products?: MetaProduct[];
        facebook?: MergedProduct[];
        tiktok?: MergedProduct[];
        totalAds?: number;
      };

      /* Two persisted shapes: a crossref row (`{ facebook, tiktok }`) or
         a single-leg / pre-rename row (`{ products }`). Enrichment runs
         over one flat array of the SAME OBJECT REFERENCES, so writing
         `p.supplier` mutates whichever list the row lives in and the
         lists stay separate on the way back out. */
      const lists: MetaProduct[][] = session.facebook || session.tiktok
        ? [session.facebook ?? [], session.tiktok ?? []]
        : [session.products ?? []];
      const products = lists.flat();
      if (products.length === 0) {
        return NextResponse.json({
          products: [], facebook: [], tiktok: [],
          enriched: 0, skippedForTime: 0, matched: 0, error: null,
        });
      }

      /* Older sessions predate productQuery, so derive a fallback from
         the display name rather than failing the whole pass. */
      const targets: MatchTarget[] = products.map(p => ({
        id: p.id,
        query: p.productQuery || buildSupplierQuery('', p.name),
        imageHash: p.imageHash ?? null,
      }));

      const { matches, enriched, skippedForTime, error } = await matchProducts(targets, deadline);
      if (error) {
        return NextResponse.json({
          error, products, facebook: session.facebook ?? [], tiktok: session.tiktok ?? [],
          enriched: 0, matched: 0,
        }, { status: 400 });
      }

      for (const p of products) {
        const match = matches.get(p.id);
        // Untouched products (deadline hit) keep supplier === null so the
        // UI can show "pending" rather than a false negative.
        if (!match) continue;

        p.supplier = match;
        const { scoreDelta, reasons, downgradeTo } = applySupplierGate(match, strict);
        p.score = Math.max(0, Math.min(100, p.score + scoreDelta));
        p.why = [p.why, ...reasons].filter(Boolean).join(' · ');
        if (downgradeTo && SIGNAL_RANK[p.signal] > SIGNAL_RANK[downgradeTo]) {
          p.signal = downgradeTo;
        }
      }

      /* Re-rank inside each list. The supplier gate moves scores, so the
         order can change — but only against the other rows on the same
         platform. */
      for (const list of lists) list.sort((a, b) => b.score - a.score);
      products.sort((a, b) => b.score - a.score);

      try {
        await execute(
          'UPDATE niche_scrape_sessions SET data_json = ? WHERE id = ?',
          /* `session` still holds the very arrays that were sorted in
             place, so this persists the enriched, re-ranked shape it was
             read in — crossref or legacy. */
          [JSON.stringify(session.products ? { ...session, products } : session), Number(row.id)],
        );
      } catch { /* Non-fatal — the response still carries the enrichment */ }

      return NextResponse.json({
        /* Both shapes are returned: `facebook`/`tiktok` for the two-tab
           UI, `products` for anything still reading a flat list. */
        facebook: session.facebook ?? [],
        tiktok: session.tiktok ?? [],
        products,
        enriched,
        skippedForTime,
        matched: products.filter(p => p.supplier?.matched).length,
        imageConfirmed: products.filter(p => p.supplier?.method === 'image').length,
        strict,
        error: null,
      });
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message, products: [] }, { status: 500 });
    }
  }

  return NextResponse.json({
    error: 'Invalid action. Use: status, pass2, results, supplier, '
      + 'tiktok-status, tiktok-pass2, tiktok-results, crossref',
  }, { status: 400 });
}
