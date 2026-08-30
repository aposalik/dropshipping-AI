import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

const PROMPT = (niche: string) => `You are a world-class Shopify store designer.
Design a complete, professional e-commerce website for a ${niche} dropshipping store.

Return ONLY a JSON object with this exact structure (no markdown, no explanation):
{
  "storeName": "catchy store name for ${niche}",
  "tagline": "short powerful tagline",
  "colors": {
    "primary": "#hexcolor",
    "secondary": "#hexcolor",
    "accent": "#hexcolor"
  },
  "font": "font family name",
  "heroHeadline": "compelling hero headline",
  "heroSub": "supporting hero subtext",
  "aboutText": "2 sentence brand story",
  "productDescStyle": "1 example product description sentence showing the tone and style to use",
  "cta": "call to action button text"
}

Make it modern, high-converting, and specific to ${niche}. Colors should look great together.`;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { niche, vendor } = await req.json();
  const settings = getSettings();

  let design: object | null = null;

  async function callGemini(apiKey: string, model: string) {
    const res = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: PROMPT(niche) }] }],
        generationConfig: { temperature: 0.9, maxOutputTokens: 1024 },
      }),
    });
    const data = await res.json() as {
      candidates?: { content: { parts: { text: string }[] } }[];
      error?: { code: number; message: string; status: string };
    };
    if (data.error) throw new Error(`Gemini API error: ${data.error.message}`);
    if (!data.candidates?.length) throw new Error(`Gemini returned no candidates. Full response: ${JSON.stringify(data)}`);
    const text = data.candidates[0].content.parts[0].text;
    return JSON.parse(text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim());
  }

  async function callOpenAI(apiKey: string, model: string) {
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${apiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, messages: [{ role: 'user', content: PROMPT(niche) }], temperature: 0.8 }),
    });
    const data = await res.json() as { choices: { message: { content: string } }[] };
    return JSON.parse(data.choices[0].message.content);
  }

  try {
    if (vendor === 'gemini-flash') {
      const apiKey = settings['gemini_api_key'];
      if (!apiKey) return NextResponse.json({ error: 'Gemini API key not set in Settings. Get a free key at aistudio.google.com' }, { status: 400 });
      design = await callGemini(apiKey, 'gemini-2.5-flash');

    } else if (vendor === 'gemini') {
      const apiKey = settings['gemini_api_key'];
      if (!apiKey) return NextResponse.json({ error: 'Gemini API key not set in Settings' }, { status: 400 });
      design = await callGemini(apiKey, 'gemini-2.5-pro');

    } else if (vendor === 'gpt4o-mini') {
      const apiKey = settings['openai_api_key'];
      if (!apiKey) return NextResponse.json({ error: 'OpenAI API key not set in Settings' }, { status: 400 });
      design = await callOpenAI(apiKey, 'gpt-4o-mini');

    } else if (vendor === 'openai') {
      const apiKey = settings['openai_api_key'];
      if (!apiKey) return NextResponse.json({ error: 'OpenAI API key not set in Settings' }, { status: 400 });
      design = await callOpenAI(apiKey, 'gpt-4o');

    } else if (vendor === 'claude-haiku') {
      const apiKey = settings['claude_api_key'];
      if (!apiKey) return NextResponse.json({ error: 'Claude API key not set in Settings' }, { status: 400 });
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'claude-haiku-4-5-20251001', max_tokens: 1024, messages: [{ role: 'user', content: PROMPT(niche) }] }),
      });
      const data = await res.json() as { content: { text: string }[] };
      design = JSON.parse(data.content[0].text);

    } else if (vendor === 'claude') {
      const apiKey = settings['claude_api_key'];
      if (!apiKey) return NextResponse.json({ error: 'Claude API key not set in Settings' }, { status: 400 });
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: { 'x-api-key': apiKey, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
        body: JSON.stringify({ model: 'claude-sonnet-4-6', max_tokens: 1024, messages: [{ role: 'user', content: PROMPT(niche) }] }),
      });
      const data = await res.json() as { content: { text: string }[] };
      design = JSON.parse(data.content[0].text);
    }

    return NextResponse.json({ design });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Generation failed' }, { status: 500 });
  }
}
