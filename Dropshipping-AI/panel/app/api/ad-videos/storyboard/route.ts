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

const AD_TYPE_LABELS: Record<string, string> = {
  ugc: 'UGC / Product in Hand — actor holds and uses the product in a lifestyle setting',
  reaction: 'Reaction Video — person speaks to camera while product usage plays in background',
  cinematic: 'Cinematic Product Ad — no actor, pure product shots + environment + music',
  faceless: 'Faceless / B-Roll — product close-ups, text overlays, optional voiceover',
};

const STORYBOARD_PROMPT = (analysis: any, adType: string, actorPrefs: string) => `You are a performance marketing creative director. Generate a complete ad video storyboard.

PRODUCT: ${analysis.productName}
TARGET AUDIENCE: ${analysis.targetAudience}
REAL SELLING POINT: ${analysis.realSellingPoint}
KEY FEATURES: ${analysis.keyFeatures?.join(', ')}

AD TYPE: ${AD_TYPE_LABELS[adType] || adType}

ACTOR / SCENE SETUP:
${actorPrefs}

RULES:
- 30 seconds total max, 4-6 scenes
- Scene 1 must be the hook — must stop the scroll in 2 seconds
- Vary shot types: wide → medium → close-up, not all the same
- CTA in final scene only
- Image prompts must be specific enough that GPT can generate a real ad-quality photo
- Video prompts must be cinematography instructions for Grok: action + camera movement + mood, 1-2 sentences only
- Maintain the SAME actor description across all scenes for consistency
- Never make image prompt vague ("a person holding the product" is WRONG — be specific)
- The hook text MUST be FRESH and DIFFERENT from anything obvious — be creative and specific to this product's real angle
- Do NOT reuse generic phrases like "you need this" or "game changer"

Return ONLY a JSON object with this exact structure (no markdown):
{
  "hook": "fresh, creative hook text — specific, bold, scroll-stopping",
  "cta": "final call to action text",
  "totalDuration": 28,
  "scenes": [
    {
      "label": "Hook",
      "duration": 3,
      "description": "what happens in this scene",
      "imagePrompt": "highly specific GPT image generation prompt — include actor details, exact action, product placement, location, lighting, camera angle, photography style",
      "videoPrompt": "Grok video prompt — camera movement + subject action + mood, 1-2 sentences, cinematography language"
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

  const { analysis, adType, actorPrefs } = await req.json();
  if (!analysis || !adType || !actorPrefs?.trim()) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }

  const settings = getSettings();
  const apiKey = settings['claude_api_key'];
  if (!apiKey) return NextResponse.json({ error: 'Claude API key not set in Settings' }, { status: 400 });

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
        messages: [{ role: 'user', content: STORYBOARD_PROMPT(analysis, adType, actorPrefs) }],
      }),
    });

    const data = await res.json() as { content: ClaudeBlock[]; usage?: { input_tokens: number; output_tokens: number }; stop_reason?: string; error?: { message: string; type?: string } };

    if (!res.ok || data.error) {
      throw new Error(data.error?.message ?? `Claude API error ${res.status}`);
    }

    logUsage('claude', 'ad-storyboard', { tokensIn: data.usage?.input_tokens ?? 0, tokensOut: data.usage?.output_tokens ?? 0 });

    if (data.stop_reason === 'max_tokens') {
      throw new Error('Response was too long and got cut off. Try reducing scene count or shortening actor description.');
    }
    const raw = extractText(data.content);
    const text = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const storyboard = JSON.parse(text);
    const sceneCount = storyboard.scenes?.length ?? 5;
    logUsage('openai', 'ad-images-estimated', { images: sceneCount });
    return NextResponse.json(storyboard);
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Storyboard generation failed' }, { status: 500 });
  }
}
