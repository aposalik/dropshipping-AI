# TASK: Fix the Niche Scraper so it returns dropshippable products, not brands

## Repo & file

- **Repo (edit THIS copy):** `~/.openclaw/workspace/Dropshipping-AI`
  There is a stale duplicate at `~/Documents/Dropshipping-AI` — **do not touch it.**
- **Main file:** `panel/app/api/niche-scraper/run/route.ts` (564 lines)
- **Frontend:** `panel/app/(dashboard)/niche-scraper/page.tsx`
- **DB schema:** `panel/lib/db.ts` (libsql/Turso; use the exported `async execute(sql, args)` helper)

## Background — what is wrong

The scraper pulls Meta Ad Library ads via the Apify actor `curious_coder/facebook-ads-library-scraper`, groups them, scores them, and returns the top 20. Every result is an established brand or a non-physical offer (mobile games, supplement subscription funnels, telehealth), not a dropshippable product.

Three root causes, all in `route.ts`:

1. **No offer-type filter.** Nothing checks whether the ad is even for a physical product. Results included `play.google.com` mobile games and `itunes.apple.com` apps.
2. **The score pays points for being a brand.** `pageLikes > 50000 → +10` and `daysRunning >= 30 → +25` with no upper bound, so an ad running 1396 days scores like a brand-new one.
3. **`sellerCount` measures the opposite of what we want.** Ads are grouped by landing URL (`normalizeProductUrl(link_url)`, line 221), then `distinctSellers` counts Facebook Pages *within that one URL group* (line 255). Two independent stores selling the same product have different domains → different groups → both report `sellerCount = 1`. The only way the count exceeds 1 is one company running multiple Pages. It is a brand detector, and it is awarded +30.

**The business goal:** we sell **unbranded problem-solving products**. The signal we want is *many DIFFERENT independent stores advertising the SAME physical product*. That signal is currently invisible to the code.

---

## TASK 1 — Reject non-dropshippable offers

Add a filter that runs **before** scoring, inside `groupAdsIntoProducts()` (or as a pre-pass over `dedupedAds`).

**1a. Domain blocklist.** Reject any ad whose landing `link_url` host matches:

```
play.google.com, itunes.apple.com, apps.apple.com, apps.facebook.com
amazon.com, amazon.co.uk, amazon.de (any amazon.* TLD)
linktr.ee, facebook.com, instagram.com, m.me
clickfunnels.com, gohighlevel.com, systeme.io, kajabi.com, teachable.com
typeform.com, jotform.com, calendly.com, hubspot.com
```

Match on the registrable host and its subdomains. Reuse the existing `extractDomain()`.

**1b. Offer-type keyword classifier.** Build `classifyOfferType(adCopy, ctaText, linkTitle): 'physical' | 'app' | 'supplement' | 'telehealth' | 'subscription' | 'leadgen' | 'info'`. Lowercase the combined text and match:

- `app` — `download the app`, `install now`, `get the app`, `app store`, `google play`, `free trial`, `play now`, `download free`
- `supplement` — `capsules`, `gummies`, `supplement`, `doctor formulated`, `clinically studied`, `clinically proven`, `dietary`, `mg per serving`, `probiotic`, `ashwagandha`, `mushroom blend`, `nootropic`
- `telehealth` — `prescription`, `licensed provider`, `consultation`, `telehealth`, `prescribed`, `doctor visit`, `treatment plan`
- `subscription` — `subscribe & save`, `subscribe and save`, `cancel anytime`, `monthly plan`, `per month`, `membership`, `auto-refill`, `first month free`
- `leadgen` — `book a call`, `free quote`, `schedule a demo`, `apply now`, `get a quote`, `sign up free`
- `info` — `free ebook`, `masterclass`, `webinar`, `free training`, `course`, `coaching`

Anything not matching = `physical`. **Keep only `physical`.**

**1c.** Both rejections must be logged (count per reason) and returned in the `stats` object of the `action=results` response as `rejected: { domain: n, offerType: { app: n, supplement: n, ... } }`, so we can tune thresholds against real output.

**Expected effect:** removes 1945 Air Force, Goods Sort, Pocket FM (apps); Cholesterol Wellness Hub, Nerve Support Community, RYZE Superfoods, GroundingWell (supplements); Hers (telehealth). ~8 of the current 20 rows.

---

## TASK 2 — Stop paying points for being a brand

Edit `scoreAndClassify()` (lines ~100–160).

**2a. Line 146 — invert page likes.** Currently:
```ts
if (pageLikes > 50000) { score += 10; reasons.push(`${Math.round(pageLikes/1000)}K page likes`); }
else if (pageLikes > 10000) { score += 5; reasons.push(`${Math.round(pageLikes/1000)}K likes`); }
```
Replace with a band where big pages are a **penalty**:
- `< 5_000` → `+10`, reason `"small page (fresh store)"`
- `5_000–50_000` → `+5`, reason `"scaling store"`
- `50_000–250_000` → `0`, reason `"established DTC"`
- `> 250_000` → `-25`, reason `"${n}K page likes (brand)"`

**2b. Line 134 — band the runtime.** Currently `daysRunning >= 30 → +25` with no ceiling. Replace with:
- `< 7` → `0`
- `7–13` → `+10`, `"${d} days active"`
- `14–120` → `+25`, `"Running ${d} days (proven)"` ← peak
- `121–270` → `+10`, `"Running ${d} days"`
- `> 270` → `-20`, `"Running ${d} days (window closed / brand)"`

**2c. Lines 125–127 — `sellerCount` block.** This currently awards `+30` for `>= 5` while labelling it `(saturated)`. **Delete this block entirely.** It is replaced by the real cross-store metric in Task 3. Remove `sellerCount` from the `scoreAndClassify` signature.

**2d.** Reduce `replCapped * 3` (line 129–130) from `*3` to `*1` and cap at 15 → max 15 points. This is single-advertiser creative volume (Meta's `collation_count`), i.e. budget, not replication. Change its reason text from `"${n}× replication (scaling hard)"` to `"${n} ad variants"`.

**Expected effect:** removes HaloSphere (815 days), Lucky Bear (452/380 days), and demotes the remaining long-running brand pages.

---

## TASK 3 — Count real cross-store replication (the actual fix)

**Goal:** detect that N *different domains*, run by *unrelated advertisers*, are advertising the *same physical product*. Dropshippers reuse the supplier's product photos and copy each other's video, so **identical/near-identical ad creatives across different domains is the signal.**

### 3a. Perceptual hash (dHash)

`sharp` (`^0.35.4`) is **already a dependency** — do not add a new image library.

Write `async function dHash(imageUrl: string): Promise<string | null>`:
1. Fetch the image with a 5s timeout; return `null` on any failure.
2. `sharp(buffer).greyscale().resize(9, 8, { fit: 'fill' }).raw().toBuffer()`
3. For each of the 8 rows, compare each pixel to its right neighbour → 8 bits/row → 64 bits total.
4. Return as a 16-char hex string.

And `function hammingDistance(a: string, b: string): number` over those hex strings.

**Same product ⇔ Hamming distance ≤ 10.**

### 3b. Cache hashes in the DB

Add to the schema block in `lib/db.ts`:

```sql
CREATE TABLE IF NOT EXISTS niche_image_hashes (
  image_url  TEXT PRIMARY KEY,
  dhash      TEXT NOT NULL,
  created_at TEXT NOT NULL DEFAULT (datetime('now'))
);
CREATE INDEX IF NOT EXISTS idx_niche_hashes_dhash ON niche_image_hashes(dhash);
```

Look up before fetching; insert after computing. This makes repeat scans of the same niche cheap.

### 3c. Two-level clustering

Replace the single URL-based grouping at line 221. New order:

1. **Level 1 — store group:** group ads by `normalizeProductUrl(link_url)` (existing behaviour). This is "one product listing on one store".
2. **Level 2 — product cluster:** merge Level-1 groups whose representative creative hashes are within Hamming ≤ 10 of each other. Use union-find or simple transitive merging. Merge groups even when their domains differ — **that is the entire point.**
3. If a group has no usable image, fall back to comparing normalized ad-copy text (token overlap ≥ 0.7) before leaving it as its own cluster.

Each merged **product cluster** must carry:
```ts
{
  distinctDomains: number   // count of unique registrable domains in the cluster
  domains: string[]         // the actual list, for the UI
  distinctPageIds: number
  adVariants: number        // former replicationCount (Σ collation_count)
  adCount: number
  earliestAdDate: number    // min start_date across the WHOLE cluster
  pageLikes: number         // max
}
```

### 3d. Score on `distinctDomains`, banded

Add to `scoreAndClassify()` as the **largest single term** — it replaces the deleted `sellerCount` block:

- `1` → `0`, reason `"single seller (unproven)"`
- `2` → `+15`, `"2 stores selling this"`
- `3–12` → `+45`, `"${n} independent stores (validated)"` ← **peak**
- `13–20` → `+20`, `"${n} stores (getting crowded)"`
- `> 20` → `-15`, `"${n} stores (saturated — you're late)"`

### 3e. Fix the acceleration diff

The existing `collationDelta` logic diffs `replicationCount` against the previous session. Change it to diff **`distinctDomains`** instead — new stores entering week-over-week is the real "scaling" signal. Keep the same +20/+10 bands, reason `"+${n} new stores since last scan (accelerating)"`.

### 3f. Performance constraint — IMPORTANT

`export const maxDuration = 55` (Vercel Hobby, 60s hard limit) and the route uses a 3-endpoint async architecture (`POST` starts the actor, `GET ?action=status` polls, `GET ?action=results` scores). Hashing 500 images will blow the 55s budget.

Requirements:
- Only hash ads that **survived Task 1** (typically 100–200, not 500).
- Cap at **150 images per scan**; process the highest-`collation_count` ads first.
- Fetch with **concurrency 10** (simple promise pool, not `Promise.all` over everything).
- Check the DB cache first.
- **If this still exceeds ~40s, split it out:** add a fourth step `GET ?action=cluster` that does hashing + clustering and stores the result, and have `?action=results` read it. The frontend already polls, so extend the polling loop in `page.tsx` rather than blocking. Preserve the existing async architecture — do not convert it back to one long blocking request.

---

## TASK 4 — Frontend

In `panel/app/(dashboard)/niche-scraper/page.tsx`:

- The `MetaProduct` interface (lines 13–27): rename `replicationCount` → `adVariants`, rename `sellerCount` → `distinctDomains`, add `domains: string[]`.
- Line ~257 and ~694: change the `"${n}× replication"` / `"${n}× repl"` labels to `"${n} ad variants"`.
- Line ~265 and ~703: the SELLERS column now shows `distinctDomains`, labelled **STORES**. Colour thresholds: `>= 3` success, `2` accent, `1` muted, `> 20` warning/red.
- On hover or expand, list `domains[]` so the user can verify the stores are genuinely unrelated.
- Lines ~435–445: update the pool-save payload field names to match.

Keep the existing visual design system and CSS variables. Do not restyle the page.

---

## Constraints

- **No new npm dependencies.** `sharp` covers hashing.
- Keep the 3-endpoint async architecture and the 55s `maxDuration`.
- Keep TypeScript strict — no `any`. The file uses `Record<string, unknown>` casts; follow that style.
- All new DB writes go through the exported `async execute()` from `lib/db.ts`.
- Failures in hashing/enrichment must be **non-fatal** — fall back to URL grouping and continue, matching the existing `catch {}` pattern.
- Do not change `META_AD_SEARCH_TERMS` or the Apify actor in this pass. Seeding is a separate task.

## Acceptance criteria

Run a scan on niche `all`, market `US`, and verify:

1. **Zero** results with a landing domain of `play.google.com`, `itunes.apple.com`, or `apps.apple.com`.
2. **Zero** results whose ad copy classifies as supplement / telehealth / subscription.
3. No result with `daysRunning > 270` in the top 10.
4. No result with `pageLikes > 250_000` in the top 10.
5. At least one result with `distinctDomains >= 2` where the domains are **genuinely different companies** — verify by opening two of them and confirming the same physical product is sold on both.
6. No duplicate rows for the same store (the current output has Nobl ×2, Lucky Bear ×2, Uproot Clean ×2, Together Through Menopause ×2 — all must collapse into single rows).
7. `stats.rejected` is populated and the counts are plausible.
8. `npm run build` passes with no type errors.

## Reference

Full analysis and the longer-term roadmap (supplier matching, RDAP domain age, `/products.json` enrichment, reseeding): `docs/BRAND-FILTER-AND-SCORING-REDESIGN.md`.
