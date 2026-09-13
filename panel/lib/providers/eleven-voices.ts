export interface NativeVoice {
  id: string; name: string; gender: 'male' | 'female' | 'unknown';
  accent: string; description: string; previewUrl?: string; languageEvidence: string;
}

export function voiceForLanguage(voice: any, language: string, model: string): NativeVoice | null {
  const names: Record<string, string> = { tr: 'turkish', en: 'english', de: 'german', fr: 'french', es: 'spanish', ar: 'arabic' };
  const label = String(voice.labels?.language || '').toLowerCase();
  const verified = voice.verified_languages?.find((item: any) => item.language === language && item.model_id === model)
    || voice.verified_languages?.find((item: any) => item.language === language);
  const labelled = label === language || label === names[language];
  if (!verified && !labelled) return null;
  return { id: voice.voice_id, name: voice.name,
    gender: ['male', 'female'].includes(voice.labels?.gender) ? voice.labels.gender : 'unknown',
    accent: verified?.accent || voice.labels?.accent || language,
    description: voice.description || voice.labels?.description || voice.labels?.use_case || '',
    previewUrl: verified?.preview_url || (labelled ? voice.preview_url : undefined),
    languageEvidence: verified ? 'Dil örneği doğrulanmış' : 'Sağlayıcı dil etiketi',
  };
}

async function fetchAccountVoices(apiKey: string, language: string, model: string): Promise<NativeVoice[]> {
  const res = await fetch('https://api.elevenlabs.io/v1/voices', {
    headers: { 'xi-api-key': apiKey }, signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) throw new Error(`ElevenLabs sesleri alınamadı (${res.status})`);
  const data = await res.json();
  const voices: NativeVoice[] = [];
  for (const voice of data.voices || []) {
    const match = voiceForLanguage(voice, language, model);
    if (match) voices.push(match);
  }
  return voices;
}

async function fetchSharedVoices(apiKey: string, language: string): Promise<NativeVoice[]> {
  const res = await fetch(`https://api.elevenlabs.io/v1/shared-voices?page_size=50&language=${language}&sort=trending`, {
    headers: { 'xi-api-key': apiKey }, signal: AbortSignal.timeout(20000),
  });
  if (!res.ok) return [];
  const data = await res.json();
  const voices: NativeVoice[] = [];
  for (const voice of data.voices || []) {
    const gender = (['male', 'female'] as const).find(g => g === voice.gender) || 'unknown' as const;
    voices.push({
      id: voice.voice_id, name: voice.name, gender,
      accent: voice.accent || language,
      description: voice.use_case || voice.description || '',
      previewUrl: voice.preview_url || undefined,
      languageEvidence: 'Topluluk sesi',
    });
  }
  return voices;
}

export async function nativeElevenVoices(apiKey: string, language: string, model: string): Promise<NativeVoice[]> {
  const [account, shared] = await Promise.all([
    fetchAccountVoices(apiKey, language, model).catch(() => [] as NativeVoice[]),
    fetchSharedVoices(apiKey, language).catch(() => [] as NativeVoice[]),
  ]);
  const seen = new Set(account.map(v => v.id));
  const merged = [...account];
  for (const v of shared) {
    if (!seen.has(v.id)) { merged.push(v); seen.add(v.id); }
  }
  return merged;
}
