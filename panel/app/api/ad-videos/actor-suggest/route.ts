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

const SUGGEST_PROMPT = (productName: string, selectedAngle: any, adType: string) =>
  `You are a creative director for performance marketing ads.

Product: ${productName}
Selected Marketing Angle: ${selectedAngle.angleName}
Emotional Driver: ${selectedAngle.emotionalDriver}
Target Persona: ${selectedAngle.targetPersona}
Opening Visual from this angle: ${selectedAngle.openingVisual}
Suggested UGC Creator Type: ${selectedAngle.ugcCreatorType}
Ad Style: ${selectedAngle.adStyle}
Ad Type: ${adType}

Based on the selected angle and suggested creator type above, write a complete, ready-to-use actor and scene description.
This will be used as the consistent reference across all image prompts in the storyboard.

Include:
- Actor age, look, style (based on ugcCreatorType)
- What they're doing in the opening scene (based on openingVisual)
- Specific location and background
- Lighting and mood
- Overall vibe

2-4 sentences. Specific enough that every image prompt will generate a visually consistent actor and setting.

Return ONLY a JSON object (no markdown):
{
  "suggestion": "complete ready-to-use description...",
  "reasoning": "1 sentence: why this setup fits this angle and ad type"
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

  const { productName, selectedAngle, adType } = await req.json();
  if (!selectedAngle || !adType) return NextResponse.json({ error: 'Missing fields' }, { status: 400 });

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
        max_tokens: 512,
        temperature: 1,
        messages: [{ role: 'user', content: SUGGEST_PROMPT(productName, selectedAngle, adType) }],
      }),
    });

    const data = await res.json() as {
      content: ClaudeBlock[];
      usage?: { input_tokens: number; output_tokens: number };
      error?: { message: string; type?: string };
    };

    if (!res.ok || data.error) {
      throw new Error(data.error?.message ?? `Claude API error ${res.status}`);
    }

    logUsage('claude', 'ad-actor-suggest', {
      tokensIn: data.usage?.input_tokens ?? 0,
      tokensOut: data.usage?.output_tokens ?? 0,
    });

    const raw = extractText(data.content);
    const text = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const result = JSON.parse(text);
    return NextResponse.json(result);
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Suggestion failed' }, { status: 500 });
  }
}
