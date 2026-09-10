# Dropshipping Store Builder — System Plan

## What This System Does

Given a product (URL or Shopify product handle) + a color palette choice:
→ Generates a complete, professional Shopify theme
→ Uploads it to the Shopify store via API
→ Ready to publish in minutes

---

## Architecture

```
INPUT
  Product URL (Amazon / AliExpress)
  OR Shopify product handle (already in store)
  + Color Palette selection
        │
        ▼
┌─────────────────────┐
│   RESEARCH AGENT    │
│                     │
│ 1. Audit template   │  ← what sections exist, what does each need?
│ 2. Audit product    │  ← what info do we already have?
│ 3. Gap analysis     │  ← what's missing?
│ 4. Web search       │  ← fill the gaps with real info
│                     │
│ Output: Product Profile (JSON)
└─────────────────────┘
        │
        ▼
┌─────────────────────┐
│    COPY AGENT       │
│                     │
│ Takes Product Profile
│ Writes content for every section:
│  - Headline + subheadline
│  - 5 benefit bullets
│  - Story paragraph
│  - 6 FAQ (Q + A)
│  - Comparison table (3 rows)
│  - 3 customer reviews
│  - Trust badge text
│  - Ticker items
│  - Announcement bar text
│  - Guarantee section copy
│                     │
│ Output: Content Map (JSON)
└─────────────────────┘
        │
        ▼
┌─────────────────────┐
│   TEMPLATE ENGINE   │
│                     │
│ Takes: Master Template + Content Map + Color Palette
│ Fills every placeholder in every .liquid file
│ Applies color palette as CSS variables
│                     │
│ Output: Complete theme folder (ready to upload)
└─────────────────────┘
        │
        ▼
┌─────────────────────┐
│   DEPLOY AGENT      │
│                     │
│ Creates new theme via Shopify API
│ Uploads all files one by one
│ Reports: theme ID, preview URL
│ User: manually uploads product images in Shopify admin
└─────────────────────┘
```

---

## Components

### 1. Master Template Theme
- Built from the TheSleepDeep clone (user builds manually, Althor analyzes)
- Dawn-based: custom sections added on top
- Every piece of text is a placeholder: `{{headline}}`, `{{benefit_1}}`, `{{faq_1_q}}` etc.
- Every image is an empty slot (user fills manually from Shopify admin)
- Color variables are in one place in CSS — palette swappable

**Sections to include:**
- Announcement bar
- Header (logo + nav + cart)
- Product hero (image gallery left, info right)
- Feature ticker
- Icon/trust bar
- Story section
- Benefits grid (4 cards)
- How-to-use steps (3 steps)
- Comparison table
- Reviews section (3 cards + aggregate rating)
- FAQ accordion (6 questions)
- Guarantee banner
- Footer

---

### 2. Color Palette System

User chooses from pre-built palettes OR inputs custom colors.

**Pre-built palettes:**
| Name | Background | Text | Button | Accent |
|---|---|---|---|---|
| TheSleepDeep | #fdfbf7 (cream) | #121212 | #dd1d1d (red) | #dd1d1d |
| Clean White | #ffffff | #111111 | #2563eb (blue) | #2563eb |
| Luxe Black | #0a0a0a | #f5f5f5 | #c9a84c (gold) | #c9a84c |
| Soft Rose | #fff8f8 | #1a1a1a | #e05c8a (pink) | #e05c8a |
| Forest | #f7faf7 | #1a2a1a | #2d7a4f (green) | #2d7a4f |

**Custom option:** User inputs hex codes for:
- Background color
- Text color
- Button color
- Button text color
- Accent/highlight color

---

### 3. Research Agent — Detail

**Input:** Product URL or Shopify handle

**Process:**
1. Fetch product page → extract: title, price, existing description, bullet points, images count
2. Check master template → list all sections + what content each requires
3. Compare: what's provided vs what's needed → build missing list
4. Web search for each missing item:
   - Benefits → search "{product} benefits" + read top results
   - Target audience → search "{product} who buys" + read reviews
   - FAQ → search "{product} common questions"
   - Comparison angle → search "{product} vs alternatives"
5. Synthesize into Product Profile

**Output (Product Profile JSON):**
```json
{
  "product_name": "...",
  "product_handle": "...",
  "price": "...",
  "target_buyer": "...",
  "pain_points": ["...", "..."],
  "key_benefits": ["...", "...", "...", "...", "..."],
  "best_marketing_angle": "...",
  "competitor_price_range": "...",
  "faq_topics": ["...", "...", "...", "...", "...", "..."],
  "comparison_vs": ["...", "..."]
}
```

---

### 4. Copy Agent — Detail

**Input:** Product Profile JSON

**Output (Content Map JSON):**
```json
{
  "announcement_bar": "...",
  "headline": "...",
  "subheadline": "...",
  "bullets": ["...", "...", "...", "...", "..."],
  "story_text": "...",
  "benefits": [
    {"icon": "🌿", "title": "...", "body": "..."},
    ...
  ],
  "steps": [
    {"number": "1", "title": "...", "body": "..."},
    ...
  ],
  "faq": [
    {"q": "...", "a": "..."},
    ...
  ],
  "reviews": [
    {"name": "...", "stars": 5, "text": "...", "date": "..."},
    ...
  ],
  "comparison_rows": [
    {"feature": "...", "us": true, "others": false},
    ...
  ],
  "guarantee_text": "...",
  "ticker_items": ["...", "...", "...", "...", "..."]
}
```

---

### 5. Deploy Agent — Detail

**Input:** Filled theme folder + Shopify credentials

**Process:**
1. POST `/admin/api/2024-01/themes.json` → create new empty theme with product name
2. Walk through all theme files
3. PUT each file to `/admin/api/2024-01/themes/{id}/assets.json`
4. Report theme ID and preview URL

**Image handling:**
- Template uses `{{ product.featured_image | image_url }}` where possible
- Sections that need static images show a grey placeholder
- User goes to Shopify Admin → Customize → uploads images manually

---

## What Needs to Be Built

| Component | Status | Depends On |
|---|---|---|
| Master Template Theme | ⏳ User building manually | — |
| Template parameterization | ⏳ After ZIP received | Master template |
| Color palette system | 🔲 Not started | Template |
| Research Agent (code) | 🔲 Not started | — |
| Copy Agent (code) | 🔲 Not started | — |
| Deploy pipeline (code) | 🔲 Not started | Template |
| CLI / interface to run it | 🔲 Not started | All above |

---

## Next Step

**User:** Build the TheSleepDeep clone using the YouTube method (screenshot → Claude → .liquid sections in Dawn theme). Download the theme ZIP. Share it with Althor.

**Althor:** Analyze the ZIP, identify every section, extract what content each section needs, build the parameterized master template.

---

## Input Format (when system is ready)

```bash
# Option A: Product URL
create-store --url "https://amazon.com/dp/..." --palette "thesleepdeep"

# Option B: Shopify product already added
create-store --handle "golden-scalp-massager" --palette "clean-white"

# Option C: Custom colors
create-store --handle "..." --bg "#fff" --text "#111" --button "#e05c8a"
```

---

# Sellora Ad Manager Automation v2 — Phase Plan

**Status:** Phases 0–9 implemented locally through 2026-09-10 in isolated branch `phase/ad-manager-v2-phase0`. Nothing has been pushed or deployed.

**Docs:**
- `docs/AD-MANAGER-AUTOMATION-WORKFLOW.md`
- `docs/Sellora-Ad-Manager-Automation-Workflow.pdf`
- `docs/AD-MANAGER-AUTOMATION-WORKFLOW-v2.md`
- `docs/Sellora-Ad-Manager-Automation-Workflow-v2.pdf`

## Goal

Automate the hard Meta Ads Manager work for dropshipping while keeping risky money-spending decisions under human approval. Sellora should become a profit-aware advertising decision engine, not a simple rules bot.

## Final Workflow

Product Pool → Economics Engine → Creative Matrix → Advantage+ Campaign Builder → Tracking Health → Funnel Analytics → Confidence Engine → Recommendations → Safe Actions

## Implementation Phases

| Phase | Name | Outcome |
|---|---|---|
| 0 | Stabilize current code | **Code complete locally:** branch reconciled, build/TypeScript/tests pass, Ad Manager lint has 0 errors. **External blocker:** stored Meta token expired 2026-08-25 and must be reconnected before live campaign verification. |
| 1 | Meta Insights Foundation | **Implemented locally:** campaign/adset/ad/creative drill-down, deeper funnel metrics, daily snapshots, history API, and full insight sync. Live routes verified; connected account currently has 0 campaigns. |
| 2 | Shopify + Economics Engine | **Implemented locally:** campaign/product mapping, explicit cost profiles, break-even/target CPA and ROAS, Shopify order/refund snapshots, exact-UTM reconciliation, actual contribution profit, and fail-closed scaling gates. |
| 3 | Pixel + CAPI Tracking Health | **Implemented locally:** deterministic fail-closed health checks, same-period Shopify comparison, daily snapshots/history, authenticated read-only sync API, dashboard cards, and scaling gate. |
| 4 | Funnel Diagnosis | **Implemented locally:** deterministic tracking-first account/campaign diagnosis, conservative stage samples and thresholds, Shopify-trusted economics gating, daily persistence/history, authenticated read-only API, and advice-only dashboard cards |
| 5 | Creative Testing Matrix | **Implemented locally:** explicit manual taxonomy, persisted label history, defensible test cells, guarded performance rollups, tracking-aware neutral evidence, and Ad Manager matrix/editor |
| 6 | Confidence + Recommendations | **Implemented locally:** deterministic, tracking-first and Shopify-truth confidence states, persisted daily history, prioritized human-only actions, authenticated read-only evaluation API, and Ad Manager recommendation center |
| 7 | Advantage+ Campaign Builder | **Implemented locally:** strict reviewed local drafts, exact Shopify economics + tracking gates, modern broad audience/automatic placements strategy, and idempotent PAUSED-only Meta materialization |
| 8 | Safe Action Buttons | **Implemented locally:** two-step reviewed pause/resume with exact confirmation and conservative transport handling, audited recommendation/alert resolution, deterministic local replacement briefs, and action-log UI |
| 9 | Controlled Auto-Optimizer | **Implemented locally:** fail-closed recommendation/shadow policy, local alerts/briefs, queue-only approved pause candidates, and approval-only scale proposals; no scheduler or live mutation |

## Recommended First Build Scope

1. Phase 0 — stabilize current branch/build.
2. Phase 1 — Meta insights foundation.
3. Start Phase 2 — economics fields and break-even CPA.
4. Start Phase 3 — tracking health card.
5. Basic Phase 6 — recommendation states only.

**Do not enable automatic budget increases in the first implementation pass.**

## Phase 0 Verification — 2026-09-09

- Safety snapshot: `backup/pre-phase0-20260909-0010` at commit `090454c`.
- Isolated implementation branch: `phase/ad-manager-v2-phase0` from current `origin/main`.
- Existing local work reapplied without merge conflicts.
- Production build: PASS (`next build`, 99 routes/pages generated).
- TypeScript: PASS (`tsc --noEmit`).
- Tests: PASS (13 niche tests + 3 Meta tests).
- Ad Manager/Meta targeted lint: 0 errors; only three existing `<img>` optimization warnings.
- Meta API transport hardened so tokens use the `Authorization` header rather than URL/body parameters.
- Live Meta credential check: configured, but token rejected with OAuth code 190/subcode 463 because it expired on 2026-08-25.
- Full-repository ESLint still contains legacy errors outside the Ad Manager scope; it does not block the verified production build and remains separate cleanup debt.
- Meta was reconnected by Salik; live account and campaign read access verified on 2026-09-09. Phase 0 is complete.

## Phase 1 Verification — 2026-09-09

- Added campaign → ad set → ad drill-down, including creative metadata and thumbnail/destination context.
- Added normalized metrics: spend, impressions, reach, clicks, link clicks, outbound clicks/CTR, CTR, CPC, CPM, frequency, LPV, ATC, checkout, purchases, purchase value, CPA, ROAS, and AOV.
- Added `meta_insight_snapshots` with one updatable snapshot per account/object/level/preset/day.
- Added authenticated history endpoint: `/api/meta/insights/history`.
- Added authenticated deep-sync endpoint: `/api/meta/insights/sync` with bounded concurrency and partial-failure reporting.
- Dashboard now exposes **Sync All Insights** and saves snapshots during normal drill-down reads.
- Live connected-account verification: campaign route 200, deep-sync route 200, history route 200. The account currently returns 0 campaigns, so ad/ad-set live payloads cannot yet be exercised against real objects.
- Production build: PASS (101 routes/pages).
- TypeScript: PASS.
- Tests: 18/18 PASS (13 niche + 5 Meta).
- Targeted Ad Manager/Meta lint: 0 errors; only three existing image optimization warnings.

## Phase 2 Verification — 2026-09-09

- Uses the existing Shopify app access token through `X-Shopify-Access-Token`; tokens are never placed in URLs or response payloads.
- Added product economics profiles covering selling price, supplier cost, inbound freight, PrepLarge receiving, pick/pack, outbound shipping, payment fees, refund reserve, discounts, other variable costs, and target margin.
- Added explicit Meta campaign → Shopify product mappings. Campaigns created from a selected Shopify product save the mapping automatically.
- New Sellora campaigns include exact attribution tags: campaign ID in `utm_campaign` and dynamic ad ID in `utm_content`.
- Added paginated Shopify product and order readers and normalized order/refund snapshots.
- Added exact UTM reconciliation against non-cancelled/non-refunded Shopify product orders.
- Added projected break-even CPA/ROAS and target CPA/ROAS, plus actual Shopify net revenue, costs, contribution profit, margin, CPA, and ROAS.
- Fail-closed states: `PRODUCT NOT LINKED`, `COST DATA INCOMPLETE`, and `ATTRIBUTION INCOMPLETE`; all block scale eligibility.
- Removed the dashboard's fabricated fixed 30% profit estimate; profit is unknown until explicit economics and reconciliation are available.
- Added inline economics setup and profit reporting to each Ad Manager campaign card.
- Database schema test: all three Phase 2 tables and indexes created successfully.
- API integration test on isolated SQLite: profile PUT/GET and mapping PUT/GET PASS; projected break-even CPA returned `$21.25` for the fixture.
- Live read-only/derived-data verification: one Shopify connection returned one active product and valid order access; current 30-day order count is 0. Another active store record returned Shopify 401 and needs reconnection or deactivation; partial sync remains operational.
- Live Meta account still has 0 campaigns, so real campaign/order reconciliation awaits campaign and order data.
- Production build: PASS (104 routes/pages).
- TypeScript: PASS.
- Tests: 27/27 PASS (13 niche + 14 Meta/economics/Shopify).
- Targeted Phase 2 lint: 0 errors; only three existing image optimization warnings.

## Phase 3 Verification — 2026-09-10

- Added deterministic `HEALTHY`, `WARNING`, `CRITICAL`, and `NOT_ENOUGH_DATA` tracking-health states with check-level evidence, explanations, observation flags, timestamps, and freshness.
- Evaluates only observed signals: Meta reporting reachability, visible Pixel assignment, funnel event plausibility, purchase value, Meta account currency, and same-period Shopify order/net-revenue data. Browser/server split, deduplication, Event Match Quality, event delay, and duplicate diagnostics remain explicitly `NOT_ENOUGH_DATA` when the API does not expose them.
- Shopify is treated as financial truth. The comparison excludes cancelled/fully refunded orders, uses net revenue after refunds, records refund/cancellation evidence, handles currency mismatch, attribution uncertainty, both-zero periods, incomplete store coverage, and a five-purchase minimum sample.
- Added additive `meta_tracking_health_snapshots` schema with current/history indexes and one updatable account/preset/day snapshot.
- Added authenticated `GET /api/meta/tracking-health` for current/history and `POST /api/meta/tracking-health` for read-only external sync/evaluation. No Meta or Shopify writes are performed.
- Added Pixel + CAPI Tracking Health dashboard card with reasons, exact period, checked/source freshness, sync control, comparison totals, and explicit scaling-blocked state.
- Existing economics `safe_to_scale` now also fails closed unless tracking health is `HEALTHY`; monitoring and profit visibility remain available.
- Independent safety review tightened the overall gate: missing Pixel visibility or unavailable browser/server, deduplication, Event Match Quality, delay, or duplicate-event evidence keeps the verdict `NOT_ENOUGH_DATA` and blocks scaling even when observable purchase totals align.
- Follow-up correction: an empty legacy `/adspixels` response is not treated as proof that no Shopify Meta Dataset exists. It now produces `NOT_ENOUGH_DATA` with an explicit Dataset/asset-verification explanation; a regression test covers this distinction.
- Unit/schema tests: 30/30 PASS, including all health states, zero/one-sided data, count/revenue discrepancies, currencies, freshness, missing diagnostics, legacy-Pixel/Dataset ambiguity, scaling gate, and additive schema/index bootstrap.
- TypeScript `tsc --noEmit`: PASS. Targeted Phase 3 ESLint: PASS. `git diff --check`: PASS.
- Production build: PASS (current combined local tree: 106 routes/pages, including `/api/meta/tracking-health`).
- Safe live correction: stale duplicate store 1 (`Petsey`) was set inactive in Turso; store 2 (`Pawsy`) remains active. Meta is reachable with 0 campaigns, so there is still no basis for a healthy/scalable verdict until Dataset assignment and real event evidence are verified.
- Honest limitation: Meta's standard Insights/account reads do not expose browser/server split, deduplication, Event Match Quality, event delay, or duplicate-event diagnostics with the current integration, so those checks are never inferred as healthy.

## Phase 4 Verification — 2026-09-10

- Added deterministic diagnoses: `NOT_ENOUGH_DATA`, `TRACKING_PROBLEM`, `CREATIVE_PROBLEM`, `TRAFFIC_OR_SITE_HANDOFF_PROBLEM`, `PRODUCT_PAGE_OR_OFFER_PROBLEM`, `CHECKOUT_PROBLEM`, `ECONOMICS_PROBLEM`, `NO_CLEAR_BOTTLENECK`, and `HEALTHY_FUNNEL`.
- Documented and implemented conservative precedence: zero delivery → tracking prerequisite → creative → click/site handoff → product page/offer → checkout start/completion → trusted economics → healthy/no-clear fallback.
- Central thresholds: creative requires 1,000 impressions (problem below 0.8% outbound/link CTR; healthy at 1.2%+); handoff requires 30 measured clicks (problem below 65% click→LPV; healthy at 75%+); product page requires 50 LPVs (problem below 5% LPV→ATC; healthy at 8%+); checkout-start requires 10 ATCs (problem below 30% ATC→checkout; healthy at 40%+); checkout completion requires 5 checkouts (problem below 25%; healthy at 35%+); economics requires 5 exactly attributed Shopify orders.
- Tracking `CRITICAL`/`WARNING` is diagnosed before downstream stages. Missing core event/reconciliation evidence returns `NOT_ENOUGH_DATA`. Phase 3 now separates `diagnosisEligible` from `scalingEligible`: aligned, sufficient observable Meta/Shopify evidence may enable advice-only diagnosis with confidence capped while advanced CAPI diagnostics remain unavailable, but scaling still requires fully `HEALTHY` tracking. Economics is diagnosed only from Phase 2 `READY`, reliable exact attribution and negative Shopify contribution profit; Meta ROAS never infers profit.
- Every result contains guarded stage rates, CPA/ROAS, evidence values and samples, thresholds, severity, confidence, reasons, recommendations, evaluated/period/source freshness, and an immutable advice-only/no-action policy.
- Added lazily memoized, idempotent additive `meta_funnel_diagnosis_snapshots` table/index bootstrap in the Phase 4 store module without editing shared `lib/db.ts`; daily account/campaign snapshots support current/history reads.
- Added authenticated `GET/POST /api/meta/funnel-diagnosis`. `GET` returns current/history; `POST` performs Meta reads plus Phase 3/Phase 2 derived evaluation and internal snapshot persistence only. It does not mutate Meta, Shopify, campaigns, or spend.
- Ad Manager now shows account and campaign diagnosis, confidence, evidence, reason, recommendation, exact dates/source age, Evaluate/Refresh, and explicit `ADVICE ONLY · NO ACTION TAKEN` messaging while preserving monitoring when blocked.
- Focused Phase 4 tests: 19/19 PASS, covering every diagnosis, zero/no data, low samples, threshold boundaries, tracking/economics precedence, diagnosis-versus-scaling separation, confidence capping, guarded division, determinism/no side effects, and additive persistence/index round-trip.
- Existing Meta suite: 30/30 PASS. TypeScript `tsc --noEmit`: PASS. Targeted Phase 4 ESLint: PASS. `git diff --check`: PASS. Production build: PASS (107 routes/pages including `/api/meta/funnel-diagnosis`).
- Auth route smoke check: unauthenticated GET and POST are redirected to `/login` by middleware; route handlers also retain explicit session checks.
- Independent live read-only Meta recheck PASS: token/account reachable, currency USD, 0 campaigns. The legacy `/adspixels` endpoint still exposes 0 assets even after Salik connected Shopify's newer Meta Dataset, so Phase 3 correctly reports that specific asset evidence as unavailable rather than absent. With zero delivery, Phase 4 returns `NOT_ENOUGH_DATA`, an informational reason, monitoring-only recommendation, and no action.

## Phase 5 Verification — 2026-09-10

- Added a required, explicit manual taxonomy for angle, hook, concept, format, creator type, CTA, and offer, plus optional notes, product identity, and declared test group. Input is whitespace-normalized and length-bounded; labels are never inferred from ad copy, names, or thumbnails.
- Added lazily memoized, idempotent tables for current labels, append-only label history, and daily matrix snapshots without editing shared `lib/db.ts`. Account + ad ID is the stable key; creative ID, original/current ad names, and audit timestamps preserve identity through renames.
- Test cells require one account and date window, the same campaign/product unless a test group is explicitly declared, and compatible campaign objective/audience context when those signals are available. Every mismatch is surfaced as a confounder.
- Central conservative gates: upper-funnel comparison requires 1,000 impressions and 20 outbound/link clicks per item; conversion comparison additionally requires `HEALTHY` tracking, 50 clicks, and 5 purchases per item; a relative signal requires at least a 20% difference. Confidence is capped at `LOW` for upper-funnel and `MEDIUM` for conversion evidence.
- Neutral Phase 5 states are `NOT_ENOUGH_DATA`, `UNLABELED`, `COLLECTING_DATA`, `NOT_COMPARABLE`, `COMPARABLE`, `LEADING_SIGNAL`, `LAGGING_SIGNAL`, and `INCONCLUSIVE`. Every relative signal identifies its metric, item/comparator values, sample sizes, comparator, difference, and confidence and explicitly avoids winner/loser language.
- Tracking `WARNING`/`CRITICAL` blocks conversion comparisons. `NOT_ENOUGH_DATA` allows only sufficiently sampled, low-confidence upper-funnel advice. Phase 4 diagnosis is annotation only. Profit is never inferred; conversion evidence states when Phase 2 exact Shopify economics is not `READY`.
- Added authenticated `GET`, `PUT`/`PATCH`, and `POST /api/meta/creative-matrix`: current/history reads, internal manual label writes, and read-only Meta evaluation plus internal snapshots. Campaign detail reads use a deterministic four-worker concurrency bound with partial-failure reporting to avoid rate-limit bursts. Automation policy remains `ADVICE_ONLY`, with no campaign mutation or spending action.
- Ad Manager now includes coverage, matrix/test-cell grouping, evidence/group filters, sample/performance rows, confounders, empty/unlabeled states, and a seven-field manual label editor inside campaign → ad drill-down.
- Focused Phase 5 tests: 12/12 PASS. Existing Meta/Phase 1–3 tests: 30/30 PASS. Phase 4 tests: 19/19 PASS. TypeScript `tsc --noEmit`: PASS. Targeted ESLint: PASS. `git diff --check`: PASS. Production build: PASS (108 routes/pages including `/api/meta/creative-matrix`).
- Independent live read-only recheck on 2026-09-10: the same account had passed shortly before Phase 5, but Meta's current response is `API access blocked` rather than the child's reported expired-token error. The deterministic zero-ad path is covered and returns `NOT_ENOUGH_DATA`, zero coverage, no invented labels, and no action. Live matrix population awaits both restored Meta API access and actual ads.
- Phase boundary: Phase 5 structures experiments and reports conservative evidence only. Phase 6 may later translate that evidence into confidence-rated recommendations.

## Phase 6 Verification — 2026-09-10

- Added the exact deterministic campaign states `NOT_ENOUGH_DATA`, `WATCH`, `LIKELY_LOSER`, `CONFIRMED_LOSER`, `POTENTIAL_WINNER`, and `CONFIRMED_WINNER`, with centralized precedence and threshold constants.
- Tracking `CRITICAL`/`WARNING` overrides performance; stale, missing, or `NOT_ENOUGH_DATA` tracking cannot become a winner/loser. Missing mapping, costs, or exact attribution is a blocker rather than poor performance. Meta ROAS is descriptive only; exact Shopify contribution profit and margin are financial truth.
- Potential winners require `READY` exact Shopify economics, positive contribution profit/margin, healthy scaling-eligible tracking, at least 5 exactly attributed purchases, and no critical funnel contradiction. Confirmed winners additionally require at least 10 purchases and positive persisted evidence from a distinct prior date. `REQUEST_SCALE_APPROVAL` is emitted only when every fail-closed scaling gate passes.
- Likely losers require either at least 5 exactly attributed purchases with negative Shopify contribution profit or no-purchase spend at least 1.5× an explicit target/break-even CPA. Confirmed losers require trusted negative economics plus a stronger/repeated prior-day sample; no arbitrary dollar threshold exists.
- Added deterministic action kinds and ordering: tracking/economics/label completion, data collection, creative/site/offer/checkout review, pause-candidate review, winner monitoring, and scale-approval request. Each action includes evidence, rationale, expected human decision, priority, and approval requirement. The immutable policy forbids automatic pause, scale, spend, campaign mutation, or any executed action.
- Added lazily memoized additive `meta_recommendation_snapshots` account/campaign daily storage and indexes without modifying shared `lib/db.ts`. Same-day evaluations upsert instead of inflating historical confirmation; confirmation reads only distinct prior persisted dates.
- Added authenticated `GET/POST /api/meta/recommendations`: GET returns current/history; POST performs bounded existing campaign reads, combines persisted Phase 3–5 evidence with Phase 2 economics, and writes only internal daily snapshots. No Meta or Shopify write is performed.
- Ad Manager now shows the Daily Action List, account state counts, campaign confidence/evidence/sample cards, state/priority/action filters, blockers, human decisions, approval badges, exact period/freshness, a zero-campaign state, and `RECOMMENDATION ONLY · NOTHING EXECUTED`.
- Focused Phase 6 tests: 18/18 PASS, covering every state, boundaries, no delivery, mapping/cost/attribution blockers, stale/unhealthy tracking, positive/negative Shopify truth, target-CPA-relative no-purchase spend, funnel/creative conflicts, distinct-day stability, same-day dedupe, deterministic priority, safe scale gating, zero campaigns, immutable policy, and temp-SQLite schema/history round-trip.
- Existing Phase 3/Meta tests: 30/30 PASS. Phase 4: 19/19 PASS. Phase 5: 12/12 PASS. TypeScript `tsc --noEmit`: PASS. Targeted Phase 6/Ad Manager ESLint: PASS. `git diff --check`: PASS. Production build: PASS.
- Live Meta verification is currently inconclusive across isolated execution environments: the implementation child observed an expired-session response naming 2026-08-25, while the independent follow-up returned `API access blocked`; a same-day earlier clean read had succeeded with 0 campaigns. No live campaign payload was therefore used for Phase 6 claims. The deterministic zero-campaign path returns an empty action list plus `NOT_ENOUGH_DATA`.
- Limitations: confirmation requires a later distinct daily snapshot; no state is permission to mutate delivery. Confirming Meta read access from the local Sellora UI and accumulating exactly attributed Shopify orders are prerequisites for live winner/loser evidence.

## Phase 7 Verification — 2026-09-10

- Replaced the direct client-payload campaign creator with a persisted local draft workflow: authenticated save/update, exact final review digest, version checks, current server-side readiness revalidation, and one conditional materialization reservation.
- Added strict pure normalization and deterministic payload planning. Unknown fields, modes, CTAs, placements, invalid URLs/countries/currencies/budgets/ages, video creatives, and missing Page/Pixel/Dataset IDs are rejected.
- Modern default is `OUTCOME_SALES` + `OFFSITE_CONVERSIONS`/`PURCHASE`, one ad set, broad geo-only targeting, and no placement arrays. This is labeled as an Advantage+ audience/placements strategy; no unsupported Advantage+ Sales Campaign API flag is claimed.
- Advanced mode adds only explicit age bounds and manual Facebook/Instagram feed, reels, and stories arrays. Campaign, ad set, and ad payloads are forced `PAUSED` server-side.
- Shopify selections preserve store/product/title/image/destination identity and use the exact Phase 2 profile for selling price, variable cost, contribution before ads, break-even CPA/ROAS, and target CPA/ROAS. Product Pool rows preserve pool/source evidence but remain `NOT_READY` until linked to a real Shopify product; no mapping is fabricated.
- The latest Phase 3 account snapshot must be fresh and `HEALTHY`. Missing, stale, `WARNING`, `CRITICAL`, or `NOT_ENOUGH_DATA` evidence blocks Meta materialization while local save remains available.
- Cloudinary image-library and direct-image selections preserve explicit source/ID/name. Video is visibly excluded because the existing creation path has no verified Meta video upload/ID flow.
- Added lazy additive `meta_campaign_drafts`, append-only attempt, and append-only audit tables without changing shared `lib/db.ts`. Same-content saves are idempotent; reviewed content changes clear the digest and increment the version.
- Partial Meta failures persist every checkpointed object ID and become terminal `PARTIAL_FAILURE`; duplicate clicks never create another hierarchy, no cleanup/retry/activation occurs, and Shopify mapping failure is surfaced as partial failure.
- Focused Phase 7 tests: 9/9 PASS. Combined Phase 2–7 Meta/economics/tracking/funnel/matrix/recommendation tests: 88/88 PASS. TypeScript: PASS. Targeted ESLint: PASS. `git diff --check`: PASS. Production build: PASS (110 generated routes/pages in the combined dirty worktree, including `/api/meta/campaign-drafts`). Unauthenticated local route probes correctly redirect the builder and both draft/materialization APIs to login.
- Independent parent review tightened currency validation to an actual supported ISO 4217 allowlist, fixed stale Shopify economics from appearing after switching to Product Pool, and corrected configured Dataset→Pixel fallback when one setting is blank.
- Meta field assumption: Graph API v21 uses `optimization_goal: OFFSITE_CONVERSIONS`, `destination_type: WEBSITE`, and `promoted_object: { pixel_id: <Pixel/Dataset ID>, custom_event_type: PURCHASE }`. The Pixel/Dataset ID is explicit in the reviewed draft and must match a configured `meta_dataset_id`/`meta_pixel_id` when one exists.
- No live Meta write, activation, budget mutation, push, merge, deployment, staging, or commit was performed. The planned total test budget is review information (`daily budget × test days`), not an automatic spend or lifetime-budget instruction.

## Phase 8 Verification — 2026-09-10

- Added a strict Safe Action contract with only `PAUSE_META_OBJECT`, `RESUME_META_OBJECT`, `RESOLVE_RECOMMENDATION`, `RESOLVE_ALERT`, and `GENERATE_REPLACEMENT_CREATIVE_BRIEF`; object status actions are limited to campaign/ad set/ad. The immutable policy is `HUMAN_INITIATED_ONLY` with automatic actions, budget mutation, bulk actions, and automatic rollback disabled.
- Meta pause/resume now requires an authenticated PREPARE followed by EXECUTE using the persisted request ID, version, SHA-256 review digest, and exact typed action name. The server reads the exact Meta object before both steps, validates account ownership/type/status/hierarchy, and rejects stale object name/status/account/digest data. Client object names, statuses, and account IDs are not accepted.
- Resume is explicitly spending-capable and shows the current Phase 3 tracking readiness plus resolvable Phase 6 recommendation/economics blockers. Human confirmation is required but is explicitly not represented as proof of safety, profitability, or scaling readiness. Pause also requires exact confirmation and a separate reviewed resume is the only supported reversal.
- Added lazy additive action request, append-only audit, recommendation resolution, alert resolution linkage, and replacement creative brief tables without modifying shared `lib/db.ts` or `package.json`. Reviewed snapshots/digests are immutable; request keys make PREPARE and local actions idempotent; a conditional reservation prevents duplicate Meta execution.
- Terminal handling is conservative: target-already-held becomes logged `NO_CHANGE` with no Meta POST; confirmed success is re-read when practical; definite HTTP rejection becomes `FAILED`; timeout/network/unreadable or contradictory success becomes `UNKNOWN_EXTERNAL_STATE` with an inspect-Meta/no-retry instruction. Terminal requests never issue a second mutation and no rollback is attempted.
- Added authenticated `/api/meta/safe-actions` GET/POST/PUT/PATCH surfaces for logs, briefs, resolutions, PREPARE, local actions, EXECUTE, and CANCEL. Request fields and IDs are strict, credentials are never returned, and Meta tokens are sent only in the `Authorization` header.
- Closed the legacy campaign toggle bypass with a non-mutating 409 response. The legacy alert resolve route is retained only as an audited compatibility path through the Safe Action store. All campaign/ad set/ad buttons now open the review drawer; no dashboard code calls the old toggle endpoint or optimistically updates status.
- Recommendation resolution validates the current persisted `campaignId:kind` action and stores status/note/actor/time without rewriting Phase 6 snapshots. Alert resolution verifies an existing alert and uses one transaction-like batch for action log, resolution linkage, and open→resolved update; repeated resolutions log `NO_CHANGE`.
- Replacement creative briefs are local persisted `DRAFT`s generated deterministically from current persisted recommendation evidence, Phase 4 bottleneck, and Phase 5 explicit labels/relative signals. Missing labels/evidence are TODOs; angle/hook/format are never inferred from text or imagery; every brief states `NO AD CREATED/PUBLISHED`.
- Added the Safe Action review drawer, strong resume warning/readiness context, Recommendation Center pause/resolve/brief controls, and combined Action Log/Creative Brief surface. Phase 6 remains recommendation-only and Phase 9 automation is not enabled.
- Focused Phase 8 tests: 7/7 PASS. Combined requested Phase 2–8 suites: 95/95 PASS. TypeScript: PASS. Targeted ESLint: PASS. `git diff --check`: PASS. Production build: PASS (111 routes/pages, including `/api/meta/safe-actions`). Unauthenticated Ad Manager, Safe Action, legacy toggle, and legacy alert-resolution probes all redirect to login.
- Independent parent review bound linked recommendations to the exact campaign hierarchy even for ad set/ad requests, changed HTTP 5xx mutation responses from definite failure to conservative `UNKNOWN_EXTERNAL_STATE`, made successful recommendation-resolution and creative-brief writes atomic, rejected same-key local-action replays with changed content, made mutation-attempt reporting explicit, marked only the matching current recommendation evaluation as resolved, and propagated confirmed re-read statuses back to campaign/ad set/ad UI state.
- Meta assumptions/limits: Graph API v21 object reads expose `id`, `name`, `status`, `account_id`, and parent IDs at the requested object level; status writes accept only `ACTIVE`/`PAUSED`. No live Meta object existed or was used for Phase 8 mutation verification; every status-write test used mocked transport.
- No live external write, budget change, activation, auto-execution, retry, rollback, push, or deployment was performed. Phase 9 must not reuse human confirmation as permission for unattended execution.

## Phase 9 Verification — 2026-09-10

- Added strict versioned `SELLORA_OPTIMIZER_POLICY_V1` configuration with `RECOMMENDATION_ONLY` as the default mode, the global kill switch engaged by default, all automatic/local features disabled, incomplete caps, conservative scaling proposals, a 24-hour evidence ceiling, two distinct evidence days, ten exact Shopify orders, and immutable false scheduler/budget/Meta-mutation capabilities.
- Policy changes and kill-switch changes are admin-only, exact-key allowlisted, request-key idempotent, stored as immutable versions, and append-only audited. Enabling the pause-candidate policy requires exact `ENABLE_APPROVED_AUTO_PAUSE`, SHADOW mode, and both spend caps/currency; disengaging the kill switch is a separate exact-confirmation action.
- Added a deterministic evaluator over current read-only Meta campaign identity/status plus persisted Phase 2 exact economics, Phase 3 tracking, Phase 4 diagnosis, Phase 5 explicit manual labels, Phase 6 recommendations, and distinct-day recommendation history. Every result carries evidence, blockers, policy version/digest, and an immutable input snapshot digest.
- Confirmed-loser pause eligibility fails closed unless all gates pass: SHADOW mode, explicit policy opt-in, kill switch off, active authoritative campaign, fresh current recommendation/source data, fully healthy/scaling-eligible tracking, READY exact Shopify economics, confirmed mapping/product/currency, negative contribution profit, at least ten exactly attributed orders across at least two distinct evidence days, non-conflicting funnel state, no recommendation blockers, and configured/unexceeded account/product caps.
- Eligible pause outcomes create only a local `SHADOW_QUEUED` record with `execution_allowed = 0` and `requires_fresh_phase8_review = 1`. Phase 9 has no executor and cannot reuse Phase 8 request IDs, digests, confirmations, approvals, or action lifecycle state.
- Local auto-alerts and replacement-brief drafts are disabled by default, require SHADOW mode, kill switch off, and fresh evidence, and are idempotently persisted. Briefs use only explicit Phase 5 labels/signals, preserve TODOs for missing labels, and state `NO AD CREATED/PUBLISHED`.
- Conservative/Normal/Aggressive profiles propose 5%/10%/15% within fixed 5–10%/10–15%/15–20% ranges. Every result is `SCALE_PROPOSAL_REQUIRES_APPROVAL`, requires a fresh human review, states `PROPOSAL ONLY · NO BUDGET MUTATION`, and has no execution endpoint.
- Added lazy additive Phase 9 tables for policy versions/config requests, immutable evaluation runs, decisions, local artifacts, shadow queue records, and append-only audit history without changing shared `panel/lib/db.ts` or `panel/package.json`.
- Added authenticated `/api/meta/auto-optimizer` GET/POST surfaces for overview/history/queue, read-only evaluation, policy updates, and kill-switch updates. Responses expose no token/credential surface; no background scheduler is registered or enabled.
- Critical legacy bypass hardening: authenticated `/api/meta/rules/run` no longer reads campaigns or creates `ad_alerts` from fixed Meta ROAS/frequency/budget thresholds. It now returns a non-mutating 409 migration response pointing to the gated optimizer. The dashboard removed the misleading Run Rule Check control and labels existing records as legacy reviewable alerts.
- Ad Manager now shows policy mode/version, global kill-switch status, explicit caps/currency, scale profile, local-feature toggles, review-confirmed config controls, latest blockers/decisions, approval-only scale proposals, shadow queue, local artifacts, and audit activity. Disabled state explicitly does not claim autonomous protection.
- Independent parent review fixed fail-open edge cases: future-dated evidence now blocks; scale proposals require current/fresh/unblocked exact Shopify and tracking evidence; account spend requires complete Meta insight rows; product caps aggregate every campaign mapped to that product and block if any account mapping/spend is uncertain; immutable input snapshots are built once and digest-verified before persistence; repeated equivalent evaluations no longer duplicate local artifacts/queue rows; policy updates use optimistic version/digest concurrency; persisted policies are reparsed and digest-verified; non-admin policy changes return 403; and the UI labels cap periods and recommendation-only evaluation accurately.
- Focused Phase 9 tests: 9/9 PASS, including legacy Meta-only alert bypass regression coverage. Combined requested Phase 2–9 suites: 104/104 PASS. TypeScript `tsc --noEmit`: PASS. Targeted Phase 8/9/Ad Manager ESLint: PASS. `git diff --check`: PASS. Production build: PASS (112 generated routes/pages including `/api/meta/auto-optimizer`).
- Route smoke: localhost:3000 now serves the canonical isolated worktree; unauthenticated Ad Manager and optimizer requests redirect to `/login` (307). Isolated authenticated smoke returned admin overview 200 with fail-closed defaults, rejected a wrong kill-switch confirmation (400), and confirmed the legacy rule route cannot create an alert; post-review type/tests/build verify the stricter concurrency and 403 boundary without any external write.
- No Meta/Shopify mutation transport was called in implementation or tests. No live pause, resume, scale, budget/spend change, campaign/ad creation, publishing, activation, push, merge, or deployment was performed.
- Limits: Phase 9 is evaluation-on-demand only. Queue records are deliberately non-executable; a future executor would require a separately reviewed design with fresh authoritative object/economics/tracking revalidation and Phase 8-conservative terminal uncertainty handling. Exact economics freshness currently inherits the Phase 3 Shopify/tracking source timestamp, so absent or stale source evidence blocks eligibility.

