# PLAN — Market Gap Scanner + Niche Scraper Automatic

**Status:** approved, not started
**Date:** 2026-09-04
**Owner:** Salik
**Repo:** `Dropshipping-AI/panel` (Next.js 16.3.0, Turso/libSQL, Vercel Hobby)

---

## 0. Decisions locked

| # | Decision | Value |
|---|---|---|
| 1 | Gap logic | **A, scoped** — no ads + no demand = SKIP. No ads + real demand = GO. `GAP_REQUIRES_DEMAND = true` |
| 2 | Vercel plan | **Hobby** → daily cron only, max 2 jobs → self-chaining ticks + external watchdog |
| 3 | Nightly volume | **2–3 niches per night**, rotating. Full 14-niche cycle every ~5–7 nights |
| 4 | Manual trial week | **Skipped.** Mitigated: toggle ships OFF + dry-run mode + Phase 1 manual button |
| 5 | Target countries | **US, UK, DE, FR, AU, CA.** Turkey dropped |
| 6 | Demand signal | **Google Trends per-geo**, free endpoint behind an interface |

### Verdict matrix (the core of the feature)

| Ads in country | Google demand | Verdict | Score band |
|---|---|---|---|
| 0 | real / rising | 🟢 **GO** — virgin market | 80–100 |
| 0 | zero / unknown-verified-zero | 🔴 **SKIP** — dead market | 0–20 |
| 1–8 | real | 🟡 **EARLY** — enterable | 55–79 |
| 9+ | any | ⚫ **SATURATED** | 20–40 |
| any | **lookup failed** | ⚪ **UNKNOWN** — never rendered as opportunity | null |

**Hard rule:** a failed lookup is `null`, never `0`. "We could not check DE" must never render as "DE is empty."

---

## 1. Facts verified in the codebase before planning

| Checked | Result | Consequence |
|---|---|---|
| `next` | **16.3.0** | `after()` from `next/server` is available → solves the Hobby cron limit |
| `vercel.json` | **does not exist** | Must be created from scratch |
| `@anthropic-ai/sdk` | already a dependency | Translation step needs no new package |
| `niche_progress_pool` | has `current_marketplace` + `recommended_marketplace`, **both unused** | Phase 3 is wiring, not schema work |
| `lib/image-hash.ts` | `dHash`, `hammingDistance`, `SAME_CREATIVE_DISTANCE`, `promisePool` exist | Cross-market matching is mostly reuse |
| `lib/product-text.ts` | `contentTokens`, `tokenOverlapSet`, `sharesDistinctiveTokenSet` exist | Fingerprinting is mostly reuse |
| `MetaProduct` type | already declares `recommendedMarketplace: ''` | Type already has the slot |
| `run/route.ts` | `maxDuration = 55`, browser-polled 2-pass Apify flow | Automation cannot reuse this path as-is |
| Apify actor | `curious_coder~facebook-ads-library-scraper`, $0.00075/ad | Caps already fenced 3 ways |

### ⚠️ Unverified external dependency — VERIFY BEFORE BUILDING PHASE 1

Meta Ad Library API (`/ads_archive`) is believed to expose `ad_type=ALL` (commercial ads)
**only for ads delivered in the EU** (DSA requirement). Worldwide access is believed limited
to `POLITICAL_AND_ISSUE_ADS`. Could not be verified — web search disabled, Meta docs blocked.

**Verify with one curl the day API access is approved:**

```bash
curl -G "https://graph.facebook.com/v21.0/ads_archive" \
  -d "access_token=$TOKEN" \
  -d "ad_reached_countries=['US']" \
  -d "ad_type=ALL" \
  -d "search_terms=posture corrector" \
  -d "limit=5"
```

| Outcome | Consequence |
|---|---|
| Returns real commercial US ads | Free API everywhere. Apify becomes fallback only. Big cost win |
| Errors / political ads only | **DE + FR via free API**, US/UK/AU/CA via Apify. Plan unchanged, cost stays |

The architecture is source-agnostic by design (`AdSource` interface, §2.2) so this outcome
changes one adapter, not the pipeline.

---

## 2. Architecture

### 2.1 Data flow

```
                    ┌─────────────────────────────────┐
  02:00 Istanbul →  │ /api/niche-scraper/cron/enqueue │  picks 2–3 niches by rotation
  (23:00 UTC)       └────────────┬────────────────────┘  writes niche_auto_jobs rows
                                 │
                    ┌────────────▼────────────────────┐
                    │ /api/niche-scraper/cron/tick    │ ◄── self-chain (after())
                    │  ONE step per invocation        │ ◄── watchdog ping every 5 min
                    └────────────┬────────────────────┘
                                 │  advances step + cursor in DB
       ┌─────────────────────────┼─────────────────────────┐
       ▼                         ▼                         ▼
  scrape US ads           analyze / cluster           scan 6 countries
  (existing logic)        (existing logic)            (NEW: market-gap.ts)
       │                         │                         │
       └─────────────────────────┴─────────────────────────┘
                                 │
                    ┌────────────▼────────────────────┐
                    │  dedup vs niche_seen_products   │  fingerprint = dHash + tokens
                    └────────────┬────────────────────┘
                                 │  only NEW products survive
                    ┌────────────▼────────────────────┐
                    │  Niche Scraper Automatic (UI)   │  ← you, at breakfast
                    └────────────┬────────────────────┘
                                 │  you click "Send to Pool"
                    ┌────────────▼────────────────────┐
                    │  niche_progress_pool → team     │
                    └─────────────────────────────────┘
```

### 2.2 Source abstraction

```ts
// lib/ad-sources/types.ts
export interface AdSource {
  name: 'meta-api' | 'apify';
  countAds(query: LocalizedQuery, country: string): Promise<AdPresence>;
}

export interface AdPresence {
  adCount: number | null;        // null = lookup FAILED. never conflate with 0
  distinctAdvertisers: number | null;
  sampleImageHashes: string[];
  checkedAt: string;
  source: AdSource['name'];
}
```

Two implementations: `MetaApiSource` (free, EU-certain / global-if-approved) and
`ApifySource` (paid, works everywhere). A registry picks per country at call time.
This is the seam that absorbs the unverified API question above.

---

## 3. Phase 1 — Market Gap Scanner

**Goal:** for any product, answer "which country should we sell this in, and why."
**Prerequisite for Phases 2 and 3. Build first.**

### 3.1 New files

| File | Purpose |
|---|---|
| `lib/market-gap.ts` | Orchestrator: product × countries → `MarketScan` |
| `lib/ad-sources/types.ts` | `AdSource` interface + `AdPresence` |
| `lib/ad-sources/meta-api.ts` | Free Graph API adapter |
| `lib/ad-sources/apify.ts` | Apify adapter, extracted from `run/route.ts` |
| `lib/trends.ts` | Google Trends per-geo, behind an interface |
| `lib/localize.ts` | Haiku: product noun → per-country search terms |
| `app/api/niche-scraper/market-scan/route.ts` | `POST` one or many products |

### 3.2 Types

```ts
export interface CountryVerdict {
  country: string;                 // 'DE'
  adCount: number | null;          // null = check failed
  distinctAdvertisers: number | null;
  imageMatches: number;            // same-creative hits — language-independent
  trendIndex: number | null;       // 0-100, null = failed
  trendDirection: 'rising' | 'flat' | 'declining' | null;
  feasibility: number;             // 0-1 country multiplier (§3.5)
  score: number | null;            // null when inputs unknown
  verdict: 'go' | 'early' | 'saturated' | 'skip' | 'unknown';
  confidence: 'high' | 'medium' | 'low';
  reasons: string[];               // human-readable, shown in the UI
}

export interface MarketScan {
  scannedAt: string;
  sourceCountry: string;           // 'US'
  best: string | null;             // 'DE' — the column value
  verdicts: CountryVerdict[];
  cost: { apifyAds: number; apifyUsd: number; metaApiCalls: number };
}
```

### 3.3 The language problem (highest technical risk)

Searching an English title in the DE library returns ~0 hits **even when the product sells
well there**. Naive implementation ⇒ most "gaps" are false. Two independent mitigations,
both required:

**(a) Localized queries** — one Haiku call per batch:

```
Input:  ["posture corrector", "pet hair remover", ...] × [DE, FR]
Output: { "posture corrector": { DE: ["Haltungskorrektur", "Rückenstütze"],
                                 FR: ["correcteur de posture"] }, ... }
```

~$0.01 per night for the whole batch. Cache in `niche_localized_terms` keyed by
`(query, country)` — most products repeat across nights.

**(b) Image-hash cross-match** — the strongest signal, already built.
Compare the source creative's `dHash` against creatives found in the target country using
existing `hammingDistance` + `SAME_CREATIVE_DISTANCE`. Creatives cross borders unchanged;
captions do not. **A creative match is proof of presence regardless of language.**

Rule: `adCount = max(textMatches, imageMatches)`. Image match alone is enough to kill a
false gap.

### 3.4 Scoring

```ts
function scoreCountry(v: CountryVerdict): number | null {
  if (v.adCount === null) return null;              // unknown ≠ opportunity

  const demandKnown = v.trendIndex !== null;
  const hasDemand   = demandKnown && v.trendIndex >= TREND_FLOOR;   // 15

  // A, scoped: empty market with no demand is dead, not virgin
  if (v.adCount === 0 && GAP_REQUIRES_DEMAND && !hasDemand) {
    return demandKnown ? 10 : null;                 // unverified ⇒ unknown, not skip
  }

  let score;
  if      (v.adCount === 0)  score = 90;
  else if (v.adCount <= 8)   score = 70;
  else                       score = 30;

  if (v.trendDirection === 'rising')    score += 10;
  if (v.trendDirection === 'declining') score -= 20;

  return clamp(score * v.feasibility, 0, 100);
}
```

### 3.5 Country feasibility multipliers

Gap score alone will recommend legally or logistically impossible markets. Multiplier is
applied last and every deduction is surfaced in `reasons[]`.

| Country | Multiplier | Reason |
|---|---|---|
| US | 1.00 | Baseline |
| UK | 0.95 | Post-Brexit customs, otherwise clean |
| CA | 0.90 | Smaller volume |
| AU | 0.85 | Shipping time from CN |
| DE | 0.75 | **GPSR** — EU Responsible Person required per product |
| FR | 0.75 | GPSR + language/returns burden |

> **GPSR (in force since Dec 2024):** every product sold into the EU needs a named EU
> Responsible Person. This is a legal blocker, not paperwork to skip. DE/FR recommendations
> must carry a visible warning badge in the UI.

### 3.6 UI

- New **"Best Market"** column in the niche-scraper results table
- Cell shows flag + verdict chip: `🇩🇪 GO` / `🟡 EARLY` / `⚪ UNKNOWN`
- Click → drawer with the full 6-country breakdown, per-country `reasons[]`, GPSR badge
- **Per-product "Scan markets" button first** (cheap, testable for cents), batch button second
- `unknown` renders grey and is **never** sortable above a real `go`

### 3.7 Phase 1 done when

- [ ] One product manually scanned across 6 countries, result inspected by hand
- [ ] A product known to sell in DE is **not** reported as a DE gap (validates §3.3)
- [ ] A deliberately broken Trends call renders `unknown`, not `skip` and not `go`
- [ ] Cost of a single 6-country scan measured and logged

---

## 4. Phase 2 — Niche Scraper Automatic

### 4.1 Schema

```sql
CREATE TABLE IF NOT EXISTS niche_auto_jobs (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  run_date      TEXT NOT NULL,
  niche         TEXT NOT NULL,
  step          TEXT NOT NULL DEFAULT 'scrape',
  status        TEXT NOT NULL DEFAULT 'pending',
  cursor        INTEGER NOT NULL DEFAULT 0,
  apify_run_id  TEXT,
  dataset_id    TEXT,
  payload_json  TEXT NOT NULL DEFAULT '{}',
  error         TEXT,
  attempts      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now')),
  updated_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_auto_jobs_status ON niche_auto_jobs(status, id);

CREATE TABLE IF NOT EXISTS niche_seen_products (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  fingerprint   TEXT NOT NULL,
  image_dhash   TEXT,
  product_name  TEXT,
  outcome       TEXT NOT NULL DEFAULT 'shown',   -- shown | pooled | rejected
  first_seen_at TEXT NOT NULL DEFAULT (datetime('now')),
  last_seen_at  TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_seen_fp    ON niche_seen_products(fingerprint);
CREATE INDEX IF NOT EXISTS idx_seen_dhash ON niche_seen_products(image_dhash);

CREATE TABLE IF NOT EXISTS niche_auto_results (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  run_date      TEXT NOT NULL,
  niche         TEXT NOT NULL,
  product_json  TEXT NOT NULL,
  market_scan   TEXT NOT NULL,
  best_market   TEXT,
  reviewed      INTEGER NOT NULL DEFAULT 0,
  created_at    TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_auto_results_date ON niche_auto_results(run_date, reviewed);

CREATE TABLE IF NOT EXISTS niche_localized_terms (
  query      TEXT NOT NULL,
  country    TEXT NOT NULL,
  terms_json TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now')),
  PRIMARY KEY (query, country)
);
```

Add all of the above to the existing `CREATE TABLE IF NOT EXISTS` block in `lib/db.ts`
— **append only, do not restructure that file.**

### 4.2 The 55-second wall — self-chaining ticks

Vercel **Hobby: crons are daily-only, max 2 jobs**. `*/2 * * * *` is unavailable. Therefore:

```ts
// app/api/niche-scraper/cron/tick/route.ts
import { after } from 'next/server';

export const maxDuration = 55;

export async function POST(req: NextRequest) {
  if (req.headers.get('x-cron-secret') !== process.env.CRON_SECRET)
    return new Response('forbidden', { status: 403 });

  // Return IMMEDIATELY. All work happens after the response is sent, so this
  // function's wall clock covers only its own step — never the whole pipeline.
  after(async () => {
    const advanced = await runOneStep();       // <= ~40s, bounded by construction
    if (advanced) {
      // Fire the next link. The callee also returns immediately, so this
      // resolves fast and does NOT nest step durations.
      await fetch(`${process.env.APP_URL}/api/niche-scraper/cron/tick`, {
        method: 'POST',
        headers: { 'x-cron-secret': process.env.CRON_SECRET! },
      }).catch(() => {});    // watchdog recovers a dropped link
    }
  });

  return NextResponse.json({ ok: true });
}
```

**Why each link is short:** the callee returns `200` before doing its work, so the caller's
`fetch` resolves in milliseconds. Step durations never stack.

**Step machine** — one bounded unit of work per invocation:

| `step` | Action | Next |
|---|---|---|
| `scrape` | Start Apify/API run for US, save `apify_run_id` | `wait` |
| `wait` | Poll **once**. Not ready → stay `wait` | `analyze` |
| `analyze` | Existing clustering/scoring → keep top 10 | `dedup` |
| `dedup` | Drop products seen inside their TTL window | `localize` |
| `localize` | One Haiku call → cached per-country terms | `scan` |
| `scan` | Scan **one** product across 6 countries (`cursor`) | `cursor++`, `scan` until 10 → `finish` |
| `finish` | Write `niche_auto_results`, mark seen, `status='done'` | — |

`attempts` increments per step; **3 failures ⇒ `status='error'`** and the chain moves to the
next job rather than looping forever.

### 4.3 Crons — `vercel.json` (new file, both jobs, Hobby limit is 2)

```json
{
  "crons": [
    { "path": "/api/niche-scraper/cron/enqueue", "schedule": "0 23 * * *" },
    { "path": "/api/niche-scraper/cron/watchdog", "schedule": "0 3 * * *" }
  ]
}
```

> **Vercel crons are UTC.** `0 23 * * *` = **02:00 Europe/Istanbul**. Istanbul is UTC+3
> year-round (no DST), so this does not drift. Put this in a code comment.

**External watchdog (the real safety net):** a free cron-job.org job hitting
`/api/niche-scraper/cron/tick` every 5 minutes with the secret header. If any chain link
dies — cold start, timeout, network blip — the next ping resumes the job from the DB.
Costs nothing; makes the pipeline genuinely crash-proof rather than merely resumable.

### 4.4 Dedup rules

Fingerprint = normalized title tokens (`contentTokens`) **+** creative `dHash`.
Match on **either** — sellers rename the same product constantly.

| `outcome` | Re-surface after | Rationale |
|---|---|---|
| `shown` (ignored) | **30 days** | Market conditions change; permanent skip goes blind |
| `rejected` (dismissed) | **90 days** | Deliberate no, but not forever |
| `pooled` | **never** | Team already owns it |

### 4.5 UI — new section "Niche Scraper Automatic"

- **ON/OFF toggle**, ships **OFF**
- **Dry-run mode**: full pipeline, zero paid calls, so the machine can be watched safely
- Live progress from `niche_auto_jobs` (`step` + `cursor` give a free progress bar)
- Morning view: **only unreviewed products**, grouped by niche, "Best Market" column
- Per-row: **Send to Pool** / **Reject** (writes `outcome`)
- Niche rotation state + last-run status + last-run cost

### 4.6 Phase 2 done when

- [ ] Dry run completes end-to-end with zero paid calls
- [ ] Job killed mid-`scan` resumes from the same `cursor`
- [ ] Two consecutive nights on one niche: night 2 shows **only** new products
- [ ] `status='error'` job does not block the queue

---

## 5. Phase 3 — Pool handoff

Smallest phase — the table already exists.

```sql
ALTER TABLE niche_progress_pool ADD COLUMN market_scan_json TEXT;
ALTER TABLE niche_progress_pool ADD COLUMN assigned_to      TEXT;
ALTER TABLE niche_progress_pool ADD COLUMN claimed_at       TEXT;
ALTER TABLE niche_progress_pool ADD COLUMN source_run_date  TEXT;
```

(libSQL has no `ADD COLUMN IF NOT EXISTS` — guard with a `PRAGMA table_info` check, matching
however `lib/db.ts` already handles migrations.)

- "Send to Pool" fills the **already-existing** `recommended_marketplace` + `current_marketplace`
- `market_scan_json` carries the full evidence so the team sees **why** that country
- `assigned_to` / `claimed_at` prevent two teammates working the same product
- Pool row links back to its `niche_auto_results` row

### Phase 3 done when
- [ ] Product flows automatic → pool with market scan intact
- [ ] Claiming shows the claimer to everyone else
- [ ] Pooled product never re-surfaces in a later night

---

## 6. Risks

| Risk | Severity | Mitigation |
|---|---|---|
| Meta API lacks non-EU commercial ads | **High** | §1 curl before building. `AdSource` seam absorbs it |
| Language ⇒ false gaps | **High** | Localized terms **+** image-hash match (§3.3) |
| Trends endpoint unofficial, may break | Medium | Behind an interface; failure ⇒ `unknown`, never `go`. SerpApi swap = 1 file |
| Self-chain link dies | Medium | External watchdog every 5 min |
| Bad recommendations trusted because automated | Medium | `reasons[]` on every verdict; `unknown` visually distinct; toggle OFF by default |
| Apify cost if API stays paid | Medium | 60-ad cap per product-country; batch by country; 2–3 niches/night; budget cap + auto-off |
| GPSR ignored on DE/FR | Medium | 0.75 multiplier + warning badge |
| Hobby cron limits | Low | Already designed around (§4.2/4.3) |

---

## 7. Build order

| Step | Deliverable | Gate |
|---|---|---|
| 0 | Run the §1 curl | Decides adapter mix. **Do first** |
| 1 | `AdSource` + Apify adapter extracted from `run/route.ts` | Existing scraper still green |
| 2 | `lib/trends.ts` + `lib/localize.ts` | Unit-checked against known products |
| 3 | `lib/market-gap.ts` + scoring | §3.7 checklist |
| 4 | Manual "Scan markets" button + Best Market column | Hand-verified on ~10 products |
| 5 | Schema for Phase 2 | Migration runs clean on Turso |
| 6 | Tick state machine + enqueue + watchdog | §4.6 checklist |
| 7 | Automatic section UI + dry run | Dry run passes |
| 8 | Phase 3 pool wiring | §5 checklist |
| 9 | Flip toggle ON, watch one night | Morning review |

**Checkpoint after every step** to `_progress/market-gap.json` per workspace AGENTS.md.

---

## 8. Open items

- [ ] §1 curl result
- [ ] `CRON_SECRET` + `APP_URL` in Vercel env
- [ ] cron-job.org watchdog account
- [ ] Confirm Trends provider: free endpoint vs SerpApi
- [ ] Confirm `GAP_REQUIRES_DEMAND = true` still matches intent after ~10 real scans
