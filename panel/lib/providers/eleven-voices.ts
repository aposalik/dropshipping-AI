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

export async function nativeElevenVoices(apiKey: string, language: string, model: string): Promise<NativeVoice[]> {
  const voices: NativeVoice[] = [];
  let token = '';
  for (let page = 0; page < 20; page++) {
    const params = new URLSearchParams({ page_size: '100' });
    if (token) params.set('next_page_token', token);
    const res = await fetch(`https://api.elevenlabs.io/v2/voices?${params}`, { headers: { 'xi-api-key': apiKey }, signal: AbortSignal.timeout(20000) });
    if (!res.ok) throw new Error(`ElevenLabs sesleri alınamadı (${res.status})`);
    const data = await res.json();
    for (const voice of data.voices || []) {
      const match = voiceForLanguage(voice, language, model);
      if (match) voices.push(match);
    }
    if (!data.has_more || !data.next_page_token) break;
    token = data.next_page_token;
  }
  return voices;
}
