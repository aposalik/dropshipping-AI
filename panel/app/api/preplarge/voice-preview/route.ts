import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { GOOGLE_TTS_VOICES } from '@/lib/providers/tts-provider';

import { nativeElevenVoices } from '@/lib/providers/eleven-voices';

interface VoiceInfo {
  id: string;
  name: string;
  gender: 'male' | 'female';
  accent: string;
  description: string;
  lang?: string;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const voiceId = searchParams.get('voice_id');
  const lang = searchParams.get('language') || 'tr';
  const samples: Record<string, string> = {
    tr: 'Merhaba! İşinizi büyütürken, ürünlerinizin hazırlığını ve gönderimini bize bırakın.',
    en: 'Hello! While you grow your business, let us take care of preparing and shipping your products.',
    de: 'Hallo! Während Sie Ihr Unternehmen ausbauen, kümmern wir uns um Ihre Produkte.',
    fr: 'Bonjour ! Développez votre activité, nous nous occupons de vos produits.',
    es: '¡Hola! Mientras haces crecer tu negocio, nosotros cuidamos de tus productos.',
    ar: 'مرحباً! بينما تعمل على تنمية أعمالك، دعنا نهتم بتجهيز منتجاتك وشحنها.',
  };
  if (!samples[lang]) return NextResponse.json({ error: 'Unsupported language' }, { status: 400 });
  const text = (searchParams.get('text') || samples[lang]).slice(0, 500);
  const model = searchParams.get('model') === 'eleven_multilingual_v2' ? 'eleven_multilingual_v2' : 'eleven_v3';

  if (!voiceId) {
    const settings = await getSettings();
    const apiKey = settings['elevenlabs_api_key'];

    let elVoices: Awaited<ReturnType<typeof nativeElevenVoices>> = [];
    let error = '';
    if (apiKey) {
      try { elVoices = await nativeElevenVoices(apiKey, lang, model); }
      catch (e) { error = e instanceof Error ? e.message : 'Ses listesi alınamadı'; }
    } else { error = 'ElevenLabs API anahtarı ayarlanmamış'; }

    const googleConfig = GOOGLE_TTS_VOICES[lang];
    const googleVoices: VoiceInfo[] = googleConfig ? (['male', 'female'] as const).map(gender => ({
      id: `google:${googleConfig[gender].name}`, name: googleConfig[gender].name,
      gender, accent: lang.toUpperCase(), description: 'Google TTS', lang,
    })) : [];

    const voices = [...googleVoices, ...elVoices];
    return NextResponse.json({ voices, error });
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
      model_id: model,
      language_code: lang,
      voice_settings: {
        stability: 0.5,
        similarity_boost: 0.75,
        ...(model === 'eleven_v3' ? {} : { style: 0.15, use_speaker_boost: true }),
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
