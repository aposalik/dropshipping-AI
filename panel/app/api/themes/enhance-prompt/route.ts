import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { niche, currentDescription } = await req.json() as { niche: string; currentDescription: string };
  const settings = getSettings();
  const apiKey = settings['gemini_api_key'];

  if (!apiKey) return NextResponse.json({ error: 'Gemini API key required' }, { status: 400 });

  const prompt = `You are a branding expert. Write a rich, specific store description prompt for an AI theme generator.

Niche: ${niche || 'general e-commerce'}
${currentDescription ? `User's rough idea: ${currentDescription}` : ''}

Write 3-5 sentences covering:
- Target customer (age, lifestyle, values)
- Aesthetic/vibe (modern, luxury, playful, minimal, etc.)
- Key product categories
- Brand personality and tone
- Any specific color/design preferences

Be specific and vivid. Return ONLY the description text, no labels or formatting.`;

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 1.2, maxOutputTokens: 300 },
      }),
    }
  );

  const data = await res.json() as {
    candidates?: { content: { parts: { text: string }[] } }[];
    error?: { message: string };
  };

  if (data.error) return NextResponse.json({ error: data.error.message }, { status: 500 });
  if (!data.candidates?.length) return NextResponse.json({ error: 'No response from AI' }, { status: 500 });

  const enhanced = data.candidates[0].content.parts[0].text.trim();
  return NextResponse.json({ enhanced });
}
