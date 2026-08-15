import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { logUsage } from '@/lib/usage';

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

const UGC_PROMPT = (productName: string, productSummary: string, angle: any, actorPrefs: string) =>
  `You are a performance marketing creative director generating a UGC "Product in Hand" ad storyboard.

PRODUCT: ${productName}
PRODUCT SUMMARY: ${productSummary}

SELECTED MARKETING ANGLE:
- Angle: ${angle.angleName}
- Emotional Driver: ${angle.emotionalDriver}
- Pain Point: ${angle.mainPainPoint}
- Target Persona: ${angle.targetPersona}
- Hook: ${angle.hookVariations[0]}
- Opening Visual: ${angle.openingVisual}

━━━ AVATAR BLOCK — copy this EXACTLY into every avatar scene imagePrompt ━━━
${actorPrefs}
━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━

AD TYPE: UGC / Product in Hand — EXACTLY 4 scenes, each EXACTLY 6 seconds (Grok hard cap = 6s).
Total duration = 24 seconds.

SCENE 1 — "Avatar Shot A" (6s) | Hook — avatar holds product, speaks
- Avatar holds the ${productName} IN HAND, clearly visible in frame
- First 2-3 seconds = hook — scroll-stopping, tied directly to this angle
- Avatar speaks to camera while holding the product
- imagePrompt: AVATAR BLOCK above + "${productName} held in [specific hand/position]" + camera angle A + location + lighting

SCENE 2 — "Avatar Shot B" (6s) | Before-state — avatar holds product, explains problem
- Avatar STILL HOLDS the ${productName} (same visual continuity as Shot A)
- Avatar explains the problem/pain point they had BEFORE this product
- Script uses the product as a contrast anchor ("before I found this...", "I used to...")
- DIFFERENT camera angle or crop from Shot A (e.g. tighter close-up, slight side angle)
- imagePrompt: SAME AVATAR BLOCK + "${productName} held in [same or slightly repositioned hand]" + different angle from Shot A

SCENE 3 — "Avatar Shot C" (6s) | Result — avatar uses product, shows effect
- Avatar actively uses OR wears/demonstrates the ${productName}
- Visible positive result or transformation that matches the angle's emotional driver
- Avatar delivers the punchline or result statement while demonstrating
- imagePrompt: SAME AVATAR BLOCK + "${productName} in active use / being demonstrated" + result visible + location + lighting

SCENE 4 — "Product-only Shot" (6s) | Clean product showcase
- ${productName} on a fitting surface (desk, shelf, table, bed — whatever fits product type)
- NO avatar, NO hands — pure product beauty shot
- Staging should reinforce the angle's aesthetic
- No speech, no dialogue
- imagePrompt: "9:16 portrait — ${productName} on [surface], [staging], [lighting], clean product photography, no people"

━━━ HARD RULES ━━━
1. AVATAR CONSISTENCY: Scenes 1, 2, 3 imagePrompts MUST start with the IDENTICAL avatar block. Same face, hair, outfit, location, lighting. No variation.
2. PRODUCT IN HAND: Scenes 1 and 2 = product physically held in hand. Scene 3 = product actively in use/demonstrated. Never "near" or "on table" for avatar scenes.
3. imagePrompts: ultra-specific — actor details, exact hand/product position, camera angle, lighting, background, photography style. Start every prompt with "9:16 portrait —".
4. SAFETY: End EVERY avatar imagePrompt with "fully clothed, SFW, commercial UGC photography, no nudity, no suggestive content". This is mandatory for every avatar scene.
5. videoPrompts: Grok cinematography only — camera movement + subject action + mood. 1-2 sentences. Must feel achievable in 6 seconds.
6. speechScript: write the exact words the avatar speaks — natural, conversational, first-person. This is the audio script for the clip.
7. description: brief 1-sentence visual summary only. No script here — script goes in speechScript.
8. Do NOT use generic product descriptions — always write "${productName}" by name.
9. Hook must be specific to this angle — never generic.

Return ONLY a JSON object (no markdown, no explanation):
{
  "hook": "scroll-stopping hook tied to this specific angle",
  "cta": "final call to action",
  "totalDuration": 24,
  "scenes": [
    {
      "label": "Avatar Shot A",
      "duration": 6,
      "speech": true,
      "description": "one sentence: what visually happens in this shot",
      "speechScript": "exact words the avatar says in this clip — natural, first-person, conversational",
      "imagePrompt": "9:16 portrait — [avatar block] holding [product name] in [hand position], [camera angle], [location], [lighting], [style], fully clothed, SFW, commercial UGC photography, no nudity, no suggestive content",
      "videoPrompt": "Grok: [camera movement] + [avatar action with product] + [mood]. 6 seconds."
    },
    {
      "label": "Avatar Shot B",
      "duration": 6,
      "speech": true,
      "description": "one sentence: avatar holds product, explains problem they had before",
      "speechScript": "exact words — avatar speaks about before-state while holding the product",
      "imagePrompt": "9:16 portrait — [SAME avatar block] holding [product name] [different angle/crop], [location], [lighting], fully clothed, SFW, commercial UGC photography, no nudity, no suggestive content",
      "videoPrompt": "Grok: [camera movement] + [avatar holds product and speaks] + [mood]. 6 seconds."
    },
    {
      "label": "Avatar Shot C",
      "duration": 6,
      "speech": true,
      "description": "one sentence: avatar demonstrates product result",
      "speechScript": "exact words — avatar delivers punchline or result while using/demonstrating product",
      "imagePrompt": "9:16 portrait — [SAME avatar block] using/demonstrating [product name], [visible result], [location], [lighting], fully clothed, SFW, commercial UGC photography, no nudity, no suggestive content",
      "videoPrompt": "Grok: [camera movement] + [avatar demonstrates product result] + [mood]. 6 seconds."
    },
    {
      "label": "Product-only Shot",
      "duration": 6,
      "speech": false,
      "description": "clean product beauty shot on surface — no avatar",
      "speechScript": null,
      "imagePrompt": "9:16 portrait — [product name] on [surface], [staging], [lighting], clean product photography, no people",
      "videoPrompt": "Grok: slow push-in on product, clean lighting, beauty shot mood. 6 seconds."
    }
  ]
}`;

const REACTION_PROMPT = (productName: string, productSummary: string, angle: any, actorPrefs: string) =>
  `You are a performance marketing creative director generating a Reaction ad storyboard.

PRODUCT: ${productName}
PRODUCT SUMMARY: ${productSummary}

SELECTED MARKETING ANGLE:
- Angle: ${angle.angleName}
- Emotional Driver: ${angle.emotionalDriver}
- Pain Point: ${angle.mainPainPoint}
- Target Persona: ${angle.targetPersona}
- Hook to use: ${angle.hookVariations[0]}
- Opening Visual: ${angle.openingVisual}

ACTOR / SCENE SETUP:
${actorPrefs}

AD TYPE: Reaction Video — generate EXACTLY 2 scenes in this order:

FORMAT: Split-screen layout
- TOP HALF: product / product in use
- BOTTOM HALF: avatar reacting and speaking to camera

SCENE 1 — "Reaction Shot A" (10 seconds)
- Split-screen: top = product, bottom = avatar speaking
- HOOK in first 3–4 seconds — must stop the scroll immediately
- Avatar speaks to camera — include spoken script in description
- 9:16 portrait image (full split-screen layout)

SCENE 2 — "Reaction Shot B" (8 seconds)
- Same split-screen format, different camera angle or product usage variant
- Avatar continues speaking — include script in description
- 9:16 portrait image

RULES:
- Every imagePrompt must start with "9:16 portrait, split-screen —" and describe BOTH halves: what's in the top half and what's in the bottom half
- videoPrompts are Grok cinematography instructions (1-2 sentences)
- Both clips include speech
- Total ~18 seconds

Return ONLY a JSON object (no markdown):
{
  "hook": "the hook text — scroll-stopping, specific to this angle",
  "cta": "final call to action",
  "totalDuration": 18,
  "scenes": [
    {
      "label": "Reaction Shot A",
      "duration": 10,
      "speech": true,
      "description": "what happens in both halves + the spoken script the avatar delivers",
      "imagePrompt": "9:16 portrait, split-screen — TOP HALF: [describe product/usage], BOTTOM HALF: [describe avatar reacting, location, lighting]",
      "videoPrompt": "Grok: camera + reaction action + mood, 1-2 sentences"
    },
    {
      "label": "Reaction Shot B",
      "duration": 8,
      "speech": true,
      "description": "what happens + script",
      "imagePrompt": "9:16 portrait, split-screen — TOP HALF: ..., BOTTOM HALF: ...",
      "videoPrompt": "..."
    }
  ]
}`;

const FLEXIBLE_PROMPT = (productName: string, productSummary: string, angle: any, adType: string, actorPrefs: string) =>
  `You are a performance marketing creative director generating a ${adType} ad storyboard.

PRODUCT: ${productName}
PRODUCT SUMMARY: ${productSummary}

SELECTED MARKETING ANGLE:
- Angle: ${angle.angleName}
- Emotional Driver: ${angle.emotionalDriver}
- Pain Point: ${angle.mainPainPoint}
- Target Persona: ${angle.targetPersona}
- Hook: ${angle.hookVariations[0]}

ACTOR / SCENE SETUP (if applicable):
${actorPrefs}

RULES:
- 30 seconds max, 4-6 scenes
- Scene 1 is the hook — stops the scroll in 2 seconds
- Vary shot types
- CTA in final scene only
- Every imagePrompt must specify 9:16 portrait orientation
- imagePrompts must be ultra-specific for DALL-E
- videoPrompts are Grok cinematography instructions (1-2 sentences)

Return ONLY a JSON object (no markdown):
{
  "hook": "scroll-stopping hook text",
  "cta": "call to action",
  "totalDuration": 28,
  "scenes": [
    {
      "label": "Scene name",
      "duration": 5,
      "speech": false,
      "description": "what happens",
      "imagePrompt": "9:16 portrait — ultra-specific DALL-E prompt",
      "videoPrompt": "Grok cinematography instructions"
    }
  ]
}`;

type ClaudeBlock = { type: string; text?: string };

function extractText(content: ClaudeBlock[] | undefined): string {
  if (!content?.length) throw new Error('Empty response from Claude');
  const block = content.find(b => b.type === 'text');
  if (!block?.text) throw new Error('No text block in Claude response');
  return block.text;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { analysis, selectedAngle, adType, actorPrefs } = await req.json();
  if (!analysis || !selectedAngle || !adType || !actorPrefs?.trim()) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }

  const settings = getSettings();
  const apiKey = settings['claude_api_key'];
  if (!apiKey) return NextResponse.json({ error: 'Claude API key not set in Settings' }, { status: 400 });

  let prompt: string;
  if (adType === 'ugc') {
    prompt = UGC_PROMPT(analysis.productName, analysis.productSummary, selectedAngle, actorPrefs);
  } else if (adType === 'reaction') {
    prompt = REACTION_PROMPT(analysis.productName, analysis.productSummary, selectedAngle, actorPrefs);
  } else {
    prompt = FLEXIBLE_PROMPT(analysis.productName, analysis.productSummary, selectedAngle, adType, actorPrefs);
  }

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-5',
        max_tokens: 4096,
        temperature: 1,
        messages: [{ role: 'user', content: prompt }],
      }),
    });

    const data = await res.json() as {
      content: ClaudeBlock[];
      usage?: { input_tokens: number; output_tokens: number };
      stop_reason?: string;
      error?: { message: string; type?: string };
    };

    if (!res.ok || data.error) {
      throw new Error(data.error?.message ?? `Claude API error ${res.status}`);
    }

    if (data.stop_reason === 'max_tokens') {
      throw new Error('Response was too long and got cut off. Try shortening actor description.');
    }

    logUsage('claude', 'ad-storyboard', {
      tokensIn: data.usage?.input_tokens ?? 0,
      tokensOut: data.usage?.output_tokens ?? 0,
    });

    const raw = extractText(data.content);
    const text = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const storyboard = JSON.parse(text);
    return NextResponse.json(storyboard);
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Storyboard generation failed' }, { status: 500 });
  }
}
