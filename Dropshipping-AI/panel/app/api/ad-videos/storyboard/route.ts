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
- Hook to use: ${angle.hookVariations[0]}
- Opening Visual: ${angle.openingVisual}

ACTOR / SCENE SETUP:
${actorPrefs}

AD TYPE: UGC / Product in Hand — generate EXACTLY 4 scenes in this order:

SCENE 1 — "Avatar Shot A" (10 seconds)
- Avatar holds or actively uses the product
- HOOK in first 3–4 seconds — must stop the scroll immediately
- Avatar speaks to camera — include the spoken script in description
- 9:16 portrait image

SCENE 2 — "Avatar Shot B" (7 seconds)
- Different camera angle OR different product usage moment from Scene 1
- Avatar actively demonstrates the product
- Avatar speaks while using the product — include script in description
- 9:16 portrait image

SCENE 3 — "Product Shot" (6 seconds)
- Product ONLY on desk, table, or fitting surface — NO avatar
- No dialogue or speech
- 9:16 portrait image

SCENE 4 — "Problem Shot" (5 seconds)
- Depicts the PAIN POINT without the product and without the avatar interacting with the product
- Pure visual storytelling of the problem the product solves
- No dialogue or speech
- 9:16 portrait image

RULES:
- Every imagePrompt must start with "9:16 portrait —" and be ultra-specific (actor details, exact action, product placement, location, lighting, camera angle, photography style)
- videoPrompts are Grok cinematography instructions: camera movement + subject action + mood (1-2 sentences max)
- Maintain the SAME actor description in Scenes 1 & 2 for visual consistency
- The hook must be fresh and specific to this angle — never generic

Return ONLY a JSON object (no markdown):
{
  "hook": "the hook text — from the angle, adapted to be scroll-stopping",
  "cta": "final call to action",
  "totalDuration": 28,
  "scenes": [
    {
      "label": "Avatar Shot A",
      "duration": 10,
      "speech": true,
      "description": "what happens in this scene + the spoken script the avatar delivers",
      "imagePrompt": "9:16 portrait — ultra-specific DALL-E prompt including actor, action, product, location, lighting, angle",
      "videoPrompt": "Grok: camera movement + action + mood, 1-2 sentences"
    },
    {
      "label": "Avatar Shot B",
      "duration": 7,
      "speech": true,
      "description": "what happens + spoken script",
      "imagePrompt": "9:16 portrait — ...",
      "videoPrompt": "..."
    },
    {
      "label": "Product Shot",
      "duration": 6,
      "speech": false,
      "description": "what the product shot shows",
      "imagePrompt": "9:16 portrait — ...",
      "videoPrompt": "..."
    },
    {
      "label": "Problem Shot",
      "duration": 5,
      "speech": false,
      "description": "visual depiction of the pain point",
      "imagePrompt": "9:16 portrait — ...",
      "videoPrompt": "..."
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
