---
name: create-ad-videos-skills
description: Skills, tools, and capabilities available for the Create Ad Videos workflow
metadata:
  type: reference
---

# Create Ad Videos — Skills & Tools

## AI Stack
| Role | Tool | How |
|------|------|-----|
| Brain / Analysis | Claude | Product research, ad type selection, script, image prompts, storyboard |
| Image Generation | GPT (gpt-image-2) | Generate scene images from Claude's prompts |
| Video Generation | Grok | MANUAL — user copies prompts from storyboard, generates clips |
| Editing | CapCut | User merges clips manually |
| Publish | TikTok / Instagram / etc. | User publishes manually |

## agent-media CLI (Optional — for auto UGC talking-head videos)
Installed at: workspace/skills/agent-media/SKILL.md
- Produces complete UGC videos with AI actors, B-roll, subtitles, music
- Paid service (~800 credits per 10s video)
- Use ONLY if Shahani wants fully automated talking-head style (not the Grok flow)
- Key rule: ALWAYS include --actor, count words (2.5 words/sec), ALWAYS --sync

## Ad Video Types Supported
1. **UGC / Product in Hand** — Actor holding/using product, lifestyle setting
2. **Reaction Video** — Person speaking to camera, product usage in background
3. **Product Ad (Cinematic)** — No actor, pure product + environment shots
4. **Self-Generated / Faceless** — Text overlays, product B-roll, voiceover optional

## Image Prompt Formula (for GPT)
```
[Actor description] [action/pose] [product in scene] [location/background] [lighting] [camera angle] [style: cinematic/lifestyle/editorial]
```
Example: "Young woman holding a striped pyjama set, smiling softly, standing near a cozy bed with warm morning light, camera at eye level, lifestyle photography style"

## Storyboard Output Format
```
Scene 1 — [0-3s] HOOK
Image: [image filename]
Grok Prompt: [exact text to paste into Grok]
Duration: 3 seconds

Scene 2 — [3-8s] PRODUCT SHOW
Image: [image filename]
Grok Prompt: [exact text]
Duration: 5 seconds
...
Final Scene — CTA
```
