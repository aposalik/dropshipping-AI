export interface AlignedWord { text: string; start: number; end: number }
export interface SubtitleCue { text: string; start: number; end: number }

// Keep the approved script verbatim; timing providers never supply display text.
export function subtitleCues(script: string, words: AlignedWord[], duration: number): SubtitleCue[] {
  const original = script.trim().split(/\s+/u);
  if (words.length !== original.length) throw new Error('Altyazı hizalaması metinle eşleşmiyor');
  const normalized = (text: string) => text.normalize('NFC').replace(/\s+/gu, '');
  let lastEnd = 0;
  for (let i = 0; i < words.length; i++) {
    const w = words[i];
    if (normalized(w.text) !== normalized(original[i]) || !Number.isFinite(w.start) || !Number.isFinite(w.end) || w.start < lastEnd - 0.02 || w.end <= w.start || w.end > duration + 0.15) {
      throw new Error('Altyazı zamanlaması doğrulanamadı');
    }
    lastEnd = w.end;
  }
  const cues: SubtitleCue[] = [];
  let start = 0;
  while (start < original.length) {
    let end = start;
    let length = original[start].length;
    while (end + 1 < original.length && end - start < 6 && length + original[end + 1].length + 1 <= 54 && words[end + 1].end - words[start].start <= 3.5 && !/[.!?؟]$/u.test(original[end])) {
      end++;
      length += original[end].length + 1;
    }
    cues.push({ text: original.slice(start, end + 1).join(' '), start: words[start].start, end: Math.min(duration, words[end].end) });
    start = end + 1;
  }
  return cues;
}

export async function alignSubtitles(audio: Buffer, script: string, apiKey: string, duration: number) {
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(audio)], { type: 'audio/mpeg' }), 'narration.mp3');
  form.append('text', script);
  const res = await fetch('https://api.elevenlabs.io/v1/forced-alignment', {
    method: 'POST', headers: { 'xi-api-key': apiKey }, body: form, signal: AbortSignal.timeout(60000),
  });
  if (!res.ok) throw new Error(`Altyazı hizalama başarısız (${res.status})`);
  const data = await res.json();
  if (!Array.isArray(data.words)) throw new Error('Altyazı zamanlaması eksik');
  return subtitleCues(script, data.words, duration);
}

function assTime(seconds: number) {
  const cs = Math.round(seconds * 100);
  return `${Math.floor(cs / 360000)}:${String(Math.floor(cs / 6000) % 60).padStart(2, '0')}:${String(Math.floor(cs / 100) % 60).padStart(2, '0')}.${String(cs % 100).padStart(2, '0')}`;
}

export function subtitleAss(cues: SubtitleCue[], width: number, height: number) {
  const size = width < height ? 56 : 58;
  // Strip ASS control delimiters so narration cannot inject formatting or commands.
  const escape = (text: string) => text.replace(/\\/g, '＼').replace(/{/g, '｛').replace(/}/g, '｝').replace(/[\r\n]/g, ' ');
  return `[Script Info]\nScriptType: v4.00+\nPlayResX: ${width}\nPlayResY: ${height}\nWrapStyle: 0\n\n[V4+ Styles]\nFormat: Name, Fontname, Fontsize, PrimaryColour, SecondaryColour, OutlineColour, BackColour, Bold, Italic, Underline, StrikeOut, ScaleX, ScaleY, Spacing, Angle, BorderStyle, Outline, Shadow, Alignment, MarginL, MarginR, MarginV, Encoding\nStyle: Default,Montserrat,${size},&H00FFFFFF,&H00FFFFFF,&H00101010,&H80000000,-1,0,0,0,100,100,0,0,1,3,1,2,${Math.round(width * 0.08)},${Math.round(width * 0.08)},${Math.round(height * 0.15)},1\n\n[Events]\nFormat: Layer, Start, End, Style, Name, MarginL, MarginR, MarginV, Effect, Text\n` +
    cues.map(c => `Dialogue: 0,${assTime(c.start)},${assTime(c.end)},Default,,0,0,0,,${escape(c.text)}`).join('\n');
}
