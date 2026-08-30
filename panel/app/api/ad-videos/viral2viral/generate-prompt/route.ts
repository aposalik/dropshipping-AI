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

type ClaudeBlock = { type: string; text?: string };

// POST /api/ad-videos/viral2viral/generate-prompt
// Accepts the Gemini scene breakdown + product + settings
// Returns MultiSceneResult { scenes, hookOverlayText, ctaOverlayText, totalDuration }
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const {
    sceneBreakdown,
    productTitle,
    productDescription,
    productPrice,
    productImageUrl,
    avatarDescription,
    country,
    targetDuration,
    aspectRatio,
  } = await req.json() as {
    sceneBreakdown: {
      hookStyle: string;
      totalDuration: number;
      pacing: string;
      emotionalArc: string;
      ctaStyle: string;
      visualStyle: string;
      creatorType: string;
      scenes: { number: number; type: string; duration: number; visualDescription: string; spokenContent: string }[];
      keyInsights: string[];
    };
    productTitle: string;
    productDescription: string;
    productPrice?: string;
    productImageUrl?: string;
    avatarDescription: string;
    country: string;
    targetDuration: number;
    aspectRatio: '9:16' | '16:9';
  };

  const settings = getSettings();
  const claudeKey = settings['claude_api_key'];
  if (!claudeKey) return NextResponse.json({ error: 'Claude API key not set in Settings' }, { status: 400 });

  const ar = aspectRatio === '16:9' ? '16:9 horizontal (landscape)' : '9:16 vertical (portrait)';
  const orientation = aspectRatio === '16:9' ? 'landscape, widescreen framing' : 'portrait, vertical framing';

  const systemPrompt = `You are a UGC ad director. You adapt viral video structures for new products. Return only valid JSON — no markdown, no explanation.`;

  const userPromptText = `I analyzed a viral UGC ad video. Here is its structure:

REFERENCE VIDEO BREAKDOWN:
- Hook style: ${sceneBreakdown.hookStyle}
- Pacing: ${sceneBreakdown.pacing}
- Emotional arc: ${sceneBreakdown.emotionalArc}
- CTA style: ${sceneBreakdown.ctaStyle}
- Visual style: ${sceneBreakdown.visualStyle}
- Creator type: ${sceneBreakdown.creatorType}
- Total duration: ${sceneBreakdown.totalDuration}s
- Key insights: ${sceneBreakdown.keyInsights.join('; ')}

Original scenes:
${sceneBreakdown.scenes.map(s => `  Scene ${s.number} (${s.type}, ${s.duration}s): ${s.visualDescription}${s.spokenContent ? ` — "${s.spokenContent}"` : ''}`).join('\n')}

NOW ADAPT THIS STRUCTURE FOR:
- Product: ${productTitle}${productDescription ? `\n- Description: ${productDescription.slice(0, 400)}` : ''}${productPrice ? `\n- Price: $${productPrice}` : ''}
- Avatar/creator: ${avatarDescription}
- Target country/market: ${country}
- Target duration: ${targetDuration}s (scale scene durations proportionally from the ${sceneBreakdown.totalDuration}s reference)
- Aspect ratio: ${ar} — use ${orientation} for all camera descriptions
${productImageUrl ? '- Product image provided above — study its appearance (color, shape, packaging, branding) carefully' : ''}

Keep the same scene structure, pacing rhythm, and emotional arc — just adapt all content for the new product.

Return this exact JSON structure:
{
  "scenes": [
    {
      "label": "Hook",
      "type": "hook",
      "duration": 5,
      "spokenLine": "Words the creator says (empty string if silent scene)",
      "visualPrompt": "Detailed camera direction for fal.ai video generation. MUST explicitly name '${productTitle}' so the renderer knows what product to show. Describe: subject holding/using/showing the product, action, camera angle, movement, setting, lighting, mood. ${ar}. ${orientation}. Handheld camera, natural light, authentic UGC style."
    }
  ],
  "hookOverlayText": "Short hook text for video overlay (7 words max, or empty)",
  "ctaOverlayText": "Short CTA for overlay (7 words max, or empty)",
  "totalDuration": ${targetDuration}
}

Critical rules:
- scene durations must sum to exactly ${targetDuration}
- EVERY visualPrompt must name the product '${productTitle}' explicitly — include the product name in every single scene so the AI renderer knows what to show
- The product must appear visually prominent in every scene (held in hand, shown on surface, displayed clearly, etc.)
- visualPrompt must be self-contained (the AI generating the video clip sees ONLY this prompt — no other context)
- spokenLine must fit within the scene duration (max ~2 words per second)
- keep the number of scenes close to the reference (${sceneBreakdown.scenes.length} scenes)`;

  // Build Claude message content — add product image if available (URL-based vision)
  type ContentBlock =
    | { type: 'text'; text: string }
    | { type: 'image'; source: { type: 'url'; url: string } };

  const messageContent: ContentBlock[] = [];

  if (productImageUrl && productImageUrl.startsWith('http')) {
    messageContent.push({
      type: 'image',
      source: { type: 'url', url: productImageUrl },
    });
    messageContent.push({
      type: 'text',
      text: `This is the product image for "${productTitle}". Study its visual appearance — color, shape, packaging, branding, size. You must describe this exact product in every scene's visualPrompt so the AI video model renders the correct product.\n\n${userPromptText}`,
    });
  } else {
    messageContent.push({ type: 'text', text: userPromptText });
  }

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
        max_tokens: 4096,
        system: systemPrompt,
        messages: [{ role: 'user', content: messageContent }],
      }),
    });

    const claudeData = await claudeRes.json() as {
      content: ClaudeBlock[];
      usage?: { input_tokens: number; output_tokens: number };
      error?: { message: string };
    };

    if (claudeData.error) throw new Error(claudeData.error.message);

    logUsage('claude', 'viral2viral-generate-prompt', {
      tokensIn: claudeData.usage?.input_tokens ?? 0,
      tokensOut: claudeData.usage?.output_tokens ?? 0,
    });

    const raw = claudeData.content?.find(b => b.type === 'text')?.text ?? '';
    const clean = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const result = JSON.parse(clean);

    return NextResponse.json(result);
  } catch (e: unknown) {
    return NextResponse.json(
      { error: `Prompt generation failed: ${e instanceof Error ? e.message : String(e)}` },
      { status: 500 }
    );
  }
}
