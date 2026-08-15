---
name: create-ad-videos-mistakes
description: Known mistakes, wrong patterns, and things to never do in the Create Ad Videos workflow
metadata:
  type: feedback
---

# Create Ad Videos — Mistakes Log

## Process Mistakes
- **Never try to automate Grok** — Grok video generation is manual. Claude provides prompts, user runs Grok.
- **Never generate 1 image prompt for the whole video** — each scene needs its own separate image prompt
- **Never skip the storyboard** — without a storyboard, user can't know which clip goes where in CapCut
- **Never make the script/hook vague** — "great product, check it out" style hooks don't stop scrolls

## Image Generation Mistakes
- **Don't leave actor description generic** ("a woman") — be specific: age range, hair, style, expression
- **Don't change actor description between scenes** — consistency across frames is critical for believable video
- **Don't forget location/background in every prompt** — floating product on white background = non-ad
- **Don't forget lighting** — "warm soft light" vs "bright studio" = completely different feel

## Video Prompt Mistakes (for Grok)
- **Don't write passive descriptions** ("the product is on a table") — write actions ("product slides into frame from left, close-up")
- **Don't make prompts too long** — Grok performs best with 1-2 clean sentences, not a paragraph
- **Don't skip duration guidance** — always specify how long each clip should feel (3s, 5s, etc.)

## Ad Type Mistakes
- **Don't recommend pure talking-head UGC for boring products** — only works when the actor adds energy
- **Don't recommend cinematic for cheap/low-quality products** — sets wrong expectations, kills conversion
- **Don't suggest reaction videos without specifying what reaction** — "surprised + happy" is specific, "reaction" is not

## Storyboard Mistakes
- **Don't exceed 6 scenes for a 30s video** — pacing gets killed
- **Don't put CTA before scene 4** — viewers need context first
- **Don't make every scene a close-up** — vary: wide → medium → close-up → close-up → wide → CTA

## Update This File
After every session where something went wrong or a pattern caused a bad output — add it here.
