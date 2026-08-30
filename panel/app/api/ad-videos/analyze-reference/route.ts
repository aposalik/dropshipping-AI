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
type ClaudeImageSource = { type: 'base64'; media_type: string; data: string };
type ClaudeContent =
  | { type: 'text'; text: string }
  | { type: 'image'; source: ClaudeImageSource };

// POST /api/ad-videos/analyze-reference
// Body: { frames: string[] }   — base64 JPEG data URLs extracted client-side
// Returns structured analysis to use as a template for generating a new ad
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { frames } = await req.json() as { frames: string[] };

  if (!frames?.length) {
    return NextResponse.json({ error: 'frames array required' }, { status: 400 });
  }

  const settings = getSettings();
  const claudeKey = settings['claude_api_key'];
  if (!claudeKey) return NextResponse.json({ error: 'Claude API key not set' }, { status: 400 });

  // Build Claude message content — text prompt + image frames
  const content: ClaudeContent[] = [
    {
      type: 'text',
      text: `You are a UGC ad analyst. I'm showing you ${frames.length} frames extracted at regular intervals from a viral UGC advertisement video.

Analyze the ad's structure and techniques so we can replicate them for a different product.

Return ONLY this JSON (no markdown):
{
  "hookStyle": "How the ad opens — POV, direct to camera, action, text reveal, etc.",
  "sceneCount": 4,
  "avgSceneDuration": 4,
  "pacing": "fast / medium / slow — and what drives that rhythm",
  "emotionalArc": "Emotional journey: e.g. curiosity → surprise → delight → desire",
  "ctaStyle": "How the ad ends and what it asks the viewer to do",
  "visualStyle": "Camera style, lighting, setting, energy level, color palette",
  "creatorType": "Who is presenting — gender, approximate age range, energy, authenticity style",
  "keyInsights": ["3–5 specific techniques that make this ad effective"],
  "structureGuide": "Scene-by-scene breakdown as a paragraph: Scene 1 (Hook, ~Xs): does X. Scene 2 (Problem, ~Xs): does Y. etc. This will be given to Claude to replicate for a new product."
}`,
    },
  ];

  // Add each frame as an image block
  for (const frameDataUrl of frames.slice(0, 8)) {
    const base64Data = frameDataUrl.includes(',') ? frameDataUrl.split(',')[1] : frameDataUrl;
    content.push({
      type: 'image',
      source: {
        type: 'base64',
        media_type: 'image/jpeg',
        data: base64Data,
      },
    });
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
        max_tokens: 2000,
        messages: [{ role: 'user', content }],
      }),
    });

    const claudeData = await claudeRes.json() as {
      content: ClaudeBlock[];
      usage?: { input_tokens: number; output_tokens: number };
    };

    logUsage('claude', 'analyze-reference-video', {
      tokensIn: claudeData.usage?.input_tokens ?? 0,
      tokensOut: claudeData.usage?.output_tokens ?? 0,
    });

    const raw = claudeData.content?.find((b) => b.type === 'text')?.text ?? '';
    const clean = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const analysis = JSON.parse(clean);

    return NextResponse.json(analysis);
  } catch (e: unknown) {
    return NextResponse.json(
      { error: `Analysis failed: ${e instanceof Error ? e.message : String(e)}` },
      { status: 500 },
    );
  }
}
