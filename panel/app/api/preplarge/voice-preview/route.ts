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
  lang?: string;
}

const GOOGLE_TURKISH_VOICES: VoiceInfo[] = [
  { id: 'google:tr-TR-Neural2-B', name: 'Mehmet', gender: 'male', accent: 'Türkçe Ana Dil', description: 'Doğal, profesyonel', lang: 'tr' },
  { id: 'google:tr-TR-Neural2-C', name: 'Ayşe', gender: 'female', accent: 'Türkçe Ana Dil', description: 'Doğal, sıcak', lang: 'tr' },
  { id: 'google:tr-TR-Neural2-D', name: 'Ali', gender: 'male', accent: 'Türkçe Ana Dil', description: 'Genç, enerjik', lang: 'tr' },
  { id: 'google:tr-TR-Neural2-E', name: 'Elif', gender: 'female', accent: 'Türkçe Ana Dil', description: 'Canlı, samimi', lang: 'tr' },
];

const GOOGLE_ENGLISH_VOICES: VoiceInfo[] = [
  { id: 'google:en-US-Neural2-D', name: 'James', gender: 'male', accent: 'American English', description: 'Natural, professional', lang: 'en' },
  { id: 'google:en-US-Neural2-F', name: 'Sarah', gender: 'female', accent: 'American English', description: 'Natural, warm', lang: 'en' },
  { id: 'google:en-US-Neural2-A', name: 'Michael', gender: 'male', accent: 'American English', description: 'Young, energetic', lang: 'en' },
  { id: 'google:en-US-Neural2-C', name: 'Emma', gender: 'female', accent: 'American English', description: 'Clear, friendly', lang: 'en' },
];

function detectLang(v: any): string {
  const labels = v.labels || {};
  const accent = (labels.accent || '').toLowerCase();
  const language = (labels.language || '').toLowerCase();
  const ftLang = v.fine_tuning?.language || '';

  if (accent.includes('turk') || language.includes('turk') || ftLang === 'tr') return 'tr';
  if (accent.includes('americ') || accent.includes('british') || accent.includes('english')
    || accent.includes('australian') || accent.includes('irish')
    || language.includes('english') || ftLang === 'en') return 'en';

  if (accent.includes('german') || ftLang === 'de') return 'de';
  if (accent.includes('french') || ftLang === 'fr') return 'fr';
  if (accent.includes('spanish') || ftLang === 'es') return 'es';
  if (accent.includes('arab') || ftLang === 'ar') return 'ar';

  return 'en';
}

async function fetchElevenLabsVoices(apiKey: string): Promise<VoiceInfo[]> {
  try {
    const res = await fetch('https://api.elevenlabs.io/v1/voices', {
      headers: { 'xi-api-key': apiKey },
    });
    if (!res.ok) return ELEVENLABS_VOICES.map(v => ({ ...v, lang: 'en' }));

    const data = await res.json();
    const voices: VoiceInfo[] = [];

    for (const v of (data.voices || [])) {
      const labels = v.labels || {};
      const gender = labels.gender === 'female' ? 'female' as const : 'male' as const;
      const accent = labels.accent || labels.language || 'Unknown';
      const desc = labels.description || labels.use_case || v.category || '';
      const lang = detectLang(v);

      voices.push({
        id: v.voice_id,
        name: v.name,
        gender,
        accent,
        description: desc,
        lang,
      });
    }

    return voices.length > 0 ? voices : ELEVENLABS_VOICES.map(v => ({ ...v, lang: 'en' }));
  } catch {
    return ELEVENLABS_VOICES.map(v => ({ ...v, lang: 'en' }));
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

    const elVoices: VoiceInfo[] = apiKey
      ? await fetchElevenLabsVoices(apiKey)
      : ELEVENLABS_VOICES.map(v => ({ ...v, lang: 'en' }));

    const googleVoices = lang === 'tr' ? GOOGLE_TURKISH_VOICES
      : lang === 'en' ? GOOGLE_ENGLISH_VOICES
      : [];

    const filteredEl = elVoices.filter(v => v.lang === lang);

    const voices = [...googleVoices, ...filteredEl].map(({ lang: _lang, ...rest }) => rest);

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
