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

const DEFAULT_VOICE_ID = 'pNInz6obpgDQGcFmaJgB'; // Adam — ElevenLabs default

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { script } = await req.json();
  if (!script?.trim()) return NextResponse.json({ error: 'script required' }, { status: 400 });

  const settings = getSettings();
  const apiKey = settings['elevenlabs_api_key'];
  if (!apiKey) return NextResponse.json({ error: 'ElevenLabs API key not set' }, { status: 400 });

  const voiceId = settings['elevenlabs_voice_id']?.trim() || DEFAULT_VOICE_ID;

  try {
    const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
      method: 'POST',
      headers: {
        'xi-api-key': apiKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text: script,
        model_id: 'eleven_multilingual_v2',
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
          style: 0.3,
          use_speaker_boost: true,
        },
      }),
    });

    if (!res.ok) {
      const errText = await res.text();
      throw new Error(`ElevenLabs error ${res.status}: ${errText}`);
    }

    const arrayBuffer = await res.arrayBuffer();
    const b64 = Buffer.from(arrayBuffer).toString('base64');

    logUsage('openai', 'tts-generated', { tokensIn: script.length, tokensOut: 0 });
    return NextResponse.json({ audioBase64: `data:audio/mpeg;base64,${b64}` });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Audio generation failed' },
      { status: 500 },
    );
  }
}
