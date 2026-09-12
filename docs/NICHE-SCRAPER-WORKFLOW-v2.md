# Niche Scraper — Workflow v2.3 (product-first TikTok, 2026-09-08)

What changed vs v1: supplier check moved **before** the expensive pass, supplier
**waterfall** instead of CJ-only, Apify **actor health check**, hooks expanded to
**6 semantic categories**, **5 hard brand exclusions**, and TikTok added as a
**fully independent parallel pipeline** that is **cross-referenced** with
Facebook at the end — never merged into it.

**v2.1 (2026-09-06) — six fixes on top of the above:**

| # | Fix | Where |
|---|---|---|
| 1 | TikTok actor 400 on start — `maxProfilesPerQuery: 1` | §2.1 |
| 2 | Brand filter: self-branded-store exclusion + unknown-age −10 penalty | §1.6 |
| 3 | Supplier query = extracted noun, tail-biased; accept on 2-of-3 keywords | §4.1, §4.2 |
| 4 | **FB and TikTok are two lists, two tabs, two scorers — not merged** | §3, §6, §8 |
| 5 | Supplier cache: 14 d on a hit, **3 d on an empty** | §4.3 |
| 6 | TikTok freshness graded off `firstSeen`; `lastSeen` is a separate liveness penalty | §2.3 |

**v2.2 (2026-09-06) — six more:**

| # | Fix | Where |
|---|---|---|
| 1a | TikTok "health fail: `ad_archive_id` missing" was the health check itself — it ran **Facebook** field names against **TikTok** records. Health checking is now per-actor (`HealthProfile`) | §2.1 |
| 1b | The ad limit is now a **hard budget for the whole run**, not a per-query page size. 200 selected → ≤ 200 processed | §2.1 |
| 2 | Two-Pass Search **defaults ON** everywhere (POST body, GET recompute, UI toggle) | §1.2 |
| 3 | Best-market ranking is a **weighted opportunity score**, and verdict tier outranks points — an `early` market can never lose to a `saturated` one | §9 |
| 4 | **View All Product Ads** — a second button that searches the Ad Library for every ad running for that product | §6 |
| 5 | **Product Pool** — a durable, DB-backed page at `/product-pool` with per-row status workflow | §10 |
| 6 | Netherlands and Brazil removed from the research/market-selection lists | §1.1 |

**v2.3 (2026-09-08) — TikTok becomes product-first:**

| # | Change | Where |
|---|---|---|
| 1 | Hard physical-product gate runs before clustering or popularity scoring | §2.2 |
| 2 | Bounded Claude Haiku cover analysis confirms one visible physical product and creates a canonical, brand-free identity | §2.2 |
| 3 | Product confidence must reach 70%; routines, lists, services and ambiguous videos are rejected | §2.2 |
| 4 | Pass 2 seeds only from concrete product identities, never generic viral captions | §2.2 |
| 5 | TikTok opportunity score now favors creator convergence, medians and velocity; one huge video contributes at most +5 | §2.3 |
| 6 | UI exposes product confidence, function, problem solved, median plays/engagement, evidence, and rejection counts | §6 |

**v2.2.1 (2026-09-06) — the first pool save returned `HTTP 500`:**

| # | Fix | Where |
|---|---|---|
| 1 | A semicolon **inside a SQL comment** split `SCHEMA` mid-comment; the parse error aborted `bootstrap()` and `_bootstrapped` latched anyway, so 4 tables, 5 indexes and **every column migration** were silently never applied | §10.1 |
| 2 | The pool route had no `try/catch`, so the schema error surfaced as an opaque 500 with no body | §10.1 |

---

## 0. Two entry points, one engine

| Entry | Trigger | Route | Bounded by |
|---|---|---|---|
| Manual | "Start Research" button | `app/api/niche-scraper/run/route.ts` (POST + 8 GET actions) | Browser drives each step; every request < 55 s |
| Nightly | Cron | `app/api/niche-scraper/cron/tick/route.ts` | DB state machine, one step per invocation, self-chaining via `after()` |

Both call the same libraries. The client loops in the browser and the cron loops
through the DB, because Vercel Hobby kills any function at 60 s.

---

## 1. FACEBOOK LEG

### 1.1 Pass 1 — hook discovery

`hookQueries(rotation)` in `lib/niche-analyze.ts`. Six categories, four phrases
each, **one query per category** (not one per phrase — that would multiply Apify
jobs). `rotation` = day index, so coverage accumulates over nights instead of
re-buying the same six searches.

| Category | Phrases |
|---|---|
| `pain` | tired of · sick of · stop struggling with · never deal with again |
| `discovery` | I wish I found this sooner · where has this been · why didn't I know about this · how did I live without this |
| `store` | myshopify.com · free shipping worldwide · only 3 left · flash sale |
| `proof` | over 10,000 sold · thousands of happy customers · 5-star reviews · going viral |
| `risk` | 30-day money back · risk free · satisfaction guaranteed · money back guarantee |
| `urgency` | selling fast · selling out · almost gone · today only |

**Marketplaces (v2.2)** — `MARKETPLACE_CODES` in `lib/niche-analyze.ts` and
`MARKETPLACES` in the scraper page are now the same 8: **US, GB, DE, FR, AU, CA,
IT, ES** (+ IN, JP in the code map). Netherlands and Brazil were dropped from
both. An unrecognised code still falls back to `US` in `run/route.ts`, so an old
bookmarked URL carrying `market=NL` degrades instead of 400-ing. `TARGET_COUNTRIES`
in `lib/market-gap.ts` never contained them.

Per-niche term lists (`META_AD_SEARCH_TERMS['pet care']` etc.) are unchanged —
they hold 5 terms, below the 6-query cap, so every term runs every night and
rotation has nothing to select. Rotation applies to the `all` niche only.

### 1.1a Rotation index — shared by both legs

`dayIndex(when?)` in `lib/niche-analyze.ts` is the single definition of "which
day is it": days since the Unix epoch, **UTC**. Manual runs call `dayIndex()`,
the cron calls `dayIndex(job.run_date)` — same integer, so a manual run and that
night's cron pick the same phrases, and the Ad Library and TikTok legs of one
run rotate in lockstep. UTC deliberately: `run_date` is a bare `YYYY-MM-DD` and
the browser is in the user's timezone; only a UTC boundary makes those agree.

Ad Library categories hold 4 phrases each ⇒ index `dayIndex % 4`, full sweep
every **4 days**.

| Date | idx | pain | discovery | store | proof | risk | urgency |
|---|---|---|---|---|---|---|---|
| Sep 6 | %4=2 | stop struggling with | why didn't I know about this | only 3 left | 5-star reviews | satisfaction guaranteed | almost gone |
| Sep 7 | %4=3 | never deal with again | how did I live without this | flash sale | going viral | money back guarantee | today only |
| Sep 8 | %4=0 | tired of | I wish I found this sooner | myshopify.com | over 10,000 sold | 30-day money back | selling fast |
| Sep 9 | %4=1 | sick of | where has this been | free shipping worldwide | thousands of happy customers | risk free | selling out |

Actor: `curious_coder~facebook-ads-library-scraper`, fenced with `count` +
`limitPerSource` (there is no `max_ads` input). Billed per dataset item,
$0.00075/ad.

### 1.2 Actor health check — NEW, runs before any processing

`assertActorHealth()` in `lib/ad-sources/apify.ts`, called by
`readDiscoveryDataset()`:

- throws if `items.length < minItems` → "Expected N+"
- throws if the required fields are absent across a sample of records
- surfaced as HTTP 502 + `actorHealth: false`, so a silent schema change reads as
  a failure rather than "0 products found"

**v2.2 — the check is per-actor.** It used to hold one hard-coded field list
(`ad_archive_id`, `page_name`, `snapshot.link_title`) and the TikTok leg called
it too. TikTok records have none of those names, so *every healthy TikTok run*
failed with `field ad_archive_id missing on 5/5 sampled ads` — the error Salik
saw was the gate misfiring, not the actor breaking. Now:

```ts
export type HealthProfile = 'facebook' | 'tiktok';
assertActorHealth(items, context, minItems, profile)
```

| Profile | Fields (first non-empty of) | Noun |
|---|---|---|
| `facebook` | `ad_archive_id` · `page_name` · `snapshot.link_title` | ads |
| `tiktok` | `id\|videoId\|awemeId` · `text\|desc\|description\|title\|hashtags` · `authorMeta.name\|author.uniqueId\|authorName\|author` | videos |

Alternates per field, because the community TikTok actor renames keys between
versions and a rename is not a breakage. The presence test is array-aware — an
empty `hashtags: []` counts as missing, a populated one counts as present.

Not applied to the market-gap presence check (`presenceViaApify`, ~60 maxAds):
an empty market legitimately returns 0 ads, which is the whole point of the
`adCount === 0` (real) vs `adCount === null` (failed) invariant.

### 1.2a Two-Pass Search — ON by default (v2.2)

Two-pass is the mode that actually finds *products*; pass 1 alone finds *ads*.
The default is now `true` in three places that must agree, because the manual
run is stateless across the client loop:

| Where | Line |
|---|---|
| POST body | `const { niche, market, twoPass = true, tiktok = true } = body` |
| GET recompute | `searchParams.get('twoPass') === 'true'`, sent by the client from its own state |
| UI | `useState(true)` on the toggle |

The toggle still turns it off for a cheap look.

### 1.3 Supplier gate — NEW, between Pass 1 and Pass 2

`gateSeeds(terms, deadline)` in `lib/suppliers/index.ts`:

1. Extract product nouns from Pass 1 ads, ranked by **distinct-domain count**
   (never by frequency).
2. Probe each noun through the **whole supplier waterfall**, not just CJ.
3. Rank survivors by candidate count — "deprioritize" in practice, since Pass 2
   only takes a handful of seeds.
4. Drop a term only when **every enabled supplier** returns 0.
5. **Never return an empty list**: if all seeds fail it is far more likely a
   throttled supplier than an unsourceable niche → `bypassed: true`, keep all.

This is what stops the expensive pass from scraping products nobody can fulfil.

### 1.4 Pass 2 — product-noun search

Same actor, seeds = gated nouns. Results are concatenated with Pass 1.

### 1.5 Filtering, clustering, scoring

- **Level 1** cluster by normalized product URL
- **Level 2** Union-Find merge on dHash ≤ 10 · title overlap ≥ 0.5 · copy overlap ≥ 0.45
- Then `scoreAndClassify()` — see **§8** for every axis and its exact point value.

### 1.6 Brand filters (`BRAND` config in `niche-analyze.ts`)

Four hard exclusions — the product is dropped and counted in `rejected.brand` —
plus one soft penalty:

| # | Filter | Threshold | Note |
|---|---|---|---|
| 1 | Domain age | registered > **730 days** ago | RDAP (`lib/domain-age.ts`), DB-cached, wall-clock budget 8 s |
| 2 | Established page | `page_likes > 75,000` **AND** running > **180 days** | both conditions, not either |
| 3 | Catalogue page | same `page_name` owns **≥ 4 distinct clusters** | the most valuable one — brands advertise many products, dropshippers push 1–3 heroes |
| 4 | Awareness ad | no price mention **AND** no CTA (shop now / get yours / order now) | |
| 5 | **Self-branded store** *(NEW)* | product name ⊂ store domain **or** page name | a store selling a product named after itself is the brand, not a reseller |
| — | **Domain age unknown** *(NEW)* | RDAP returned nothing | **−10 score**, not a drop; why-string gains *"domain age unknown (unverified store)"* |

Filter 3 runs **after** clustering (clusters don't exist inside
`filterAndBuildStoreGroups`), as a suppression pass.

**Filter 5 — `isSelfBrandedStore()`, `niche-analyze.ts:1109`.** Only the **first
two words** of the raw title are candidates (a token from the middle describes
the product, it doesn't name the seller), each ≥ 4 chars and not a stopword /
marketing word / generic modifier. The two words are also tested **joined**, so
`Dr.Pen` → `drpen` ⊂ `drpen.com` survives the punctuation split. Two guards keep
it from eating real dropshippers:

1. `isBrandShaped()` compares against the **domain label** and the letters-only
   page name — a substring hit, not a fuzzy one.
2. A token used by **more than one distinct store** is a category word, not a
   name, and is skipped (`titleTokenDomains()`).

That is what JIYU, Ganic, INIA, Dr.Pen and SkinPop were failing: they are all
established brands whose domains were > 730 days old, but RDAP answered
`unknown` and `unknown ⇒ keep` let every one of them through. Filter 5 catches
them on the name alone, with no network call at all.

**Why unknown age is now a penalty and not a drop.** RDAP is unreliable on the
exact TLDs a dropshipper uses (many `.co`, `.shop`, `.store` registries expose
no age), so hard-excluding on unknown would drop the target population along
with the brands. −10 ranks an unverifiable store below a verified-young one
without removing it. `domainAgeUnknown` is true only when **every** store group
in the cluster is unknown (`niche-analyze.ts:915`).

---

## 2. TIKTOK LEG — fully independent, runs in parallel

`lib/tiktok-analyze.ts` + `lib/ad-sources/tiktok.ts`. Nothing in it reads
Facebook output. Started at the same moment as the Meta run; only *polled*
afterwards. Any failure here downgrades to Meta-only results — never an error.

### 2.1 Hook categories — 5 buckets, one query each, day-index rotation

Same mechanism as the Ad Library: **one query per category**, and the day index
picks which phrase represents each category. Five queries, because the 200-item
cap is split across them (5 × 40 videos; nine would be 22 each, below the noise
floor for clustering).

| Category | Phrases (rotation order) |
|---|---|
| `discovery` | POV you found this product · where was this product my whole life · I cannot believe this gadget exists |
| `problemSolving` | problem solving product demonstration · useful gadget that solves a problem |
| `hiddenGem` | why does nobody talk about this product · stop gatekeeping this product |
| `sourcing` | AliExpress product find · AliExpress gadget haul |
| `proof` | #tiktokmademebuyit product review · honest product review |

Every phrase now carries explicit product intent; the generic standalone hooks
that returned popular routines and lifestyle videos were removed. Sizes
3/2/2/2/2 ⇒ the full set repeats every **6 days**. For a selected niche, its
name is prepended to **every** query (`pet care …`, `kitchen …`); the old TikTok
leg ignored the selected niche and always ran global searches.

| Date | idx | discovery | transformation | hiddenGem | sourcing | proof |
|---|---|---|---|---|---|---|
| Sep 6 | %3=2 %2=0 | I cannot believe this gadget exists | problem solving product demonstration | why does nobody talk about this product | AliExpress product find | #tiktokmademebuyit product review |
| Sep 7 | %3=0 %2=1 | POV you found this product | useful gadget that solves a problem | stop gatekeeping this product | AliExpress gadget haul | honest product review |
| Sep 8 | %3=1 %2=0 | where was this product my whole life | problem solving product demonstration | why does nobody talk about this product | AliExpress product find | #tiktokmademebuyit product review |
| Sep 9 | %3=2 %2=1 | I cannot believe this gadget exists | useful gadget that solves a problem | stop gatekeeping this product | AliExpress gadget haul | honest product review |
| Sep 10 | %3=0 %2=0 | POV you found this product | problem solving product demonstration | why does nobody talk about this product | AliExpress product find | #tiktokmademebuyit product review |
| Sep 11 | %3=1 %2=1 | where was this product my whole life | useful gadget that solves a problem | stop gatekeeping this product | AliExpress gadget haul | honest product review |
| Sep 12 | — | *(cycle repeats Sep 6)* | | | | |

**Why not the old sliding window:** it took 5 consecutive entries from a flat
list of 9, so *which registers ran* was an accident of the date — some nights
spent all five queries inside the discovery register and bought overlapping
videos, while sourcing and review framing went unqueried for days. One-per-
category makes the rotation decide the *wording*, never the *angle*.

Actor `clockworks~tiktok-scraper`, ~$0.30–0.50/run. Health-gated with the
**`tiktok` profile** (§1.2) — never the Facebook one.

#### The item budget is the whole run, not a page size (v2.2)

Selecting 200 used to buy roughly **1 000** items. Three multipliers stacked:

1. Two-pass ran *two* full budgets — 200 for pass 1 and 200 again for pass 2.
2. `resultsPerPage` is **per query**. Five queries × a 200 page = 1 000, and an
   old `Math.max(10, …)` floor meant even a small budget still bought ≥ 10 each.
3. `maxProfilesPerQuery` must be ≥ 1 (0 is a schema 400), so every query *also*
   crawls one creator profile and returns that creator's recent videos on top.

Now the selected number is a hard ceiling on the run, enforced at three points:

```ts
splitTikTokBudget(total, twoPass)   // 60/40 across the passes; single-pass = all of it
planTikTokRun(terms, maxItems)      // budget / (queries × PROFILE_EXPANSION=2)
readTikTokDataset(...).slice(0, cap)  // read-side truncation, whatever the actor returned
```

`planTikTokRun` drops **queries** rather than shrinking pages below
`MIN_RESULTS_PER_QUERY = 5` — three well-covered searches beat eight one-video
ones. The URL `&maxItems=` fence stays as a fourth, server-side backstop.

| Selected | Pass 1 | Pass 2 | Queries | Per page | Ceiling |
|---|---|---|---|---|---|
| 200 | 120 | 80 | 5 / 5 | 12 / 8 | 200 |
| 100 | 60 | 40 | 5 / 4 | 6 / 5 | 100 |
| 50 | 30 | 20 | 3 / 2 | 5 / 5 | 50 |

The UI exposes 50 / 100 / 200 next to the TikTok toggle, and the client sends
`tiktokLimit` on the POST *and* on both TikTok GET actions so the server
recomputes the identical split on every hop.

**`maxProfilesPerQuery: 1` is mandatory** (`lib/ad-sources/tiktok.ts`). The
actor's input schema now requires `>= 1`; sending `0` — or omitting the field,
which defaults it to `0` — fails the run at **start** with HTTP 400 and no
dataset, so the whole TikTok leg silently degraded to Meta-only. We search by
hashtag/keyword, not by profile, so `1` is the cheapest legal value and changes
nothing about what comes back.

### 2.2 Hard product-identification gate (v2.3)

The old pipeline was video-first: generic hook → first caption words → text
cluster → plays score. That allowed a highly viewed routine, haul or lifestyle
video to appear as a product. The new order is:

```text
text product evidence → bounded cover vision → confidence ≥ 70
→ canonical product identity → product clustering → opportunity score
```

`lib/tiktok-product-gate.ts` is the pure deterministic layer. It rejects list,
haul and non-product language; detects concrete product nouns, demonstrations,
commerce intent and product hashtags; and extracts a provisional identity.
**Play count is not accepted by any function in this module.** Pass 2 also uses
this gate, so generic viral captions can no longer seed a paid second search.

`lib/tiktok-product-vision.ts` then sends at most 24 product-like candidates to
Claude Haiku in batches of four, two batches concurrently. Covers are fetched
with a 6 s timeout and 5 MB ceiling. The model must confirm:

- one central physical, purchasable product
- the product is actually visible
- whether a demonstration is visible
- canonical brand-free name, category, function and problem solved
- confidence independent of popularity

Model output is fail-closed: malformed/missing evidence is `null`, never a
pass. Strong text demonstrations can still qualify if vision is unavailable;
ambiguous captions cannot. Final confidence is 20% text + 80% vision and must be
≥ 70. Only qualified videos reach clustering and scoring. The representative
cluster identity is selected by product confidence first, not by max views.

Structural comparison:

| FB | TikTok |
|---|---|
| distinct **domains** | distinct **creators** |
| Level 1 = product URL | canonical product identity + text overlap |
| days *running* | `daysSinceFirst` (entry timing) + `daysSinceNewest` (liveness) |

### 2.3 TikTok opportunity scoring (after qualification)

The score now measures product-level evidence rather than rewarding the largest
video. A single viral outlier contributes at most **+5**.

| Signal | Δ |
|---|---|
| Product-confidence headroom above 70 | 0…+10 |
| 3–10 independent creators | **+25** |
| 2 independent creators | +10 |
| >10 creators (crowded) | +12 |
| Trend started <30d / 30–90d / 91–180d | +20 / +12 / +5 |
| No post in >60d | **−15** |
| Median plays ≥100K / 20K / 5K / 1K | +15 / +12 / +8 / +4 |
| Median engagement ≥4% / 2% / 1% | +15 / +10 / +6 |
| Top video >500K | **+5 maximum** |
| Median creator <10K followers / ≤50K | +10 / +5 |
| Median creator >500K | −10 |
| Product spans ≥3 niches | +5 |
| One creator posted ≥5× | **−15** |

Engagement uses likes + comments + shares + saves divided by plays. Medians
prevent one outlier from deciding the row. Signal remains: ≥50 and ≥3 creators
→ `test`; ≥30 → `investigate`; ≥15 → `watch`; else `skip`.

---

## 3. CROSS-REFERENCE — **not** a merge

`crossrefPlatforms(fb, tt)` (was `mergeCrossPlatform`). The two legs stay two
lists from end to end; they exchange a **badge** and nothing else.

1. Match by product-term token overlap **≥ 0.5**, plus the distinctive-token
   guard (otherwise "portable mini fan" pairs with "portable mini heater").
2. Both platforms → **two rows**, one in each list, both tagged **`[FB+TT ✓]`**,
   both carrying the counterpart's `id` in `pairId`. **No score bonus.** The FB
   row keeps its FB score, the TT row keeps its TikTok score.
3. One platform only → kept in its own list, tagged **`[FB only]`** /
   **`[TT only]`**, `pairId: null`.
4. Each list is sorted and sliced to its own **top 20** independently
   (`TOP_PER_PLATFORM`).
5. TikTok rows are shaped like ad products but with **zeroed ad fields** — zero
   means *not applicable*; the tag is what says so. Ad counts are never
   fabricated from video counts.

Output shape changed accordingly:

```diff
- { products: [ …one merged, re-ranked list… ] }
+ { facebook: [ …top 20 by FB score… ],
+   tiktok:   [ …top 20 by TikTok score… ],
+   stats: { facebookOnly, tiktokOnly, crossValidated, productsFound } }
```

**Why the merge was wrong.** An FB score is built from distinct domains, ad
count and days running; a TikTok score from creators, plays and trend age. They
share a scale by coincidence, not by meaning. Sorting them into one column ranked
a 12-store ad cluster against a 400K-play video cluster as if the numbers were
comparable, and the +30 cross-platform bonus then pushed hybrids to the top of a
list they were never measured for. Two lists, two scorers, no bonus.

`pairId` exists for exactly one consumer: the nightly job market-scans every
picked row across 5 countries via Apify, so scanning both halves of a pair would
double the bill for one product. `stepTikTokCrossref` drops a TikTok row **only**
when its paired FB row was actually picked (the FB row already carries the badge
and the TikTok evidence). Nothing in the UI depends on it.

The old `?action=merge` is still accepted as an alias so a tab left open from
before the rename doesn't 400.

---

## 4. SUPPLIER WATERFALL (runs last, over **both** lists)

`lib/supplier-match.ts` + `lib/suppliers/*`:

```
CJ  →  AliExpress (only if key configured)  →  Zendrop  →  mark unsourceable
```

- Enrichment runs over `[...facebook, ...tiktok]` flattened, then each list is
  re-sorted in place. The flattened array shares object references with the two
  session lists, so one pass enriches both.
- Fall-through happens on **accepted matches**, not raw hits. CJ answers nearly
  every query with ~20 loose listings, so `rows.length > 0` would make the rest
  of the waterfall decorative.
- A supplier with no key / `enabled: false` is **skipped silently** — no error,
  no log.
- CJ throttles ~1 req/1100 ms, and an over-limit response is HTTP 200 + code 200
  with an empty body, indistinguishable from a real zero-result search — hence
  the pacing.

### 4.1 Query construction — `buildSupplierQuery()`

The query is the **product noun already extracted in Pass 1 / Pass 2**
(`p.productQuery`, set at `niche-analyze.ts:960` and `tiktok-analyze.ts:506`),
never the full ad title. From that string:

1. **Drop spec tokens** — anything containing a digit (`940nm`, `4d`, `12v`,
   `3in1`). Maximally distinctive, minimally searchable: it is the brand's spec
   sheet, not the product's name.
2. **Drop generic modifiers** (`GENERIC_MODIFIERS`), then take the **last three**
   distinctive tokens — **tail bias**, in original order.

Tail bias is the whole fix. English noun phrases put the head noun last, and the
head noun is what a generic catalogue titles its listing with, while the *head*
of an ad title is the part a catalogue never repeats — brand, sub-brand, model,
spec. `INIA GLOW 4D 940nm Dual NIR Wireless LED Mask` used to yield
`glow 940nm dual`, three tokens that appear in no CJ listing on earth, so CJ
returned its usual twenty loose hits and the product was reported unsourceable
while CJ was in fact carrying it as *"Wireless LED Face Mask"*. It now yields
`wireless led mask`.

### 4.2 Acceptance — `rankCandidates()`

CJ's ordering is not relevance and is discarded entirely; titles are scored here.
A candidate is accepted when **all three** hold:

| Test | Rule |
|---|---|
| Distinctive overlap | shares a non-adjective token (`sharesDistinctiveTokenSet`) |
| **≥ 2 of the query's tokens** appear in the listing title | `shared >= 2`, relaxed to `shared === 1` only when the query had a single token |
| Coverage | `shared / queryTokens.size >= 0.6` (`MIN_QUERY_COVERAGE`); `≥ 0.99` is the *strong* tier |

Since the query is capped at three tokens, "≥ 2 shared" is literally *2 of the 3
most distinctive product keywords*. A single shared token is a coincidence.

**Narrowed retry:** if nothing clears the bar and the query had ≥ 3 tokens, retry
once with the **last two** tokens — narrowing from the tail for the same reason
the query is built from the tail (dropping a token off the front removes a
modifier; off the back removes the head noun and leaves a query describing
nothing). One extra throttled call, only on failure.

### 4.3 Cache TTL — split by outcome

Per-supplier key `${supplier}:${query}` (unchanged — three catalogues sharing one
key would serve an AliExpress response as a CJ one), but the TTL now depends on
what was cached:

| Outcome | TTL | Why |
|---|---|---|
| Confirmed match | **14 days** | a listing that exists doesn't stop existing |
| Empty result | **3 days** | catalogues add listings constantly; 14 days meant a product that CJ picked up on day 2 stayed "unsourceable" for a fortnight |

`lib/suppliers/index.ts:142` — `parsed.length === 0 ? CACHE_DAYS_EMPTY :
CACHE_DAYS_HIT`. Age is computed by `ageDays()`, which parses SQLite's
`datetime('now')` (`'YYYY-MM-DD HH:MM:SS'`, UTC, **no zone marker**) explicitly
as UTC — `new Date()` on that string reads it as local time and is 3 h off here.

### Config (Settings page)

Stored flat in the `settings (key, value)` table (40+ existing readers), then
**projected** by `lib/suppliers/config.ts` into:

```json
{ "suppliers": {
    "cj":         { "apiKey": "***", "enabled": true },
    "aliexpress": { "apiKey": "",    "enabled": false },
    "zendrop":    { "apiKey": "***", "enabled": true } } }
```

AliExpress needs **app_key + app_secret (+ tracking_id)**, not a single key —
the DS Center gateway signs each request HMAC-SHA256. A key-only entry leaves it
silently disabled rather than failing mid-scan.

---

## 5. NIGHTLY STATE MACHINE

```
discover_start → discover_wait → discover_analyze → tiktok_crossref
              → localize → scan → finalize
```

`tiktok_crossref` (renamed from `tiktok_merge`) polls the TikTok run (same
early-return-while-pending shape as `discover_wait`), honours
`DISCOVER_TIMEOUT_MS`, cross-references, then does the ranking / `filterSeen` /
`PRODUCTS_PER_JOB` slice / budget gate that used to live in `discover_analyze`.
FB products ride in the job payload (`fbProducts`), not in new columns — the row
already carries exactly one `apify_run_id`/`dataset_id` pair and that pair
belongs to the Meta run the watchdog keys off.

**Quota split.** The nightly budget is per-platform, not a shared ranking — a
shared top-10 would rank an ad score against a plays score, which is exactly what
§3 forbids. Each platform gets half, and unused quota transfers so a failed
TikTok run doesn't turn into a five-product night:

```ts
const half   = Math.floor(PRODUCTS_PER_JOB / 2);
const fbPick = fbSeen.fresh.slice(0, Math.max(half, PRODUCTS_PER_JOB - ttSeen.fresh.length));
const ttPick = ttSeen.fresh.slice(0, PRODUCTS_PER_JOB - fbPick.length);
// then: drop any TT row whose pairId was already picked on the FB side
```

**Legacy alias.** `step` is a plain string column, so rows already mid-flight
when the rename shipped would strand — after the discovery run had already been
paid for. `LEGACY_STEPS = { tiktok_merge: STEPS.tiktok_crossref }` catches them;
`runOneStep` resolves `STEPS[step] ?? LEGACY_STEPS[step]` and throws
`unknown step '<x>'` only if both miss.

`stepFinalize` now reports per-platform counts (`facebook`, `tiktok`) alongside
the totals.

---

## 6. UI

Toggles: **Two-Pass Search** (ON by default, §1.2a) · **🎵 TikTok** (off = v1
behaviour exactly) · a **TikTok ads** budget select (50/100/200, §2.1) that only
appears when TikTok is on.

### 6.1 Per-row actions (v2.2)

| Button | Where | What it does |
|---|---|---|
| 🎯 **Find Best Market** | BEST MARKET cell | Runs the §9 opportunity scan across the target countries. `↻` re-scans a row that already has one. |
| 📢 **View Ad** | expanded row | Opens the **one** ad the cluster was built from — `ad_archive_id` deep link. |
| 🔎 **View All Product Ads** | expanded row | Opens an Ad Library **search** for the product name in the row's own country: every competitor, creative, offer, hook and variant running for that product. |
| ➕ **Pool** | last column | Saves the product and all of its research to the database (§10). Turns into ✓ Added. |

**View Ad and View All Product Ads answer different questions** and must not be
collapsed into one control — the first is *this advertiser's creative*, the
second is *the whole market for this product*. Both derive their query from one
helper so they can never drift:

```ts
function productSearchQuery(p) { return p.name.split(/[|,–—-]/)[0].trim().slice(0, 60) || p.name; }
```

The split matters: cluster titles are `link_title`s, which are routinely
`"Product Name | Brand — Free Shipping"`. Searching that whole string returns
nothing; the head noun returns the market. The same helper feeds
`handleMarketScan`, so the market scan and the "all ads" link always search the
identical term.

Progress: Building queries → Scraping → Filtering/Pass 2 → Clustering & scoring →
**TikTok scan** → **Cross-platform check** → Matching suppliers.

**Two tabs, never one table.** When the TikTok leg returned anything, the results
area renders a tab bar — **📘 Facebook Finds (N)** / **🎵 TikTok Finds (N)** —
and everything downstream (filters, filter counts, the *"N of M products"*
footer, the expanded row) reads a single derived `tabProducts`, so the two lists
are never concatenated. Switching tabs clears the expanded row.

Results carry the provenance badge next to the signal badge —
`[FB only]` (blue) · `[TT only]` (pink) · `[FB+TT ✓]` (green, *"the same product
appears in both tabs. Score unchanged."*) — plus stat cards for the three counts,
a TikTok evidence block in the expanded row (creators, videos, plays,
**started Nd ago** · **last post Nd ago**, hashtags, top video link), and
provenance + `platform` saved into `meta_json` when a product is pushed to the
pool.

A `[FB+TT ✓]` product appears **twice** — once per tab, as its own row with its
own platform's score. That is the point: the badge tells you it was validated
elsewhere, the row still tells you how it performed *here*.

A dead TikTok actor renders as a pink non-fatal note: *"Meta Ad Library results
below are complete and unaffected."*

---

## 7. What the Ad Library still cannot give you

Unchanged from v1, and the reason TikTok was added at all: commercial ads expose
**no views, no clicks, no purchases, no spend**. Only EU DSA `eu_total_reach`,
and spend/impression ranges for *political* ads. Everything in the FB score is
inferred from ad *structure* (how many stores, how long running, how many
variants). TikTok's plays/creator counts are the first real engagement numbers
in the pipeline.

---

## 8. SCORE — how the results table is computed

**Two independent scorers, one per tab.** Which one runs depends on which list
the row is in — *not* on its badge. A `[FB+TT ✓]` product is scored by §8.1 in
the Facebook tab and by §8.2 in the TikTok tab, and the two numbers are not
comparable to each other by design.

### 8.1 Facebook tab — `scoreAndClassify()`, `lib/niche-analyze.ts:467`

Starts at **0**, uncapped until the supplier gate clamps it.

| Axis | Condition | Δ |
|---|---|---|
| **Distinct domains** (the key signal) | 1 | 0 — *"single seller (unproven)"* |
| | 2 | **+15** |
| | **3–12** | **+45** — *"validated"* |
| | 13–20 | +20 — *"getting crowded"* |
| | > 20 | **−15** — *"saturated — you're late"* |
| **Days running** | 7–13 | +10 |
| | **14–120** | **+25** — *"proven"* |
| | 121–270 | +10 |
| | > 270 | **−20** — *"window closed / brand"* |
| **EU reach** (DSA) | ≥ 500K | +35 |
| | ≥ 100K | +25 |
| | ≥ 10K | +15 |
| | > 0 | +5 |
| **Ad variants** | `min(variants, 15) × 1` | 0…+15 |
| **Ad count** | `min(adCount, 10) × 2` | 0…+20 |
| **Collation delta** (growth in distinct domains between passes) | ≥ 10 | +20 |
| | ≥ 3 | +10 |
| **Page likes** (inverted — small page = dropshipper) | < 5K | +10 |
| | 5–50K | +5 |
| | 50–250K | 0 |
| | > 250K | **−25** |
| **Has video** | | +5 |
| **Domain age unknown** *(NEW)* | every store in the cluster failed RDAP | **−10** |

Theoretical max ≈ 175, realistic winners land 90–130.

### 8.2 TikTok tab — `scoreCluster()`, `lib/tiktok-analyze.ts`

Different axes entirely — no domains, no ad count, no runtime.

| Axis | Condition | Δ |
|---|---|---|
| **Distinct creators** | 3–10 | **+45** |
| | > 10 | +15 (organic saturation) |
| **Max plays** | > 500K | +35 |
| **Entry timing** (`daysSinceFirst`) | first video < 30 days | **+25** |
| | first video 30–90 days | +10 |
| | first video > 90 days | 0 |
| **Liveness** (`daysSinceNewest`) | no post in > 60 days | **−15** |
| **Median followers** (inverted) | < 10K | +20 |
| | 10–50K | +8 |
| | > 500K | **−20** |
| **Niche spread** | appears in ≥ 3 niches | +10 |
| **Creator concentration** | one creator posted ≥ 5 of the videos | **−15** |

Those rows enter the table through `tiktokAsMeta()`, which zeroes
`adVariants / adCount / daysRunning / distinctDomains` — that is why a TikTok row
shows `ADS 0` and `STORES 0` but still scores.

### 8.3 `[FB+TT ✓]` — badge only, **no score change**

`crossrefPlatforms()` adds the tag, the counterpart's `pairId`, and the other
platform's evidence to `WHY`. It does **not** modify either score, and it does
not move a row between lists. The former +30 cross-platform bonus is gone — see
§3 for why.

### 8.4 Supplier gate — the last modifier

`applySupplierGate()`, applied in `run/route.ts:521` — over both lists, see §4 —
then clamped `0 ≤ score ≤ 100`:

| Case | Δ |
|---|---|
| No supplier match | **−15**, and signal downgraded to `investigate` (`skip` in strict mode) |
| Photo (dHash) match | **+25** |
| Strong title match | +12 |
| Weak/possible match | +5 |
| COGS > $60 | −10 |
| COGS $3–30 | +5 |

### 8.5 Signal thresholds

Computed **before** the supplier delta:

| Signal | Condition |
|---|---|
| 🟢 `test` | score ≥ 50 **and** ≥ 14 days running **and** ≥ 2 domains |
| 🟡 `investigate` | score ≥ 30 **and** ≥ 7 days running |
| ⚪ `watch` | score ≥ 15 |
| ⚫ `skip` | below that |

### 8.6 The other columns

| Column | Source | Feeds SCORE? |
|---|---|---|
| **PRODUCT** | cluster title (most frequent `link_title`) | — |
| **SCORE** | §8.1 in the Facebook tab / §8.2 in the TikTok tab, then §8.4; sorted desc **within the tab** | — |
| **WHY** | top 4 axes that fired, in scoring order — reduced to 3 when the *"domain age unknown"* note is appended (`niche-analyze.ts:530`) | — |
| **ADS** | `adCount` (raw ad count in the cluster), sub-line `adVariants` | ✅ +0…20 / +0…15 |
| **STORES** | `distinctDomains` — green ≥ 3, accent ≥ 2 | ✅ the single biggest axis (+45) |
| **SUPPLIER** | `SupplierCell` — COGS + match confidence from the waterfall | ✅ via §8.4 |
| **STORE** | first `storeLink` / `storeDomain` in the cluster | ❌ display only |
| **MARKET** | `currentMarketplace` — where the ads were observed | ❌ display only |
| **BEST MARKET** | on-demand `lib/market-gap.ts` scan, **separate score** | ❌ **never** |

**BEST MARKET is a different number on a different scale** — see §9.

---

## 9. BEST MARKET — the opportunity score (v2.2)

**The complaint:** *"the current version seems to return saturated countries."*
Two separate defects produced that, and both are fixed.

**Defect 1 — the score was ad-count-only.** `scoreCountry()` used a three-step
base (90 `go` / 70 `early` / 30 `saturated`), nudged it by trend, then multiplied
by legal feasibility. So a *crowded* market with a clean feasibility factor
(US 1.00 × 30 = 30) could out-score a *genuinely early* one with a GPSR penalty
(DE 0.75 × 70 = 52 — fine here, but the two scales sit close enough that one
strong trend nudge flipped them). Demand, advertiser concentration and creative
headroom were computed and then thrown away.

The score is now a weighted composite of the five things actually asked for:

| Part | Weight | 100 means | 0 means |
|---|---|---|---|
| `demand` | **0.35** | high, rising search interest | dead or collapsing |
| `competition` | **0.30** | nobody is advertising | dense ad load |
| `saturation` | **0.20** | one or no incumbent advertisers | many distinct sellers |
| `headroom` | **0.15** | no matching creatives found | the same image everywhere |

```
composite = 0.35·demand + 0.30·competition + 0.20·saturation + 0.15·headroom
score     = clamp(round(composite × feasibility), 0, 100)
```

Feasibility stays a **multiplier applied last**, not a fifth part: a legal
blocker degrades every dimension at once, it is not a term you can out-vote.

Shapes worth knowing:

- `demandPart(null) = 40` — a **neutral prior**, not 0. A failed Trends lookup
  must not read as "no demand", which would bury a good market.
- `competitionPart`: `0 ads → 100`; inside `EARLY_MAX` it decays 85 → 64 (3/ad);
  past it, 60 → floor 5 (1.5/ad).
- `saturationPart`: `advertisers === null → 55` (unknown, mid); ≤ 1 → 85;
  ≤ 3 → 70; then `100 − 8·advertisers`. **Few advertisers with many ads is a
  good sign** — one incumbent outspending everyone is beatable, thirty small
  ones are not.
- `headroomPart`: `100 − 15·imageMatches`, floor 20. Perceptual-hash matches
  mean your creative angle is already taken.

**Defect 2 — ranking ignored the verdict.** `buildScan()` sorted purely on the
number, so a high-scoring `saturated` market could be returned as *the best*.
Verdict is now the primary key and the score only breaks ties inside a tier:

```ts
const VERDICT_TIER = { go: 0, early: 1, saturated: 2, skip: 3, unknown: 4 };
.sort((a, b) => (VERDICT_TIER[a.verdict] - VERDICT_TIER[b.verdict])
              || ((b.score ?? 0) - (a.score ?? 0)))
```

**An `early` market can no longer lose to a `saturated` one on points.**

Preserved from v2.1: the zero-ads-**and**-no-demand `skip` gate still runs
*before* the composite, so an empty market with no search interest is rejected
rather than scoring 100 on competition. `adCount === null` still returns
`score: null` / `unknown` with `parts: null` and is excluded from ranking — a
failed lookup is never treated as an empty market.

The parts are persisted on the verdict (`opportunity`) and shown in the cell
tooltip as *demand X · competition X · saturation X · headroom X*, so the
recommendation can be argued with instead of just believed.

---

## 10. PRODUCT POOL — the durable end of the pipeline (v2.2)

Page `/product-pool` · API `app/api/niche-scraper/pool/route.ts` · table
`niche_progress_pool`. Sidebar entry shares the `niche-scraper` permission
section.

Everything upstream is evidence with a shelf life — Apify datasets are
garbage-collected, ad-library URLs rot, a run's `product.id` only means anything
inside that run. **A pooled product is a decision**, so the row is a full
snapshot written at save time and the page renders only from the database. It
survives a refresh, a redeploy and next week.

**What `➕ Pool` writes:** every column of the table plus a `meta_json` carrying
`supplier`, `euReach`, `collationDelta`, `hasVideo`, `ctaText`, `adVariants`,
`niche`, `sourceMarket`, `searchQuery`, `allAdsUrl`, `platform`, `pooledAt` —
and `market_scan_json` if a scan was already run.

| Route | Behaviour |
|---|---|
| `GET ?status=` | newest 500, optionally filtered |
| `POST` | rejects an empty name; **duplicate-guards** on `lower(name) + store_domain` and returns the existing `{id, duplicate:true}` |
| `PATCH` | `status` (validated against the 5) and/or `market_scan_json` |
| `DELETE ?id=` | removes the row |

Design notes that are load-bearing:

- **The duplicate key is name + store domain, not name.** The same product sold
  by two different stores is two research subjects; collapsing them hides the
  second.
- **`market_scan_json` is `NULL`, never `'{}'`, when unscanned** — the team has
  to be able to tell *"we checked the markets"* from *"nobody looked"*.
- **Find Best Market usually runs *after* pooling** (it costs money, so it is the
  second step). An effect on the scraper page PATCHes the scan onto the pooled
  row when it lands, so the pool is not left holding a stale blank.
- **Membership is keyed by lowercased product name, not `product.id`.** Run ids
  cannot be rehydrated from the database, so a `product.id` key would show
  `➕ Pool` again on every already-pooled product after a refresh. A mount-time
  `GET` seeds the ✓ Added state from the DB.
- **A failed add now surfaces.** It used to `catch {}` — the button silently did
  nothing and the user assumed it saved.

The pool page itself: status filter chips with live counts, an expandable row
showing the research snapshot and the saved market scan side by side, the four
saved links (View Ad · View All Product Ads · Store · Supplier), an optimistic
status `select` that **rolls back on a failed PATCH**, and delete behind a
confirm. Statuses: `new → researching → testing → winner | rejected`.

### 10.1 The schema bug that made the first pool save fail (v2.2.1)

The first real **+ Pool** click returned `HTTP 500`. The cause was not in the
pool route at all — it was `bootstrap()` in `lib/db.ts`.

`SCHEMA` was split into statements with a bare `SCHEMA.split(';')`. One comment
in that string contains a semicolon in ordinary prose:

```
-- do not go stale, so this has no TTL; steady-state it makes the
```

The chunk boundary landed mid-comment, the following chunk opened with bare
prose, `db.execute` threw a parse error, and the **un-caught throw aborted the
loop**. Because `_bootstrapped` latched to `true` on *entry*, every later call
skipped bootstrap entirely — so the failure was invisible after the very first
request of a process, and the database stayed half-built for its lifetime.

Blast radius on the live database: **four tables and five indexes declared below
that comment were never created** (`niche_localized_terms`, `niche_auto_jobs`,
`niche_seen_products`, `niche_auto_results` and their indexes) and `migrate()`
never ran at all, so `niche_progress_pool` was missing `market_scan_json`,
`assigned_to`, `claimed_at` and `source_run_date`. The pool `INSERT` names
`market_scan_json` → *no such column* → 500. The nightly auto-scraper and the
seen-product dedupe were broken by the same defect, silently.

Three fixes, so this class of failure cannot recur:

| Fix | Where |
|---|---|
| `splitStatements()` strips `--` comments (quote-aware) before splitting on `;` | `lib/db.ts` |
| Per-statement `try/catch` that logs — one bad statement can no longer cost the remaining tables *or* the migrations | `lib/db.ts` |
| `bootstrap()` memoised on the **promise** and cleared on failure, so a real failure retries instead of latching | `lib/db.ts` |

Plus the reason a two-line schema error cost a debugging session at all: the
pool route had **no `try/catch`**, so a database exception escaped as an opaque
500 with no body. All four verbs now return `{ error: message }` and log
`[pool] VERB: …`, and `handleAddToPool` displays that message instead of the
bare status code.

`panel/_progress/repair-schema.mjs` replays the schema and the column migrations
against the live database — additive only (`CREATE TABLE/INDEX IF NOT EXISTS`,
`ALTER TABLE ADD COLUMN`), mirroring `lib/db.ts`. It was run once to repair the
production database ahead of the redeploy; the code fix makes it self-heal
thereafter.
