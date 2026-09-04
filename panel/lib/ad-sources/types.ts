/* ═══════════════════════════════════════════════════════════════
   AD SOURCE ABSTRACTION

   Two very different backends have to look the same to the market-gap
   scanner:

     • Apify  — a *job*: start a run, poll it, then read a dataset.
                Works in every country. Billed per ad.
     • Meta   — a *sync* Graph API query. Free, but (pending
                verification) `ad_type=ALL` may only cover ads
                delivered in the EU, with the rest of the world
                limited to political ads.

   Which backend serves which country is therefore not knowable until
   Meta approves API access (see PLAN-market-gap.md §1). Everything
   downstream is written against this interface so that answer changes
   one adapter, not the pipeline.
   ═══════════════════════════════════════════════════════════════ */

/* ─── Raw ad record ──────────────────────────────────────────────
   Deliberately a loose bag rather than a strict type. The existing
   scraper in app/api/niche-scraper/run/route.ts reads Apify's shape
   directly (ad.snapshot.link_url, ad.page_id, ad.eu_total_reach, …)
   and normalising here would mean rewriting all of its extraction
   logic in the same change that introduces this file. Adapters return
   Apify's shape; the Meta adapter maps *into* it.
   ─────────────────────────────────────────────────────────────── */
export type RawAd = Record<string, unknown>;

/* Country codes the scanner understands. Turkey was dropped from the
   target list — see PLAN-market-gap.md §0 #5. */
export type CountryCode = 'US' | 'GB' | 'DE' | 'FR' | 'AU' | 'CA';

export interface SearchRequest {
  /* Already localized. The caller is responsible for translation —
     an English query against the DE library is the single biggest
     source of false gaps (PLAN §3.3). */
  queries: string[];
  country: CountryCode;
  /* Hard ceiling on ads returned. The gap check only asks "does this
     exist here", so it runs at ~60/product rather than the 1000 the
     discovery scraper uses. */
  maxAds: number;
}

/* ─── Job handle (async sources) ─────────────────────────────── */
export interface SearchJob {
  jobId: string;
  datasetId: string;
}

export interface JobStatus {
  done: boolean;
  failed: boolean;
  /* Apify can reassign this between start and finish, so always
     prefer the value returned here over the one from startSearch. */
  datasetId: string;
  raw: string;
}

/* ─── Presence result ────────────────────────────────────────────
   The one invariant that matters in this whole module:

     adCount === null  →  the lookup FAILED
     adCount === 0     →  the lookup SUCCEEDED and found nothing

   Collapsing those two is what turns "we couldn't check Germany"
   into "Germany is a virgin market". Never default this to 0.
   ─────────────────────────────────────────────────────────────── */
export interface AdPresence {
  country: CountryCode;
  adCount: number | null;
  distinctAdvertisers: number | null;
  /* dHashes of creatives found in this country. Compared against the
     source product's hash to detect presence independently of
     language — a caption is rewritten per market, a product photo
     usually is not. */
  sampleImageHashes: string[];
  checkedAt: string;
  source: AdSourceName;
  error?: string;
  /* The records behind `adCount`, when the caller needs to filter them.
     A raw hit count is not a product match — a search for "posture
     corrector" in DE also returns office chairs — so market-gap.ts
     re-counts these against the product's tokens and creative hash.
     Present only on success; absence is not evidence of an empty market
     (that is what `adCount === null` means). */
  rawAds?: RawAd[];
}

export type AdSourceName = 'meta-api' | 'apify';

/* ─── The interface ──────────────────────────────────────────────
   `mode` tells the caller which half of the interface is populated.
   Sync sources implement `search`; job sources implement the
   start/check/read trio. This split is not incidental — it maps
   directly onto the tick state machine's `scrape` → `wait` → `analyze`
   steps (PLAN §4.2), so a job source suspends cleanly across
   invocations while a sync source resolves inside one.
   ─────────────────────────────────────────────────────────────── */
export interface AdSource {
  name: AdSourceName;
  mode: 'sync' | 'job';
  /* Countries this source can actually answer for. The registry uses
     this to route, so an adapter that loses coverage (or gains it,
     once Meta approves) is a one-line change here. */
  supports(country: CountryCode): boolean;

  /* mode: 'sync' */
  search?(req: SearchRequest): Promise<RawAd[]>;

  /* mode: 'job' */
  startSearch?(req: SearchRequest): Promise<SearchJob>;
  checkSearch?(jobId: string): Promise<JobStatus>;
  readSearch?(datasetId: string, limit: number): Promise<RawAd[]>;
}

/* ─── Shared helpers ─────────────────────────────────────────── */

/** Meta's public Ad Library URL. Both adapters need it: Apify takes it
 *  as actor input, and the UI links users to it for manual checking. */
export function buildAdLibraryUrl(term: string, country: string): string {
  return `https://www.facebook.com/ads/library/?active_status=active&ad_type=all&country=${country}`
    + `&media_type=all&q=${encodeURIComponent(term)}&search_type=keyword_unordered`;
}

/** A failed presence check, shaped so callers cannot accidentally read
 *  it as an empty market. */
export function presenceUnknown(
  country: CountryCode, source: AdSourceName, error: string,
): AdPresence {
  return {
    country,
    adCount: null,
    distinctAdvertisers: null,
    sampleImageHashes: [],
    checkedAt: new Date().toISOString(),
    source,
    error,
  };
}
