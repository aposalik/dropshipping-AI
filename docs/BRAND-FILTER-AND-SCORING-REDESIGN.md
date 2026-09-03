# Niche Scraper — Why It Returns Brands, and the Corrected Algorithm

**Date:** 2026-09-03
**Target file:** `panel/app/api/niche-scraper/run/route.ts` (live copy: `~/.openclaw/workspace/Dropshipping-AI`)
**Verdict:** The current scorer is an **ad-spend detector**, not a product detector. It is working exactly as written — the formula rewards the properties only brands have.

---

## 1. Diagnosis

### 1.1 The score is ~60% "how big is this advertiser"

Max points by term:

| Term | Max pts | What it actually measures |
|---|---:|---|
| `replicationCount * 3` (cap 20) | 60 | creative variants of **one** advertiser = budget |
| `euReach` | 35 | total impressions = budget |
| `sellerCount >= 5` | 30 | see 1.2 — it's a multi-page brand detector |
| `daysRunning >= 30` | 25 | brand longevity, uncapped upside |
| `adCount * 2` (cap 10) | 20 | more creatives = budget |
| `collationDelta` | 20 | ok-ish (acceleration) but computed on the wrong field |
| `pageLikes > 50K` | 10 | **pure brand signal** |
| `hasVideo` | 5 | neutral |

~120 of 205 points are "this company spends a lot and has been around a while." A mobile game running 1396 days wins by construction. `1945 Air Force` (score 147) is not even a physical product.

### 1.2 `sellerCount` measures the exact opposite of what you want — the critical bug

```
groupAdsIntoProducts():
  productKey    = normalizeProductUrl(link_url)   // host + path
  distinctSellers = new Set(ads.map(page_id)).size  // WITHIN that group
```

Two independent dropshippers selling the same gadget have **different domains** → different groups → each reports `sellerCount = 1`. Cross-seller replication is structurally invisible to this code.

The only way `sellerCount > 1` is when **the same URL** is advertised from multiple Facebook Pages — i.e. one company running several pages:
- `alevia.com` → "Cholesterol Wellness Hub" + "Nerve Support Community" = one supplement funnel operator, two pages
- `play.google.com` → a game publisher's regional pages

So `sellerCount` is a **brand/multi-page-operation detector**, and it is awarded **+30, the second-largest bonus**. The label even says `(saturated)` while paying maximum points. The copy and the math contradict each other.

### 1.3 `replicationCount` is not replication

`replicationCount = Σ collation_count`. Meta's `collation_count` is the number of near-identical ads it collapsed **for one advertiser**. "22× replication (scaling hard)" means *one brand made 22 variants*, not *22 stores sell this*.

### 1.4 Monotonic time and likes

- `daysRunning` has no upper band. For dropshipping, >270 days on the same offer means the window is closed or it's a brand. It should be a **band (14–180 peak)**, not "more = better".
- `pageLikes > 50000 → +10` is a brand bonus with no counterweight. Pocket FM has 2.32M likes.

### 1.5 No product identity, duplicate rows

`name` = first sentence of ad body → hooks, not products: *"My first touch froze my mother to gold"*, *"Twelve doctor appointments"*.
Because the group key is host+path, one store splits across rows: Nobl ×2, Lucky Bear ×2, Uproot Clean ×2 (`order.uprootclean.com` vs `uprootclean.com`), Together Through Menopause ×2.

### 1.6 No offer-type filter

Of the 20 results: 2 mobile apps, 4 supplement/wellness subscription funnels, 1 telehealth (Hers), 1 audio-fiction app. **None are dropshippable.**

### 1.7 The seed terms select for big spenders

`'shop now free shipping'`, `'you need this'`, `'finally solved'` appear in everyone's copy. Across a corpus that large, whoever has the most matching ads wins the result set — that is by definition the biggest budgets. The one good seed in the list, `myshopify.com` (catches unbranded stores on default domains), is crowded out by `max_ads: 200` split over 6 terms.

### 1.8 The shipped code contradicts your own spec

`docs/SOCIAL-NICHE-PRODUCT-FINDER-ALGORITHM.md` §1 already states the correct doctrine — "optimize for early validated demand, not maximum popularity", "sustained but **thin** advertiser presence", "few sellers and weak marketplace ownership". The implementation drifted into the opposite. The spec is right; the code needs to be brought back to it.

---

## 2. Q1 — How to detect that a product/store is a brand

Two layers. Layer 1 is free and runs on every ad. Layer 2 is a network fetch, so run it only on the ~30 survivors.

### Layer 1 — from the Apify ad record (zero cost, instant)

| # | Signal | Rule |
|---|---|---|
| 1 | `snapshot.page_like_count` | <5K = likely dropship · 5–50K = scaling store · 50–250K = established DTC · **>250K = brand, hard penalty** |
| 2 | earliest `start_date` | >365 days continuous = established brand, reject |
| 3 | landing domain class | hard-reject: `play.google.com`, `itunes.apple.com`, `apps.apple.com`, `amazon.*`, `linktr.ee`, `facebook.com`, funnel builders (`clickfunnels`, `gohighlevel`, `systeme.io`), form hosts (`typeform`, `jotform`) |
| 4 | page-name ≈ domain root | `RYZE Superfoods` ≈ `ryzesuperfoods.com` → single-brand advertiser. Weak alone (dropshippers do it too) — combine with domain age |
| 5 | `is_verified` / `page_categories` | verified page = brand. *(Log one raw actor record to confirm the field is returned.)* |
| 6 | offer-type classifier on ad copy | reject on: subscription (`subscribe & save`, `cancel anytime`, `monthly`), supplement (`clinically studied`, `doctor formulated`, `capsules`, `gummies`), telehealth (`prescription`, `provider`, `consultation`), app (`download the app`, `install`, `free trial`), lead-gen (`book a call`, `free quote`) |

Signals 3 + 6 alone remove 8 of your 20 rows.

### Layer 2 — landing-page enrichment (top ~30 only, cache results in SQLite)

| # | Signal | How | Read |
|---|---|---|---|
| 7 | **Domain age** | `GET https://rdap.org/domain/<domain>` → `events[]` where `eventAction == "registration"`. Free, no key | <18 months = new store · >5 years = brand. **Strongest free discriminator.** |
| 8 | **`/products.json?limit=250`** | public on most Shopify stores | SKU count: 1–30 = one-product/niche store · 200+ across unrelated categories = general store/brand. Also gives per-product `created_at` (listed <120 days = fresh), `vendor`, `price`/`compare_at_price`, and image CDN URLs for hashing |
| 9 | Not Shopify at all | `/products.json` 404 + no `cdn.shopify.com` in source | custom stack = brand, penalize |
| 10 | Shipping policy | fetch `/policies/shipping-policy` or `/pages/shipping` | "10–20 business days" / overseas warehouse = dropship · "2-day US shipping, our warehouse in TX" = branded 3PL |
| 11 | Trademark | USPTO trademark search on the brand name | live registered mark = brand |
| 12 | **Supplier match** | AliExpress / CJ / Zendrop title+image search (you already have `app/api/cj/*` and `app/api/zendrop/*`) | **If you cannot buy it from a supplier, it is a brand.** This is the cleanest single test. |

Output a `brandScore` 0–100 and show a **BRAND** badge rather than silently dropping rows — so the threshold stays tunable against real output.

---

## 3. Q2 — The corrected algorithm

**Core inversion: the unit of analysis is the PRODUCT, not the ad and not the advertiser.**
**Core signal: independent-seller replication — N unrelated domains advertising the same physical product.**

### Stage 0 — Seeding (replace the generic hooks)

Three seed classes in parallel:
- **(a) Unbranded-store seeds** — `myshopify.com` plus dropship theme/app footprints. Give this its own actor run and its own `max_ads` budget so it isn't crowded out.
- **(b) Learned product nouns** — keep `extractProductNouns`, but feed it **only ads that passed the brand filter**. Right now it learns brand vocabulary and reinforces the bias every run.
- **(c) Upstream seeds** — TikTok / TikTok Shop product names trending 7–21 days. Per your own spec: organic discovery first, Meta as *verification*. A product going viral on TikTok reaches Meta ~2–3 weeks later; seeding Meta from TikTok names is how you arrive early instead of late.

### Stage 1 — Product identity & clustering (this is the whole fix)

Cluster ads into products, in priority order:

1. **Perceptual hash (pHash/dHash, 64-bit) of ad image + video thumbnail.** Dropshippers reuse the *supplier's* photos and copy each other's video. Hamming distance ≤ 8–10 = same product. This is how PiPiADS / Winning Hunter dedupe, and it is the only method that sees "6 different stores, one product" — your URL grouping cannot.
2. **Product-title similarity** from the store's `/products.json` (normalized token-set ratio ≥ 0.8).
3. **Ad-copy shingle overlap** — dropship scripts are copied near-verbatim.
4. Fallback: landing URL (current behaviour).

A cluster carries: `{ distinctDomains, distinctPageIds, distinctCreatives, earliestAdDate, latestAdDate, priceRange, supplierMatch }`.

### Stage 2 — Hard gates (binary, before any scoring)

Reject if **any** is true:
- `brandScore >= threshold` (§2)
- non-physical / non-dropshippable offer type
- landing domain in reject class
- **no supplier match** — can't source it, it's dead
- `earliestAdDate > 270 days` **and** `distinctDomains > 15` — saturated, you're late
- price < $15 (no margin at Meta CPMs) or > $200 (cold-traffic impulse ceiling), unless high-ticket mode

### Stage 3 — Score the survivors on 4 bounded, banded axes

No monotonic "more is better" anywhere.

| Axis | Weight | Metric | Band |
|---|---:|---|---|
| **Independent replication** | 40% | `distinctDomains` in the cluster, with different registrants | 1 = unproven · **3–12 = peak** · >20 = saturated, score falls |
| **Freshness & acceleration** | 25% | earliest ad across cluster; **Δ distinctDomains vs last scan** | <14d unproven · **14–120d peak** · >270d falls off. New sellers entering week-over-week is the real "scaling hard" signal — you already store session history, you're just diffing `replicationCount` instead of domain count |
| **Commercial viability** | 20% | supplier COGS vs landing price, weight/size, unbranded product, no cert/fragility risk | margin ≥ 3× landed |
| **Demand quality** | 15% | problem-solving copy (`stop X`, `no more Y`, before/after), video-first creative, TikTok corroboration, comment intent | — |

**Invert the current brand terms:**
- high `pageLikes` → **penalty**, not bonus
- very long `daysRunning` → **penalty** past ~270d
- one advertiser with 20 creative variants → **neutral**, not +60. Rename `replicationCount` to `adVariants` in the UI so it stops reading as "many stores".

### Stage 4 — Supplier match

Run AliExpress/CJ/Zendrop image+title search per cluster. Two jobs: proves it's dropshippable (the cleanest anti-brand test), and returns real COGS for the margin axis.

### Stage 5 — Output decisions, not a leaderboard

One product = one row. Emit `TEST / INVESTIGATE / WATCH / REJECT` **with the failing gate named**, plus the seller list (domains) that justify the replication count.

---

## 4. Ship order (impact ÷ effort)

| # | Change | LOC | Effect on your current 20 rows |
|---|---|---:|---|
| 1 | Domain reject-list + offer-type classifier | ~30 | removes 8 rows (apps, supplements, telehealth) |
| 2 | Invert `pageLikes`, band `daysRunning` at 270d | ~10 | removes ~5 more (1945 Air Force, Pocket FM, Goods Sort, HaloSphere) |
| 3 | Rename `sellerCount`→`adVariants`; compute real `distinctDomains` **across** clusters via image pHash | ~80 | **the actual fix** — makes multi-store replication visible for the first time |
| 4 | RDAP domain age + `/products.json` enrichment on top 30, cached | ~60 | separates new dropship stores from established DTC |
| 5 | Re-weight scoring to the 4 axes above | ~50 | final ranking |
| 6 | Supplier match gate (CJ/Zendrop routes already exist) | ~60 | removes anything unsourceable |
| 7 | Reseed: dedicated `myshopify.com` run + TikTok-derived nouns | ~40 | changes the input population, not just the filter |

Steps 1–3 are one afternoon and will change the output character completely.

---

## 5. Sources

- https://brandsearch.co/blog/find-winning-products-ad-library
- https://www.sellthetrend.com/blog/dominate-facebook-winning-product-research-with-these-methods
- https://nichedropshipping.com/find-winning-products-on-facebook/
- https://www.minea.com/competitor-analysis/competitor-spy-tools/facebook-ads-library
- https://www.elsner.com/shopify-ecommerce-platform-detection-methods/
- https://hostadvice.com/blog/monetization/dropshipping/dropshipping-detector/
