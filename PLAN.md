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

**Status:** Planned on 2026-09-09. Waiting for Salik approval before implementation.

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
| 0 | Stabilize current code | Sync branch, fix build/TypeScript, confirm current Ad Manager and Meta credentials work |
| 1 | Meta Insights Foundation | Pull campaign/adset/ad/creative insights, add deeper metrics, store snapshots |
| 2 | Shopify + Economics Engine | Connect campaigns to products, calculate margin, break-even CPA/ROAS, reconcile Shopify vs Meta |
| 3 | Pixel + CAPI Tracking Health | Check Pixel/CAPI, purchase events, value/currency, deduplication, discrepancies |
| 4 | Funnel Diagnosis | Diagnose creative, traffic/site-speed, page/offer, checkout, or tracking problems |
| 5 | Creative Testing Matrix | Track angle, hook, concept, format, creator type, CTA, offer, and performance |
| 6 | Confidence + Recommendations | Add NOT_ENOUGH_DATA/WATCH/LIKELY_LOSER/CONFIRMED_LOSER/POTENTIAL_WINNER/CONFIRMED_WINNER states and daily action list |
| 7 | Advantage+ Campaign Builder | Create modern Meta campaign drafts: Sales objective, Purchase optimization, Advantage+ Audience/Placements, PAUSED by default |
| 8 | Safe Action Buttons | Pause/resume/resolve/generate creative brief, with full action logging |
| 9 | Controlled Auto-Optimizer | Recommendation-only first, then approved auto-pause; budget scaling remains approval-based initially |

## Recommended First Build Scope

1. Phase 0 — stabilize current branch/build.
2. Phase 1 — Meta insights foundation.
3. Start Phase 2 — economics fields and break-even CPA.
4. Start Phase 3 — tracking health card.
5. Basic Phase 6 — recommendation states only.

**Do not enable automatic budget increases in the first implementation pass.**

---

# PrepLarge Video Generator Phase 2 — OpenMontage + HeyGen Pipeline

**Status:** APPROVED 2026-09-12. Implementation starting.

## Goal

Add a new video-generation mode to `/preplarge/video-generator` that produces high-quality videos at minimal cost by prioritizing free stock footage over expensive AI generation, using Remotion for professional composition, and HeyGen Avatar III for talking-head presenter videos.

**Cost targets:** No Avatar ~$0.03/video, Avatar ~$0.32/video (down from $2-6 in Phase 1).

## Key Decisions

- **Brain:** Claude Haiku 4.5 (keep current, $0.006/call)
- **TTS default:** Google Cloud TTS Neural2 ($0.012/video)
- **TTS premium:** ElevenLabs (user-selectable, $0.22/video)
- **Avatar:** HeyGen Avatar III Photo Avatar ($0.0165/sec, Pay-As-You-Go)
- **Avatar TTS strategy:** Generate full narration with OUR TTS provider, feed audio TO HeyGen for lip-sync (consistent voice across avatar + B-roll)
- **Stock:** Pexels (video + image) + Pixabay (video + image + music) — free
- **Composition:** Remotion (cherry-picked from OpenMontage `remotion-composer/`)
- **Asset priority:** stock video → still + Ken Burns → motion graphic → AI image → AI video (last resort)

## Implementation Phases

### Phase 2.0 — Foundation & Settings ✅
**Goal:** Add new API key fields and provider abstraction layer.

- [x] Add settings fields: `heygen_api_key`, `pixabay_api_key`, `google_cloud_tts_api_key`, `muapi_api_key`
- [x] Add settings UI section for new keys (alongside existing AI API Keys)
- [x] Create `lib/providers/tts-provider.ts` — Google Cloud TTS Neural2 + ElevenLabs
- [x] Create `lib/providers/stock-provider.ts` — Pexels (video+image) + Pixabay
- [x] Create `lib/providers/avatar-provider.ts` — HeyGen Avatar III
- [x] Update `lib/usage.ts` with cost tracking (HeyGen, Google TTS)
- [x] Update i18n files (tr.json, en.json) with new UI strings

### Phase 2.1 — Stock Video Search ✅
**Goal:** Extend stock search from photos-only to videos + images across two providers.

- [x] Extend `/api/preplarge/search-pexels/route.ts` — now uses stock-provider abstraction, supports video+image
- [x] Create `/api/preplarge/search-stock/route.ts` — unified endpoint: queries Pexels+Pixabay, deduplicates, scores by relevance/resolution/duration
- [x] POST batch search: multi-query batch (up to 10 queries in parallel)
- [x] Add `stock_cache` SQLite table with TTL-based expiry (24h)
- [x] Cache cleanup endpoint: `/api/preplarge/cleanup-cache`

### Phase 2.2 — TTS Integration ✅
**Goal:** Generate full narration audio with word-level timings for caption sync.

- [x] Google Cloud TTS Neural2 provider (6 languages: tr, en, de, fr, es, ar)
- [x] ElevenLabs provider with character-level alignment → word timings
- [x] Create `/api/preplarge/generate-tts/route.ts` — POST: full script → audio + word timings + per-scene segments; GET: cost estimate
- [x] TTS provider selector in Smart Video UI
- [x] Audio splitting: splits word timings into per-scene segments by word count mapping

### Phase 2.3 — HeyGen Avatar Integration ✅
**Goal:** Generate avatar talking-head clips from photo + audio.

- [x] Create `/api/preplarge/generate-avatar/route.ts` — POST: submit gen with audioUrl or script+voiceId; GET: poll status
- [x] Support parameters: motion_prompt, expressiveness, remove_background, resolution, aspect_ratio
- [x] Cost tracking via `logHeygenUsage()` on completion

### Phase 2.4 — New Scene Planner ✅
**Goal:** Upgrade Claude prompt to plan stock-first scenes with types.

- [x] Create `/api/preplarge/analyze-prompt-v2/route.ts` with new system prompt
- [x] Scene types: stock | graphic | image | avatar | video
- [x] `stockQueries[]` per scene (3-4 English queries)
- [x] Stock-first enforcement: ≥60% scenes must be stock/graphic
- [x] Avatar-aware planning: ~40% avatar / ~60% B-roll when enabled
- [x] Language selection: 6 languages supported

### Phase 2.5 — Remotion Composition Engine ✅
**Goal:** React-based video composition with scene components.

- [x] `lib/remotion/types.ts` — SceneData, VideoProjectData, TransitionType
- [x] `lib/remotion/components/StockScene.tsx` — Ken Burns pan/zoom on video or image
- [x] `lib/remotion/components/AvatarScene.tsx` — talking-head presenter clip
- [x] `lib/remotion/components/GraphicScene.tsx` — animated text, stats, bullets with spring animations
- [x] `lib/remotion/components/Captions.tsx` — word-level subtitle overlay with active-word highlighting
- [x] `lib/remotion/components/Transitions.tsx` — crossDissolve, fade, slideLeft, slideRight, cut
- [x] `lib/remotion/VideoProject.tsx` — main composition assembling all scenes
- [x] `npm install remotion @remotion/cli @remotion/renderer @remotion/bundler` — installed 2026-09-12
- [x] Remotion `renderMedia()` endpoint — `/api/preplarge/render-video/route.ts` + integrated into pipeline orchestrator — 2026-09-12
- [x] Music auto-ducking — Remotion `buildDuckCurve()` lowers music to 8% during speech, raises to 30% in gaps — 2026-09-12

### Phase 2.6 — Asset Resolver & Pipeline Orchestrator ✅
**Goal:** Wire everything together into an automated pipeline.

- [x] `lib/pipeline/asset-resolver.ts` — stock-first asset resolution with fallback chain
- [x] `lib/pipeline/retry.ts` — withRetry() + withTimeout() utilities
- [x] `/api/preplarge/generate-smart-video/route.ts` — full orchestrator:
  - POST `action: "estimate"` → Claude scene plan + cost estimate
  - POST `action: "generate"` → background pipeline (resolve → TTS → avatar → compose)
  - GET `?job_id=` → poll job status
- [x] Cost estimation: `estimatePipelineCost()` with per-type breakdown
- [x] Job persistence migrated from in-memory Map to SQLite `smart_video_jobs` table — 2026-09-12
- [x] Remotion render step integrated into pipeline (bundle → renderMedia → Cloudinary upload) — 2026-09-12

### Phase 2.7 — UI Updates ✅
**Goal:** New frontend flow for the smart pipeline.

- [x] New `/preplarge/smart-video` page — 4-step wizard (input → estimate → generating → preview)
- [x] Input form: prompt textarea, format selector, duration slider, language selector, TTS provider, avatar toggle
- [x] Quick templates (warehouse, product, shipping, custom)
- [x] Cost estimate card with per-component breakdown
- [x] Scene plan preview with type badges and per-scene cost indicators
- [x] Progress tracker with named steps and real-time status
- [x] Navigation: sidebar entry (⚡ Smart Video) + cross-links between Classic and Smart modes

### Phase 2.8 — Failure Handling & Caching ✅
**Goal:** Robust error recovery and cost savings through caching.

- [x] `stock_cache` table with TTL-based expiry and cleanup endpoint
- [x] `lib/pipeline/retry.ts` — exponential backoff retry with timeout
- [x] Stock fallback chain: Pexels → Pixabay → AI image → AI video
- [x] Pre-generation cost estimate in Smart Video UI
- [x] TTS fallback: Google fails → auto-switch to ElevenLabs (and vice versa) — 2026-09-12
- [x] Avatar fallback: HeyGen fails → scene falls back to stock type (Ken Burns) — 2026-09-12
- [x] License/attribution tracking — `stock_usage` table logs provider, author, license per scene; queryable via `?attributions=true` — 2026-09-12

## Build Order

Phase 2.0–2.8 FULLY IMPLEMENTED (2026-09-12). All pending items resolved.

**To activate Remotion rendering:**
```bash
cd Dropshipping-AI/panel
npm install remotion @remotion/cli @remotion/renderer @remotion/bundler
```

