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

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { prompt } = await req.json();
  if (!prompt?.trim()) return NextResponse.json({ error: 'Prompt required' }, { status: 400 });

  const settings = getSettings();
  const apiKey = settings['openai_api_key'];
  if (!apiKey) return NextResponse.json({ error: 'OpenAI API key not set in Settings' }, { status: 400 });

  try {
    const res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        model: 'dall-e-3',
        prompt,
        n: 1,
        size: '1024x1792', // 9:16 portrait
        quality: 'standard',
        response_format: 'url',
      }),
    });

    const data = await res.json() as {
      data?: { url: string }[];
      error?: { message: string; code?: string };
    };

    if (!res.ok || data.error) {
      throw new Error(data.error?.message ?? `OpenAI API error ${res.status}`);
    }

    const url = data.data?.[0]?.url;
    if (!url) throw new Error('No image URL in response');

    logUsage('openai', 'ad-image-generated', { images: 1 });
    return NextResponse.json({ url });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Image generation failed' },
      { status: 500 },
    );
  }
}
