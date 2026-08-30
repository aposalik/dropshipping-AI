# Mistakes Made — Dropshipping AI / Shopify Store Builder

## Round 1: Building the Pawsy Theme

### Mistake 1 — Didn't properly scrape before building
Built the entire theme CSS from assumptions. Used dark background (#0c0b09) and gold buttons.
TheSleepDeep is actually a LIGHT cream theme (#fdfbf7) with RED buttons (#dd1d1d).
**Fix:** Always scrape and extract real CSS variables BEFORE writing a single line.

### Mistake 2 — Wrong font
Used `Inter` font. TheSleepDeep uses `Poppins`.
**Fix:** Check `@font-face` in the page source before picking a font.

### Mistake 3 — Tried ZIP upload (Shopify API doesn't accept ZIPs)
Wasted time packaging a ZIP and hitting 422 errors.
Shopify Admin API requires uploading each file individually via PUT to `/themes/{id}/assets.json`.
**Fix:** Always upload file-by-file via Asset API.

### Mistake 4 — Built everything at once
Tried to build all 27 theme files in one shot. Result: bugs, wrong design, hard to debug.
**Fix:** Build section by section. Test each section before moving to the next.

### Mistake 5 — Used custom theme instead of Dawn as base
Dawn (Shopify's free theme) handles 80% of the hard stuff:
cart, checkout, mobile, accessibility, speed.
Building from scratch means rebuilding all of that badly.
**Fix:** Start from Dawn. Add custom sections on top.

### Mistake 6 — Tried to be too clever with API
Uploaded via API when the YouTuber's simpler method works better:
- Screenshot each section
- Claude generates one .liquid file
- Paste into Shopify code editor (Sections → + → name.liquid)
- Add via Shopify visual editor
**Fix:** Use the code editor for individual sections, API only for bulk deploys.

---

## Round 2: Wrong project direction

### Mistake 7 — Didn't understand the actual goal early enough
User wanted a SYSTEM to create stores automatically, not just one store.
Spent sessions building one store instead of building the engine.
**Fix:** Ask about the full project scope first. Build the system, then use it.

### Mistake 8 — Confused "new store" with "new theme"
Thought user wanted a new Shopify account per product.
User meant: same account, new theme per product, switch themes when you switch products.
**Fix:** Clarify Shopify architecture early — one account can have many themes, only one live at a time.

---

## Lessons Learned

1. Scrape first, build second. Never assume the design.
2. Dawn + custom sections > custom theme from scratch.
3. Build section by section. Never all at once.
4. Understand the full system goal before writing code.
5. Clarify Shopify-specific concepts (theme vs store vs account) before starting.
