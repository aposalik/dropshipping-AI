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
