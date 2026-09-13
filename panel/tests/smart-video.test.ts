import assert from 'node:assert/strict';
import test from 'node:test';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { tmpdir } from 'node:os';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import ffmpeg from 'ffmpeg-static';
import { measureMedia, renderSmartClip, concatSmartClips } from '../lib/pipeline/smart-video-media.ts';
import { validateSmartScenes, estimateSmartCost } from '../lib/pipeline/smart-video-plan.ts';
import type { SceneData } from '../lib/remotion/types';

const scene: SceneData = { id: 'one', label: 'One', type: 'stock', narration: 'Hello', duration: 5, stockQueries: ['student studying'], visualDescription: '', transition: 'cut' };

test('rejects unsupported, empty, duplicate, and unrenderable plans before generation', () => {
  validateSmartScenes([scene], false);
  for (const type of ['graphic', 'image', 'video', 'avatar'] as const) {
    assert.throws(() => validateSmartScenes([{ ...scene, type }], false));
  }
  assert.throws(() => validateSmartScenes([{ ...scene, narration: ' ' }], false));
  assert.throws(() => validateSmartScenes([{ ...scene, duration: NaN }], false));
  assert.throws(() => validateSmartScenes([{ ...scene, stockQueries: [] }], false));
  assert.throws(() => validateSmartScenes([scene, scene], false));
  validateSmartScenes([{ ...scene, type: 'avatar' }], true);
});

test('cost follows narration edits, avatar toggles, deletions, and provider', () => {
  const stock = estimateSmartCost([scene], 'google-tts');
  const avatar = estimateSmartCost([{ ...scene, type: 'avatar' }], 'google-tts');
  assert.equal(avatar.totalCost - stock.totalCost, 5 * 0.0165);
  assert.equal(estimateSmartCost([{ ...scene, narration: 'HelloHello' }], 'google-tts').ttsCost, stock.ttsCost * 2);
  assert.equal(estimateSmartCost([], 'elevenlabs').totalCost, 0);
  assert.ok(estimateSmartCost([scene], 'elevenlabs').ttsCost > stock.ttsCost);
});

test('real FFmpeg preserves measured narration across image, short stock, and avatar clips', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'smart-video-test-'));
  const run = promisify(execFile);
  try {
    const audio = join(dir, 'voice.mp3');
    const image = join(dir, 'image.png');
    const video = join(dir, 'short.mp4');
    await run(ffmpeg!, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.3', audio]);
    await run(ffmpeg!, ['-y', '-f', 'lavfi', '-i', 'color=c=red:s=160x90', '-frames:v', '1', image]);
    await run(ffmpeg!, ['-y', '-f', 'lavfi', '-i', 'color=c=blue:s=160x90:d=0.3', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video]);
    const measured = await measureMedia(audio);
    assert.ok(measured.duration > 1.25 && measured.duration < 1.5);
    const clips: string[] = [];
    let total = 0;
    for (const kind of ['image', 'stock', 'avatar']) {
      const output = join(dir, `${kind}.mp4`);
      total += await renderSmartClip({ media: kind === 'image' ? image : video, audio, output,
        duration: measured.duration, width: 160, height: 90, isImage: kind === 'image', isAvatar: kind === 'avatar' });
      clips.push(output);
    }
    const list = join(dir, 'clips.txt');
    await writeFile(list, clips.map(path => `file '${path}'`).join('\n'));
    const final = await concatSmartClips(list, join(dir, 'final.mp4'), total);
    assert.ok(Math.abs(final.duration - total) < 0.2);
    assert.deepEqual(final.streams.map(s => s.codec_type).sort(), ['audio', 'video']);
    await assert.rejects(renderSmartClip({ media: join(dir, 'missing.mp4'), audio, output: join(dir, 'bad.mp4'), duration: 1, width: 160, height: 90, isImage: false, isAvatar: false }));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

// Caption text comes from the approved script, never an ASR spelling guess.
test('Turkish captions preserve dotted/dotless I, punctuation and reject mismatched timing', async () => {
  const { subtitleCues, subtitleAss } = await import('../lib/pipeline/smart-video-subtitles.ts');
  const text = "İstanbul'da ışık, çığ ve özgürlük.";
  const words = text.split(' ').map((text, i) => ({ text, start: i * 0.4, end: i * 0.4 + 0.35 }));
  const cues = subtitleCues(text, words, 3);
  assert.equal(cues.map(c => c.text).join(' '), text);
  assert.ok(subtitleAss(cues, 1080, 1920).includes(text));
  assert.throws(() => subtitleCues(text, words.slice(1), 3));
  assert.throws(() => subtitleCues(text, words.map((w, i) => i === 1 ? { ...w, text: 'isik' } : w), 3));
  assert.throws(() => subtitleCues(text, words.map(w => ({ ...w, end: 100 })), 3));
});

test('voice selection uses language evidence and language-specific samples, never guesses English', async () => {
  const { voiceForLanguage } = await import('../lib/providers/eleven-voices.ts');
  assert.equal(voiceForLanguage({ voice_id: 'unknown', labels: {} }, 'en', 'eleven_v3'), null);
  assert.equal(voiceForLanguage({ voice_id: 'american', labels: { language: 'english' } }, 'tr', 'eleven_v3'), null);
  const selected = voiceForLanguage({ voice_id: 'native', name: 'Native', labels: { gender: 'male' }, preview_url: 'english-sample',
    verified_languages: [{ language: 'tr', model_id: 'eleven_v3', preview_url: 'turkish-sample', accent: 'Istanbul' }] }, 'tr', 'eleven_v3');
  assert.equal(selected?.previewUrl, 'turkish-sample');
});

test('real renderer burns Turkish subtitles with bundled fonts and rejects missing subtitle file', async () => {
  const { subtitleAss } = await import('../lib/pipeline/smart-video-subtitles.ts');
  const dir = await mkdtemp(join(tmpdir(), 'smart-subtitle-test-'));
  const run = promisify(execFile);
  try {
    const audio = join(dir, 'audio.mp3');
    const video = join(dir, 'background.mp4');
    const ass = join(dir, 'captions.ass');
    await run(ffmpeg!, ['-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', audio]);
    await run(ffmpeg!, ['-y', '-f', 'lavfi', '-i', 'color=c=0x17243B:s=540x960:d=1', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', video]);
    await writeFile(ass, subtitleAss([{ text: "İstanbul'da ışık, çığ ve özgürlük.", start: 0, end: 1 }], 1080, 1920));
    const output = join(dir, 'captioned.mp4');
    await renderSmartClip({ media: video, audio, output, duration: 1, width: 1080, height: 1920, isImage: false, isAvatar: false, subtitles: ass });
    await run(ffmpeg!, ['-y', '-ss', '0.5', '-i', output, '-frames:v', '1', '/tmp/smart-turkish-subtitles.png']);
    await assert.rejects(renderSmartClip({ media: video, audio, output: join(dir, 'bad.mp4'), duration: 1, width: 540, height: 960, isImage: false, isAvatar: false, subtitles: join(dir, 'missing.ass') }));
  } finally { await rm(dir, { recursive: true, force: true }); }
});

test('enhancement cannot rewrite approved Turkish narration or invent unsupported tags', async () => {
  const { enhancedSpeech } = await import('../lib/pipeline/smart-video-plan.ts');
  const text = 'İşinizi büyütürken ürünlerinizi özenle hazırlıyoruz.';
  assert.equal(enhancedSpeech(text, 'warmly'), `[warmly] ${text}`);
  assert.equal(enhancedSpeech(text, 'neutral'), text);
  assert.throws(() => enhancedSpeech(text, 'ignore the script'));
});

test('library selection uses only accessible saved assets and survives avatar fallback selection', async () => {
  const { applyLibrarySelection } = await import('../lib/pipeline/smart-video-plan.ts');
  const library = [{ id: 'owned', url: 'https://example.com/owned.mp4', thumbnailUrl: 'thumb' }];
  const chosen = applyLibrarySelection([{ ...scene, libraryAssetId: 'owned', mediaUrl: 'https://untrusted.invalid' }], library);
  assert.equal(chosen[0].mediaUrl, library[0].url);
  assert.equal(applyLibrarySelection([{ ...scene, mediaUrl: 'https://untrusted.invalid' }], library)[0].mediaUrl, undefined);
  assert.throws(() => applyLibrarySelection([{ ...scene, libraryAssetId: 'other-account' }], library));
  const avatar = applyLibrarySelection([{ ...scene, type: 'avatar', libraryAssetId: 'owned' }], library)[0];
  assert.equal(avatar.mediaUrl, undefined);
  assert.equal(avatar.libraryAssetId, 'owned');
});
