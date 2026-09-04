import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSetting } from '@/lib/db';
import {
  buildSupplierQuery, matchProducts, applySupplierGate,
  type MatchTarget,
} from '@/lib/supplier-match';
/* Apify HTTP calls live in the adapter so the market-gap scanner and
   this scraper share one implementation of the billing fences. */
import { startRun, checkRun, readDataset } from '@/lib/ad-sources/apify';
import { buildAdLibraryUrl } from '@/lib/ad-sources/types';
/* Ad-analysis machinery lives in lib/ so the nightly cron can reuse it —
   Next.js route files may only export HTTP handlers and route config. */
import {
  analyzeAds,
  MAX_ADS_PASS1, MAX_ADS_PASS2, DATASET_READ_LIMIT,
  MARKETPLACE_CODES, META_AD_SEARCH_TERMS, SUPPLIER_BUDGET_MS, SIGNAL_RANK,
  normalizeProductUrl, extractProductTerms, extractProductNouns,
  type MetaProduct,
} from '@/lib/niche-analyze';

export const maxDuration = 55;

/* ═══════════════════════════════════════════════════════════════
   ASYNC ENDPOINTS (all under 55s, Vercel Hobby safe)
   ═══════════════════════════════════════════════════════════════ */

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json() as { niche: string; market: string; twoPass?: boolean };
  const { niche, market, twoPass = false } = body;

  const apifyToken = await getSetting('apify_api_token');
  if (!apifyToken) {
    return NextResponse.json({ error: 'Apify API token not configured. Go to Settings to add it.' }, { status: 400 });
  }

  const countryCode = MARKETPLACE_CODES[market] ?? 'US';
  const nicheKey = niche === 'all' ? 'all' : niche.toLowerCase();

  try {
    const terms = (META_AD_SEARCH_TERMS[nicheKey] ?? META_AD_SEARCH_TERMS.all).slice(0, 6);
    const urls = terms.map(t => buildAdLibraryUrl(t, countryCode));
    const job = await startRun(urls, MAX_ADS_PASS1);

    return NextResponse.json({
      runId: job.jobId,
      datasetId: job.datasetId,
      market: countryCode,
      niche: nicheKey,
      twoPass,
      phase: 'pass1',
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
    try {
      const pass1Ads = await readDataset(pass1DatasetId, DATASET_READ_LIMIT);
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
      const countryCode = MARKETPLACE_CODES[market] ?? 'US';
      const pass2Urls = productNouns.map(t => buildAdLibraryUrl(t, countryCode));
      const job = await startRun(pass2Urls, MAX_ADS_PASS2);
      return NextResponse.json({
        runId: job.jobId,
        datasetId: job.datasetId,
        productNouns,
        seedSource,
      });
    } catch (e) {
      return NextResponse.json({ error: (e as Error).message }, { status: 500 });
    }
  }

  /* ── results: fetch dataset → filter → hash → cluster → score (~20-40s) ── */
  if (action === 'results') {
    if (!datasetId) return NextResponse.json({ error: 'Missing datasetId' }, { status: 400 });
    try {
      // Fetch dataset(s)
      let allAds = await readDataset(datasetId, DATASET_READ_LIMIT);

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

      // Filter → hash → cluster → score
      const { products, rejected } = await analyzeAds(allAds, market, prevDomainsByKey);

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
          rejected,
        },
        market,
        niche: nicheKey,
      });
    } catch (e) {
      return NextResponse.json({
        error: (e as Error).message,
        products: [],
        stats: { totalAdsScraped: 0, distinctAdvertisers: 0, productsFound: 0, testNow: 0, investigate: 0, watch: 0, rejected: { domain: 0, offerType: {} } },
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

      const session = JSON.parse(String(row.data_json)) as { products: MetaProduct[]; totalAds?: number };
      const products = session.products ?? [];
      if (products.length === 0) {
        return NextResponse.json({ products: [], enriched: 0, skippedForTime: 0, matched: 0, error: null });
      }

      /* Older sessions predate productQuery, so derive a fallback from
         the display name rather than failing the whole pass. */
      const targets: MatchTarget[] = products.map(p => ({
        id: p.id,
        query: p.productQuery || buildSupplierQuery('', p.name),
        imageHash: p.imageHash ?? null,
      }));

      const { matches, enriched, skippedForTime, error } = await matchProducts(targets, deadline);
      if (error) return NextResponse.json({ error, products, enriched: 0, matched: 0 }, { status: 400 });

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

      products.sort((a, b) => b.score - a.score);

      try {
        await execute(
          'UPDATE niche_scrape_sessions SET data_json = ? WHERE id = ?',
          [JSON.stringify({ ...session, products }), Number(row.id)],
        );
      } catch { /* Non-fatal — the response still carries the enrichment */ }

      return NextResponse.json({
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

  return NextResponse.json({ error: 'Invalid action. Use: status, pass2, results' }, { status: 400 });
}
