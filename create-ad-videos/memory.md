---
name: create-ad-videos-memory
description: Persistent memory for the Create Ad Videos workflow — what happened, decisions made, client preferences learned
metadata:
  type: project
---

# Create Ad Videos — Memory

## What This Section Does
Helps Shahani generate UGC-style ad videos for dropshipping products.
Stack: Claude (analysis + script + prompt writing) + GPT (image generation) + Grok (video — manual) + CapCut (merge) + manual publish.

## Flow (Agreed)
1. Select product from Shopify panel
2. Claude fetches + analyzes product (images, description, features, reviews)
3. Claude suggests ad video types + gives own recommendation
4. User picks video type (UGC, Reaction, Product Ad, etc.)
5. Claude asks for image generation preferences (actor type, place, vibe)
6. Claude generates image prompts → GPT generates images → downloaded to Downloads folder
7. Claude outputs a clean storyboard: pic 1 → prompt + seconds, pic 2 → prompt + seconds, etc.
8. User takes storyboard to Grok manually, generates video clips
9. User merges clips in CapCut, publishes

## Clients / Products Processed
(Update this after each session with product name + what worked)

## What Works
- Detailed storyboards with exact second durations perform better
- Giving Claude the product URL allows it to pull real images for context
- Actor + location specificity in image prompts = better consistency across frames

## What To Remember
- Grok video is MANUAL — Claude never tries to automate it
- Video clips must be ordered and prompted so they can be merged linearly in CapCut
- Always end with a clear CTA scene
