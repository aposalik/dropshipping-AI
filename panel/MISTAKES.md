# MISTAKES.md — Lessons from Bugs in the UGC Video Panel

A record of non-obvious bugs, wrong assumptions, and fixes. Read before touching the video pipeline.

---

## 1. Product never appeared in generated videos

**Date:** 2026-08-29  
**Root cause:** `AutoMode.tsx` passed `activeAvatar.imageUrl` as `compositeImageUrl` for every scene clip. The Shopify product image was only used as text (title + description) in the Claude prompt — never sent to fal.ai.  
**What was expected:** The composite-image route (which merges avatar + product via GPT Image 2) was being used. It is — but only in VideoReference (manual mode). AutoMode never called it.  
**Fix:** Added a composite-image API call in `runPipeline` between plan generation and clip submission. The returned composite frame (avatar WITH product) is now used as `compositeImageUrl` for all clips.  
**Lesson:** When adding a feature to one tab/mode, check whether parallel modes (AutoMode vs VideoReference) need the same change. Don't assume shared infrastructure means shared behavior.

---

## 2. fal.ai video costs logged as $0

**Date:** 2026-08-29  
**Root cause:** The generate-sora GET handler called `logUsage('openai', 'video-generated', {})` with an empty opts object. The `imageCost(0)` function returns `0`. There was no fal.ai provider in `usage.ts` at all.  
**Fix:** Added `logFalUsage(videoModel, durationSec, resolution)` to `usage.ts` with a pricing table keyed by model+resolution. GET handler now passes `videoModel`, `resolution`, `durationSec` query params and extracts actual duration from the fal.ai response (`video.duration`) when available.  
**Lesson:** When wiring up a new provider, immediately add it to `usage.ts` with real pricing — leaving it as a TODO means you lose cost visibility until you have an unexpected bill.

---

## 3. Aspect ratio hardcoded or text-only

**Date:** 2026-08-29  
**Root cause (a):** `auto-prompt/route.ts` included `"9:16 vertical"` as a string inside the `visualPrompt` instruction but never sent `aspect_ratio` as an API parameter.  
**Root cause (b):** `generate-sora/route.ts` had `aspect_ratio: '9:16'` hardcoded in Kling's `buildBody`. Seedance and Grok received no aspect ratio param at all.  
**Root cause (c):** No UI selector existed — users couldn't choose 16:9 for YouTube/website ads.  
**Fix:** Added `aspectRatio: '9:16' | '16:9'` state in AutoMode, a toggle UI, and propagated the value through: auto-prompt (camera style instruction), composite-image (image size: `1024x1536` vs `1536x1024`), generate-sora (Kling gets `aspect_ratio` param; others get the correct composite frame dimensions which drive output aspect ratio implicitly).  
**Lesson:** Aspect ratio affects multiple layers: the reference image dimensions, the model API params, and the prompt text. Changing one without the others gives inconsistent results.

---

## 4. Hardcoded "Seedance 2.0" label despite different model selected

**Date:** 2026-08-29  
**Root cause:** Three places in AutoMode.tsx had the string literal `"Seedance 2.0"` instead of reading from the `videoModel` state. The model was passed correctly to the API, but the UI label was wrong.  
**Fix:** Replaced all 3 instances with `VIDEO_MODELS.find(m => m.id === videoModel)?.label ?? videoModel`.  
**Lesson:** If a label needs to change with state, derive it from state — never hardcode display strings for dynamic values.

---

## 5. User paid for clips but couldn't see or download them

**Date:** 2026-08-29  
**Root cause:** Individual clip `<video>` elements were only rendered inside the pipeline progress section, which was hidden once the merge step ran (whether it succeeded or failed). If merge failed, clips disappeared from the UI.  
**Fix:** Added a separate "Individual Clips" section that renders any `sceneProgress[i]` where `status === 'completed' && videoUrl` — gated only on clip completion, not merge status.  
**Lesson:** When a user has paid for an operation, always make its output independently accessible regardless of what downstream steps do.

---

## 6. ffmpeg `drawtext` filter not available in standard bottle

**Date:** 2026-08-29  
**Root cause:** Standard Homebrew `ffmpeg` 9.0.1 is compiled without `--enable-libfreetype`. Text overlays (hook caption, CTA) use the `drawtext` filter which requires libfreetype. ffmpeg exits with code 8 and "No such filter: 'drawtext'".  
**Fix:**
1. Install: `brew install ffmpeg-full`
2. Code now auto-detects `/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg` and uses it
3. If drawtext still fails, overlay step is wrapped in try/catch — video is returned without overlays + a warning field rather than failing the whole merge
**Lesson:** Never assume a system binary has all compile flags. For audio/video features especially, check the binary's feature list first. Always add graceful fallback around optional enhancements.

---

## 7. Testing consumed real fal.ai credits (avoid this pattern)

**Date:** 2026-08-29  
**Anti-pattern:** When debugging video pipeline issues (wrong model label, missing clips), generating new test videos to verify the fix. Each test = ~$1.20+ spent on fal.ai.  
**Rule:** Never generate paid test videos to verify a UI/label fix. Verify UI changes by:
1. Checking the `videoModel` param in browser DevTools Network tab (what's actually sent to the API)
2. Reading the API route code
3. Only generate a video if you need to verify the VIDEO OUTPUT itself (motion, product appearance, aspect ratio)
**Lesson saved from Shahani:** "Do not use Fal.ai credits while debugging, testing, or fixing this issue. Use Grok 480p for actual tests (cheapest). Do not repeatedly generate paid test videos unnecessarily."

---

## Pattern: Multi-mode feature drift

When a feature is added to one mode (VideoReference or AutoMode), it does NOT automatically appear in the other. Always check both files after any pipeline change:
- `app/(dashboard)/create-ad-videos/AutoMode.tsx`
- `app/(dashboard)/create-ad-videos/VideoReference.tsx`

Current known drift: VideoReference lacks the new aspect ratio selector (deferred).
