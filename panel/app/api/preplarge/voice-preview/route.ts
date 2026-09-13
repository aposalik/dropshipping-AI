import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { ELEVENLABS_VOICES } from '@/lib/providers/tts-provider';

interface VoiceInfo {
  id: string;
  name: string;
  gender: 'male' | 'female';
  accent: string;
  description: string;
}

const GOOGLE_TURKISH_VOICES: VoiceInfo[] = [
  { id: 'google:tr-TR-Neural2-B', name: 'Mehmet', gender: 'male', accent: 'Türkçe Ana Dil', description: 'Doğal, profesyonel' },
  { id: 'google:tr-TR-Neural2-C', name: 'Ayşe', gender: 'female', accent: 'Türkçe Ana Dil', description: 'Doğal, sıcak' },
  { id: 'google:tr-TR-Neural2-D', name: 'Ali', gender: 'male', accent: 'Türkçe Ana Dil', description: 'Genç, enerjik' },
  { id: 'google:tr-TR-Neural2-E', name: 'Elif', gender: 'female', accent: 'Türkçe Ana Dil', description: 'Canlı, samimi' },
];

async function fetchElevenLabsVoices(apiKey: string): Promise<VoiceInfo[]> {
  try {
    const res = await fetch('https://api.elevenlabs.io/v1/voices', {
      headers: { 'xi-api-key': apiKey },
    });
    if (!res.ok) return ELEVENLABS_VOICES.map(v => ({ ...v }));

    const data = await res.json();
    const voices: VoiceInfo[] = [];

    for (const v of (data.voices || [])) {
      const labels = v.labels || {};
      const gender = labels.gender === 'female' ? 'female' as const : 'male' as const;
      const accent = labels.accent || labels.language || 'Unknown';
      const desc = labels.description || labels.use_case || v.category || '';
      const isTurkish = accent.toLowerCase().includes('turk') ||
        (v.fine_tuning?.language === 'tr') ||
        labels.language?.toLowerCase().includes('turk');

      voices.push({
        id: v.voice_id,
        name: v.name,
        gender,
        accent: isTurkish ? `${accent} (Türkçe)` : accent,
        description: desc || (isTurkish ? 'Türkçe uyumlu' : ''),
      });
    }

    return voices.length > 0 ? voices : ELEVENLABS_VOICES.map(v => ({ ...v }));
  } catch {
    return ELEVENLABS_VOICES.map(v => ({ ...v }));
  }
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const voiceId = searchParams.get('voice_id');
  const text = searchParams.get('text') || 'Merhaba, ben sizin yapay zeka asistanınızım. Bu ses nasıl görünüyor?';
  const lang = searchParams.get('language') || 'tr';

  if (!voiceId) {
    const settings = await getSettings();
    const apiKey = settings['elevenlabs_api_key'];

    let elVoices: VoiceInfo[] = apiKey
      ? await fetchElevenLabsVoices(apiKey)
      : ELEVENLABS_VOICES.map(v => ({ ...v }));

    const voices = lang === 'tr'
      ? [...GOOGLE_TURKISH_VOICES, ...elVoices]
      : elVoices;

    return NextResponse.json({ voices });
  }

  // Preview a specific voice
  if (voiceId.startsWith('google:')) {
    return NextResponse.json({ error: 'Google TTS preview not supported via this endpoint' }, { status: 400 });
  }

  const settings = await getSettings();
  const apiKey = settings['elevenlabs_api_key'];
  if (!apiKey) return NextResponse.json({ error: 'ElevenLabs API key not set' }, { status: 400 });

  const res = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
    method: 'POST',
    headers: {
      'xi-api-key': apiKey,
      'Content-Type': 'application/json',
      Accept: 'audio/mpeg',
    },
    body: JSON.stringify({
      text,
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
    const err = await res.text().catch(() => '');
    return NextResponse.json({ error: `ElevenLabs preview failed (${res.status}): ${err}` }, { status: 500 });
  }

  const audioBuffer = await res.arrayBuffer();
  return new NextResponse(audioBuffer, {
    headers: {
      'Content-Type': 'audio/mpeg',
      'Content-Disposition': `inline; filename="preview-${voiceId}.mp3"`,
    },
  });
}
