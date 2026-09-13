export interface WordTiming {
  word: string;
  startMs: number;
  endMs: number;
}

export interface TTSResult {
  audio: Buffer;
  durationMs: number;
  wordTimings: WordTiming[];
  mimeType: string;
}

export interface TTSOptions {
  language: string;
  voice?: string;
  voiceGender?: 'male' | 'female';
  speed?: number;
  model?: 'eleven_v3' | 'eleven_multilingual_v2';
}

export interface TTSProvider {
  id: string;
  name: string;
  generateSpeech(text: string, options: TTSOptions): Promise<TTSResult>;
}

// ── Google Cloud TTS Neural2 ──────────────────────────────────────────────────

export const GOOGLE_TTS_VOICES: Record<string, { male: { name: string }; female: { name: string } }> = {
  tr: { male: { name: 'tr-TR-Wavenet-B' }, female: { name: 'tr-TR-Wavenet-C' } },
  en: { male: { name: 'en-US-Neural2-D' }, female: { name: 'en-US-Neural2-F' } },
  de: { male: { name: 'de-DE-Neural2-H' }, female: { name: 'de-DE-Neural2-G' } },
  fr: { male: { name: 'fr-FR-Neural2-G' }, female: { name: 'fr-FR-Neural2-F' } },
  es: { male: { name: 'es-ES-Neural2-F' }, female: { name: 'es-ES-Neural2-A' } },
  ar: { male: { name: 'ar-XA-Wavenet-B' }, female: { name: 'ar-XA-Wavenet-A' } },
};

export interface GoogleVoiceEntry {
  id: string; name: string; gender: 'male' | 'female'; tier: 'chirp3-hd' | 'wavenet' | 'standard';
}

export const GOOGLE_TTS_VOICE_CATALOG: Record<string, GoogleVoiceEntry[]> = {
  tr: [
    // Chirp 3 HD (Premium) — Female
    { id: 'tr-TR-Chirp3-HD-Achernar', name: 'Achernar', gender: 'female', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Aoede', name: 'Aoede', gender: 'female', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Autonoe', name: 'Autonoe', gender: 'female', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Callirrhoe', name: 'Callirrhoe', gender: 'female', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Despina', name: 'Despina', gender: 'female', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Erinome', name: 'Erinome', gender: 'female', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Gacrux', name: 'Gacrux', gender: 'female', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Kore', name: 'Kore', gender: 'female', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Laomedeia', name: 'Laomedeia', gender: 'female', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Leda', name: 'Leda', gender: 'female', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Pulcherrima', name: 'Pulcherrima', gender: 'female', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Sulafat', name: 'Sulafat', gender: 'female', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Vindemiatrix', name: 'Vindemiatrix', gender: 'female', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Zephyr', name: 'Zephyr', gender: 'female', tier: 'chirp3-hd' },
    // Chirp 3 HD (Premium) — Male
    { id: 'tr-TR-Chirp3-HD-Achird', name: 'Achird', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Algenib', name: 'Algenib', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Algieba', name: 'Algieba', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Alnilam', name: 'Alnilam', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Charon', name: 'Charon', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Enceladus', name: 'Enceladus', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Fenrir', name: 'Fenrir', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Iapetus', name: 'Iapetus', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Orus', name: 'Orus', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Puck', name: 'Puck', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Rasalgethi', name: 'Rasalgethi', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Sadachbia', name: 'Sadachbia', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Sadaltager', name: 'Sadaltager', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Schedar', name: 'Schedar', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Umbriel', name: 'Umbriel', gender: 'male', tier: 'chirp3-hd' },
    { id: 'tr-TR-Chirp3-HD-Zubenelgenubi', name: 'Zubenelgenubi', gender: 'male', tier: 'chirp3-hd' },
    // Wavenet
    { id: 'tr-TR-Wavenet-A', name: 'Wavenet A', gender: 'female', tier: 'wavenet' },
    { id: 'tr-TR-Wavenet-B', name: 'Wavenet B', gender: 'male', tier: 'wavenet' },
    { id: 'tr-TR-Wavenet-C', name: 'Wavenet C', gender: 'female', tier: 'wavenet' },
    { id: 'tr-TR-Wavenet-D', name: 'Wavenet D', gender: 'female', tier: 'wavenet' },
    { id: 'tr-TR-Wavenet-E', name: 'Wavenet E', gender: 'male', tier: 'wavenet' },
    // Standard
    { id: 'tr-TR-Standard-A', name: 'Standard A', gender: 'female', tier: 'standard' },
    { id: 'tr-TR-Standard-B', name: 'Standard B', gender: 'male', tier: 'standard' },
    { id: 'tr-TR-Standard-C', name: 'Standard C', gender: 'female', tier: 'standard' },
    { id: 'tr-TR-Standard-D', name: 'Standard D', gender: 'female', tier: 'standard' },
    { id: 'tr-TR-Standard-E', name: 'Standard E', gender: 'male', tier: 'standard' },
  ],
  en: [
    { id: 'en-US-Chirp3-HD-Achernar', name: 'Achernar', gender: 'female', tier: 'chirp3-hd' },
    { id: 'en-US-Chirp3-HD-Achird', name: 'Achird', gender: 'male', tier: 'chirp3-hd' },
    { id: 'en-US-Neural2-D', name: 'Neural2 D', gender: 'male', tier: 'wavenet' },
    { id: 'en-US-Neural2-F', name: 'Neural2 F', gender: 'female', tier: 'wavenet' },
  ],
};

export class GoogleTTSProvider implements TTSProvider {
  id = 'google-tts';
  name = 'Google Cloud TTS';
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async generateSpeech(text: string, options: TTSOptions): Promise<TTSResult> {
    const lang = options.language || 'tr';
    const voiceConfig = GOOGLE_TTS_VOICES[lang] || GOOGLE_TTS_VOICES['tr'];
    const gender = options.voiceGender || 'male';
    const genderVoice = voiceConfig[gender];
    const voiceName = options.voice || genderVoice.name;

    const res = await fetch(
      `https://texttospeech.googleapis.com/v1/text:synthesize?key=${this.apiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          input: { text },
          voice: {
            languageCode: voiceName.slice(0, 5),
            name: voiceName,
            ssmlGender: gender === 'female' ? 'FEMALE' : 'MALE',
          },
          audioConfig: {
            audioEncoding: 'MP3',
            speakingRate: options.speed || 1.0,
            pitch: 0,
          },
          enableTimePointing: ['SSML_MARK'],
        }),
      }
    );

    if (!res.ok) {
      const err = await res.text().catch(() => '');
      throw new Error(`Google TTS failed (${res.status}): ${err}`);
    }

    const data = await res.json();
    const audioBuffer = Buffer.from(data.audioContent, 'base64');
    const durationMs = estimateDurationFromText(text, options.speed || 1.0);
    const wordTimings = estimateWordTimings(text, durationMs);

    return {
      audio: audioBuffer,
      durationMs,
      wordTimings,
      mimeType: 'audio/mpeg',
    };
  }
}

// ── ElevenLabs TTS ────────────────────────────────────────────────────────────

const DEFAULT_ELEVEN_VOICE_MALE = 'pNInz6obpgDQGcFmaJgB';
const DEFAULT_ELEVEN_VOICE_FEMALE = '21m00Tcm4TlvDq8ikWAM';

export const ELEVENLABS_VOICES = [
  { id: '21m00Tcm4TlvDq8ikWAM', name: 'Rachel', gender: 'female' as const, accent: 'American', description: 'Calm, warm' },
  { id: 'EXAVITQu4vr4xnSDxMaL', name: 'Bella', gender: 'female' as const, accent: 'American', description: 'Soft, gentle' },
  { id: 'MF3mGyEYCl7XYWbV9V6O', name: 'Elli', gender: 'female' as const, accent: 'American', description: 'Young, clear' },
  { id: 'jBpfuIE2acCO8z3wKNLl', name: 'Gigi', gender: 'female' as const, accent: 'American', description: 'Childlike, animated' },
  { id: 'pNInz6obpgDQGcFmaJgB', name: 'Adam', gender: 'male' as const, accent: 'American', description: 'Deep, authoritative' },
  { id: 'VR6AewLTigWG4xSOukaG', name: 'Arnold', gender: 'male' as const, accent: 'American', description: 'Strong, crisp' },
  { id: 'ErXwobaYiN019PkySvjV', name: 'Antoni', gender: 'male' as const, accent: 'American', description: 'Well-rounded, friendly' },
  { id: 'yoZ06aMxZJJ28mfd3POQ', name: 'Sam', gender: 'male' as const, accent: 'American', description: 'Raspy, dynamic' },
  { id: 'onwK4e9ZLuTAKqWW03F9', name: 'Daniel', gender: 'male' as const, accent: 'British', description: 'Deep, authoritative British' },
  { id: 'TX3LPaxmHKxFdv7VOQHJ', name: 'Liam', gender: 'male' as const, accent: 'American', description: 'Young, articulate' },
  { id: 'XB0fDUnXU5powFXDhCwa', name: 'Charlotte', gender: 'female' as const, accent: 'European', description: 'Mature, Swedish' },
  { id: 'pFZP5JQG7iQjIQuC4Bku', name: 'Lily', gender: 'female' as const, accent: 'British', description: 'Warm, British' },
] as const;

export class ElevenLabsTTSProvider implements TTSProvider {
  id = 'elevenlabs';
  name = 'ElevenLabs';
  private apiKey: string;
  private voiceIdMale: string;
  private voiceIdFemale: string;

  constructor(apiKey: string, voiceId?: string, femaleVoiceId?: string) {
    this.apiKey = apiKey;
    this.voiceIdMale = voiceId || DEFAULT_ELEVEN_VOICE_MALE;
    this.voiceIdFemale = femaleVoiceId || DEFAULT_ELEVEN_VOICE_FEMALE;
  }

  async generateSpeech(text: string, options: TTSOptions): Promise<TTSResult> {
    const gender = options.voiceGender || 'male';
    const voiceId = options.voice || (gender === 'female' ? this.voiceIdFemale : this.voiceIdMale);

    const res = await fetch(
      `https://api.elevenlabs.io/v1/text-to-speech/${voiceId}/with-timestamps`,
      {
        method: 'POST',
        headers: {
          'xi-api-key': this.apiKey,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: JSON.stringify({
          text,
          model_id: options.model || 'eleven_multilingual_v2',
          language_code: options.language,
          voice_settings: {
            stability: 0.5,
            similarity_boost: 0.75,
            ...(options.model === 'eleven_v3' ? {} : { style: 0.15, use_speaker_boost: true }),
          },
        }),
      }
    );

    if (!res.ok) {
      const err = await res.text().catch(() => '');
      throw new Error(`ElevenLabs TTS failed (${res.status}): ${err}`);
    }

    const data = await res.json();
    const audioBuffer = Buffer.from(data.audio_base64, 'base64');

    const wordTimings: WordTiming[] = [];
    if (data.alignment) {
      const { characters, character_start_times_seconds, character_end_times_seconds } = data.alignment;
      const chars: string[] = characters || [];
      const starts: number[] = character_start_times_seconds || [];
      const ends: number[] = character_end_times_seconds || [];

      let wordStart = 0;
      let wordChars: string[] = [];

      for (let i = 0; i < chars.length; i++) {
        if (chars[i] === ' ' || i === chars.length - 1) {
          if (i === chars.length - 1 && chars[i] !== ' ') wordChars.push(chars[i]);
          if (wordChars.length > 0) {
            const startIdx = i - wordChars.length;
            wordTimings.push({
              word: wordChars.join(''),
              startMs: Math.round((starts[startIdx] || 0) * 1000),
              endMs: Math.round((ends[i === chars.length - 1 ? i : i - 1] || 0) * 1000),
            });
          }
          wordChars = [];
          wordStart = i + 1;
        } else {
          wordChars.push(chars[i]);
        }
      }
    }

    const durationMs = wordTimings.length > 0
      ? wordTimings[wordTimings.length - 1].endMs
      : estimateDurationFromText(text, 1.0);

    return {
      audio: audioBuffer,
      durationMs,
      wordTimings: wordTimings.length > 0 ? wordTimings : estimateWordTimings(text, durationMs),
      mimeType: 'audio/mpeg',
    };
  }
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function estimateDurationFromText(text: string, speed: number): number {
  const words = text.split(/\s+/).filter(Boolean).length;
  const wpm = 150 * speed;
  return Math.round((words / wpm) * 60 * 1000);
}

function estimateWordTimings(text: string, totalDurationMs: number): WordTiming[] {
  const words = text.split(/\s+/).filter(Boolean);
  if (words.length === 0) return [];
  const perWord = totalDurationMs / words.length;
  return words.map((word, i) => ({
    word,
    startMs: Math.round(i * perWord),
    endMs: Math.round((i + 1) * perWord),
  }));
}

// ── Factory ───────────────────────────────────────────────────────────────────

export function createTTSProvider(
  providerId: string,
  settings: Record<string, string>
): TTSProvider {
  switch (providerId) {
    case 'google-tts': {
      const key = settings['google_cloud_tts_api_key'] || settings['gemini_api_key'];
      if (!key) throw new Error('Google Cloud TTS API key not configured');
      return new GoogleTTSProvider(key);
    }
    case 'elevenlabs': {
      const key = settings['elevenlabs_api_key'];
      if (!key) throw new Error('ElevenLabs API key not configured');
      return new ElevenLabsTTSProvider(key, settings['elevenlabs_voice_id'], settings['elevenlabs_female_voice_id']);
    }
    default:
      throw new Error(`Unknown TTS provider: ${providerId}`);
  }
}
