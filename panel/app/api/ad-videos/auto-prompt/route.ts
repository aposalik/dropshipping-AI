import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';

const LANGUAGE_MAP: Record<string, string> = {
  TR: 'Turkish', US: 'English', GB: 'English', CA: 'English', AU: 'English',
  DE: 'German', FR: 'French', ES: 'Spanish', BR: 'Portuguese (Brazilian)',
  NL: 'Dutch', IT: 'Italian', PL: 'Polish', AE: 'Arabic', SA: 'Arabic',
};

type ClaudeBlock = { type: string; text?: string };

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const {
    country, templateType, productTitle, productDescription,
    avatarDescription, videoDuration, referenceStructure, aspectRatio,
  } = await req.json();

  if (!country || !productTitle) {
    return NextResponse.json({ error: 'country and productTitle required' }, { status: 400 });
  }

  const settings = await getSettings();
  const claudeKey = settings['claude_api_key'];
  if (!claudeKey) return NextResponse.json({ error: 'Claude API key not set' }, { status: 400 });

  const language = LANGUAGE_MAP[country] || 'English';
  const durationSec = Math.max(10, Math.min(60, videoDuration || 30));
  const ar = (aspectRatio as string) === '16:9' ? '16:9 horizontal' : '9:16 vertical';
  const orientation = (aspectRatio as string) === '16:9'
    ? 'landscape orientation, horizontal framing'
    : 'portrait orientation, vertical framing';

  // Scene count hint based on total duration
  const sceneCountHint =
    durationSec <= 15 ? '3' :
    durationSec <= 25 ? '4' :
    durationSec <= 40 ? '5' : '5–6';

  const userPrompt = `You are an expert UGC ad director. Create a MULTI-SCENE UGC ad for this product.

PRODUCT: ${productTitle}
${productDescription ? `DESCRIPTION: ${productDescription}` : ''}
TEMPLATE: ${templateType || 'Product in Hand'}
AVATAR: ${avatarDescription || 'A relatable everyday person'}
TARGET COUNTRY: ${country}
LANGUAGE FOR SPOKEN LINES: ${language}
TOTAL VIDEO LENGTH: ~${durationSec} seconds
${referenceStructure ? `\nREFERENCE AD STRUCTURE (from a viral video — follow this pattern closely):\n${referenceStructure}` : ''}

RULES:
- Decide exactly ${sceneCountHint} scenes. All scene durations must sum to approximately ${durationSec}s.
- Each scene is a SEPARATE video clip (3–8 seconds each).
- Scene types follow UGC structure: hook → problem → solution/product → proof/reaction → cta
- PRODUCT ACCURACY (critical): Describe the product being used ONLY the way the DESCRIPTION states. Never invent an application area or body part. If the product is for the body, do NOT say hair or face; match the exact area. If the correct area/usage is not clear from the DESCRIPTION, keep it generic ("use the product", "apply as directed") rather than guessing a specific body part or surface — inventing the wrong area is worse than staying generic.
- spokenLine: exactly what the person SAYS in that clip, in NATIVE ${language}. Natural, conversational. Just the words — no stage directions. Keep it short enough to say comfortably in the clip's duration.
- visualPrompt: English description for Seedance AI video generation. MUST include:
  • Person appearance (use this verbatim: "${avatarDescription || 'a relatable everyday person'}")
  • The exact action the person does in this scene. Include: "the person says: [spokenLine]" so Seedance generates synced audio.
  • Product involvement where natural
  • Setting, lighting, camera style: "handheld camera, natural light, authentic UGC style, ${ar}, ${orientation}"
  • The reference image shows the person WITH the product — preserve both appearances exactly
- hookOverlayText: bold caption shown over first scene. MAX 6 WORDS. In ${language}. POV / question / bold statement style.
- ctaOverlayText: overlay on last scene. In ${language}. Max 5 words. Call to action (e.g. "Shop now 👆", "Link in bio!").

Return ONLY valid JSON — no markdown, no extra text:
{
  "scenes": [
    {
      "label": "Hook",
      "type": "hook",
      "duration": 4,
      "spokenLine": "...",
      "visualPrompt": "..."
    }
  ],
  "hookOverlayText": "...",
  "ctaOverlayText": "...",
  "totalDuration": ${durationSec}
}`;

  try {
    const claudeRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': claudeKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-5',
        max_tokens: 3000,
        temperature: 1,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    });

    const claudeData = await claudeRes.json() as {
      content: ClaudeBlock[];
      usage?: { input_tokens: number; output_tokens: number };
    };

    await logUsage('claude', 'auto-prompt-multiscene', {
      tokensIn: claudeData.usage?.input_tokens ?? 0,
      tokensOut: claudeData.usage?.output_tokens ?? 0,
    });

    const raw = claudeData.content?.find((b) => b.type === 'text')?.text ?? '';
    const clean = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const result = JSON.parse(clean);

    if (!Array.isArray(result.scenes) || result.scenes.length === 0) {
      throw new Error('Claude returned no scenes');
    }

    return NextResponse.json(result);
  } catch (e: unknown) {
    return NextResponse.json(
      { error: `Scene plan failed: ${e instanceof Error ? e.message : String(e)}` },
      { status: 500 },
    );
  }
}
