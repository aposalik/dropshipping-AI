import { NextRequest, NextResponse, after } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';
import { createTTSProvider } from '@/lib/providers/tts-provider';
import { createAvatarProvider } from '@/lib/providers/avatar-provider';
import { resolveSceneAssets, estimatePipelineCost, type StockAttribution } from '@/lib/pipeline/asset-resolver';
import type { SceneData } from '@/lib/remotion/types';

export const maxDuration = 300;

// ── DB-backed job store ──────────────────────────────────────────────────────

interface SmartVideoJob {
  id: string;
  status: string;
  progress: number;
  scenePlan?: any;
  costEstimate?: any;
  videoUrl?: string;
  error?: string;
  steps: Array<{ step: string; status: string; detail?: string }>;
}

async function getJob(jobId: string): Promise<SmartVideoJob | null> {
  const row = await execute(
    'SELECT payload FROM smart_video_jobs WHERE job_id = ?',
    [jobId]
  );
  if (!row.rows.length) return null;
  try {
    return JSON.parse(row.rows[0]['payload'] as string);
  } catch {
    return null;
  }
}

async function saveJob(job: SmartVideoJob): Promise<void> {
  await execute(
    `INSERT OR REPLACE INTO smart_video_jobs (job_id, status, payload, updated_at)
     VALUES (?, ?, ?, datetime('now'))`,
    [job.id, job.status, JSON.stringify(job)]
  );
}

// ── POST /api/preplarge/generate-smart-video ─────────────────────────────────

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const { action = 'estimate' } = body;

  if (action === 'estimate') return handleEstimate(body);
  if (action === 'generate') return handleGenerate(body);

  return NextResponse.json({ error: 'Unknown action. Use "estimate" or "generate".' }, { status: 400 });
}

// ── GET — poll job status ────────────────────────────────────────────────────

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const jobId = searchParams.get('job_id');

  if (!jobId) return NextResponse.json({ error: 'job_id required' }, { status: 400 });

  // ?job_id=xxx&attributions=true → return stock attributions
  if (searchParams.get('attributions') === 'true') {
    const rows = await execute('SELECT * FROM stock_usage WHERE job_id = ?', [jobId]);
    return NextResponse.json({ jobId, attributions: rows.rows });
  }

  const job = await getJob(jobId);
  if (!job) return NextResponse.json({ error: 'Job not found' }, { status: 404 });

  return NextResponse.json(job);
}

// ── Step 1: Estimate ─────────────────────────────────────────────────────────

async function handleEstimate(body: any) {
  const {
    prompt,
    format = '9:16',
    duration = 30,
    language = 'tr',
    useAvatar = false,
    avatarUrl,
    mediaUrls = [],
    libraryUrls = [],
    ttsProvider = 'google-tts',
  } = body;

  if (!prompt?.trim()) {
    return NextResponse.json({ error: 'Prompt gerekli' }, { status: 400 });
  }

  const settings = await getSettings();
  const apiKey = settings['claude_api_key'];
  if (!apiKey) {
    return NextResponse.json({ error: 'Claude API key not set' }, { status: 400 });
  }

  const scenePlan = await planScenes(settings, {
    prompt, format, duration, language, useAvatar, avatarUrl, mediaUrls, libraryUrls,
  });

  if (!scenePlan?.scenes?.length) {
    return NextResponse.json({ error: 'Scene planning failed' }, { status: 500 });
  }

  const scenes: SceneData[] = scenePlan.scenes.map((s: any, i: number) => ({
    id: `scene-${i}`,
    type: s.type || 'stock',
    label: s.label,
    duration: s.duration,
    narration: s.narration || s.narrationTR || '',
    visualDescription: s.visualDescription || s.description || '',
    transition: s.transition || 'crossDissolve',
    stockQueries: s.stockQueries || [],
    imagePrompt: s.imagePrompt,
    videoPrompt: s.videoPrompt,
    graphicData: s.graphicData,
  }));

  const costEstimate = estimatePipelineCost(scenes, useAvatar);

  const ttsRates: Record<string, number> = { 'google-tts': 0.016, 'elevenlabs': 0.30 };
  const ttsRate = ttsRates[ttsProvider] || 0.016;
  const totalChars = scenes.reduce((sum, s) => sum + (s.narration?.length || 0), 0);
  costEstimate.ttsCost = (totalChars / 1000) * ttsRate;
  costEstimate.totalCost = costEstimate.stockCost + costEstimate.ttsCost + costEstimate.avatarCost + costEstimate.aiImageCost;

  return NextResponse.json({
    scenePlan: { scenes, totalDuration: scenePlan.totalDuration, musicSuggestion: scenePlan.musicSuggestion },
    costEstimate,
    ttsProvider,
    language,
    format,
    useAvatar,
  });
}

// ── Step 2: Generate ─────────────────────────────────────────────────────────

async function handleGenerate(body: any) {
  const {
    scenes: scenesInput,
    format = '9:16',
    language = 'tr',
    useAvatar = false,
    avatarUrl,
    ttsProvider = 'google-tts',
    voiceGender = 'male',
    voiceId,
  } = body;

  if (!scenesInput?.length) {
    return NextResponse.json({ error: 'scenes[] required (from estimate step)' }, { status: 400 });
  }

  const settings = await getSettings();

  const jobId = `sv-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
  const job: SmartVideoJob = {
    id: jobId,
    status: 'resolving_assets',
    progress: 0,
    steps: [],
  };
  await saveJob(job);

  after(async () => {
    try {
      await runPipeline(job, scenesInput, settings, { format, language, useAvatar, avatarUrl, ttsProvider, voiceGender, voiceId });
    } catch (err: any) {
      job.status = 'failed';
      job.error = err.message;
      await saveJob(job);
    }
  });

  return NextResponse.json(job);
}

// ── Helpers ──────────────────────────────────────────────────────────────────

async function uploadAudioToCloudinary(settings: Record<string, string>, audioBuffer: Buffer): Promise<string> {
  const cloudName = settings['cloudinary_cloud_name'];
  const cloudKey = settings['cloudinary_api_key'];
  const cloudSecret = settings['cloudinary_api_secret'];
  if (!cloudName || !cloudKey || !cloudSecret) throw new Error('Cloudinary not configured');

  const { createHash } = await import('crypto');
  const timestamp = Math.round(Date.now() / 1000);
  const folder = 'preplarge/temp-audio';
  const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
  const signature = createHash('sha1').update(paramsToSign + cloudSecret).digest('hex');

  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(audioBuffer)], { type: 'audio/mpeg' }), 'tts.mp3');
  fd.append('timestamp', String(timestamp));
  fd.append('signature', signature);
  fd.append('api_key', cloudKey);
  fd.append('folder', folder);
  fd.append('resource_type', 'video');

  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/video/upload`, { method: 'POST', body: fd });
  const data = await res.json() as any;
  if (!data.secure_url) throw new Error('Audio upload to Cloudinary failed');
  return data.secure_url;
}

// ── Pipeline ─────────────────────────────────────────────────────────────────

async function runPipeline(
  job: SmartVideoJob,
  scenes: SceneData[],
  settings: Record<string, string>,
  opts: { format: string; language: string; useAvatar: boolean; avatarUrl?: string; ttsProvider: string; voiceGender: string; voiceId?: string }
) {
  // Step 1: Resolve stock assets
  job.status = 'resolving_assets';
  job.steps.push({ step: 'resolve_assets', status: 'running' });
  job.progress = 10;
  await saveJob(job);

  const resolved = await resolveSceneAssets(scenes, {
    settings,
    format: opts.format as '9:16' | '16:9',
  });

  for (const r of resolved) {
    const scene = scenes.find(s => s.id === r.sceneId);
    if (scene) {
      scene.mediaUrl = r.mediaUrl;
      scene.thumbnailUrl = r.thumbnailUrl;
    }
  }

  // Log stock attributions to DB
  const attributions = resolved.filter(r => r.attribution);
  for (const r of attributions) {
    const a = r.attribution!;
    await execute(
      `INSERT INTO stock_usage (job_id, scene_id, provider, asset_type, asset_id, asset_url, author, license)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
      [job.id, r.sceneId, a.provider, a.assetType, a.assetId, a.assetUrl, a.author, a.license]
    );
  }

  job.steps[job.steps.length - 1].status = 'done';
  job.steps[job.steps.length - 1].detail = `${resolved.filter(r => r.source === 'stock-video').length} stock videos, ${resolved.filter(r => r.source === 'stock-image').length} stock images`;
  job.progress = 30;
  await saveJob(job);

  // Step 2: Generate TTS
  // Avatar mode: per-scene TTS (each clip gets its own audio)
  // Non-avatar mode: single continuous TTS (overlaid on the whole video)
  job.status = 'generating_tts';
  job.steps.push({ step: 'generate_tts', status: 'running' });
  await saveJob(job);

  let ttsResult: { audioBase64: string; wordTimings: any[]; totalDurationMs: number } | null = null;
  const perSceneAudio = new Map<string, { audio: Buffer; durationSec: number }>();
  const narrations = scenes.map(s => s.narration).filter(Boolean);

  // Voice resolution — shared across Step 2 and Step 3 fallback
  const isGoogleVoice = opts.voiceId?.startsWith('google:');
  const effectiveTtsProvider = isGoogleVoice ? 'google-tts' : opts.ttsProvider;
  const effectiveVoiceId = isGoogleVoice ? opts.voiceId!.slice(7) : opts.voiceId;

  const providersToTry = [effectiveTtsProvider];
  if (effectiveTtsProvider === 'google-tts' && settings['elevenlabs_api_key']) {
    providersToTry.push('elevenlabs');
  } else if (effectiveTtsProvider === 'elevenlabs' && settings['google_cloud_tts_api_key']) {
    providersToTry.push('google-tts');
  }

  const ttsOptsBase = {
    language: opts.language,
    voiceGender: opts.voiceGender as 'male' | 'female',
  };

  if (narrations.length > 0) {

    if (opts.useAvatar) {
      // Per-scene TTS: generate audio for each non-avatar scene individually
      // Avatar scenes get their own TTS in Step 3 (sent to HeyGen for lip sync)
      let totalChars = 0;
      let ttsProviderId = opts.ttsProvider;

      for (const scene of scenes) {
        if (scene.type === 'avatar' || !scene.narration?.trim()) continue;
        for (const providerId of providersToTry) {
          try {
            const provider = createTTSProvider(providerId, settings);
            const voiceForProvider = providerId === effectiveTtsProvider ? effectiveVoiceId : undefined;
            const result = await provider.generateSpeech(scene.narration, { ...ttsOptsBase, voice: voiceForProvider });
            perSceneAudio.set(scene.id, { audio: result.audio, durationSec: result.durationMs / 1000 });
            totalChars += scene.narration.length;
            ttsProviderId = providerId;
            break;
          } catch (e: any) {
            if (providerId === providersToTry[providersToTry.length - 1]) {
              console.error(`[smart-video] Per-scene TTS failed for ${scene.id}:`, e.message);
            }
          }
        }
      }

      job.steps[job.steps.length - 1].status = 'done';
      job.steps[job.steps.length - 1].detail = `${totalChars} chars, ${perSceneAudio.size} scenes via ${ttsProviderId}`;
    } else {
      // Single continuous TTS for all narrations
      const fullText = narrations.join(' ');
      for (const providerId of providersToTry) {
        try {
          const provider = createTTSProvider(providerId, settings);
          const voiceForProvider = providerId === effectiveTtsProvider ? effectiveVoiceId : undefined;
          const result = await provider.generateSpeech(fullText, { ...ttsOptsBase, voice: voiceForProvider });

          ttsResult = {
            audioBase64: result.audio.toString('base64'),
            wordTimings: result.wordTimings,
            totalDurationMs: result.durationMs,
          };

          const usedFallback = providerId !== opts.ttsProvider;
          job.steps[job.steps.length - 1].status = 'done';
          job.steps[job.steps.length - 1].detail = `${fullText.length} chars, ${Math.round(result.durationMs / 1000)}s via ${providerId}${usedFallback ? ' (fallback)' : ''}`;
          break;
        } catch (e: any) {
          if (providerId === providersToTry[providersToTry.length - 1]) {
            job.steps[job.steps.length - 1].status = 'failed';
            job.steps[job.steps.length - 1].detail = e.message;
          }
        }
      }
    }
  } else {
    job.steps[job.steps.length - 1].status = 'skipped';
  }

  job.progress = 50;
  await saveJob(job);

  // Step 3: Generate avatar clips (if avatar mode, with fallback to stock)
  if (opts.useAvatar && opts.avatarUrl) {
    job.status = 'generating_avatar';
    job.steps.push({ step: 'generate_avatar', status: 'running' });

    const avatarProvider = createAvatarProvider(settings) as any;
    const avatarScenes = scenes.filter(s => s.type === 'avatar');

    if (avatarProvider && avatarScenes.length > 0) {
      let generated = 0;
      let fallbacks = 0;
      let lastError = '';
      const aspect = opts.format === '9:16' ? '9:16' as const : '16:9' as const;

      for (const scene of avatarScenes) {
        try {
          if (!scene.narration?.trim()) throw new Error('No narration for avatar scene');

          job.steps[job.steps.length - 1].detail = `[${scene.id}] TTS üretiliyor...`;
          await saveJob(job);

          let sceneTts: { audio: Buffer; durationMs: number } | null = null;
          for (const providerId of providersToTry) {
            try {
              const provider = createTTSProvider(providerId, settings);
              const voiceForProvider = providerId === effectiveTtsProvider ? effectiveVoiceId : undefined;
              sceneTts = await provider.generateSpeech(scene.narration, {
                ...ttsOptsBase,
                voice: voiceForProvider,
              });
              break;
            } catch (ttsErr: any) {
              console.error(`[avatar] TTS via ${providerId} failed for ${scene.id}:`, ttsErr.message);
            }
          }
          if (!sceneTts) throw new Error(`TTS failed on all providers (${providersToTry.join(', ')})`);

          job.steps[job.steps.length - 1].detail = `[${scene.id}] Ses Cloudinary'ye yükleniyor...`;
          await saveJob(job);

          const audioUrl = await uploadAudioToCloudinary(settings, sceneTts.audio);

          job.steps[job.steps.length - 1].detail = `[${scene.id}] HeyGen'e gönderiliyor...`;
          await saveJob(job);

          const submitRes = await avatarProvider.generateTalkingPhoto(
            opts.avatarUrl,
            audioUrl,
            aspect,
          );

          job.steps[job.steps.length - 1].detail = `[${scene.id}] HeyGen işliyor (video: ${submitRes.videoId})...`;
          await saveJob(job);

          let pollStatus = 'processing';
          let attempts = 0;
          let pollError = '';
          while (pollStatus !== 'completed' && pollStatus !== 'failed' && attempts < 12) {
            await new Promise(r => setTimeout(r, 8000));
            const poll = await avatarProvider.pollTalkingPhoto(submitRes.videoId);
            pollStatus = poll.status;
            pollError = poll.error || '';
            if (poll.videoUrl) {
              scene.mediaUrl = poll.videoUrl;
              generated++;
              break;
            }
            attempts++;
          }

          if (pollStatus === 'failed') throw new Error(`HeyGen failed: ${pollError || 'unknown reason'}`);
          if (!scene.mediaUrl || scene.mediaUrl === '') throw new Error('Avatar generation timed out (96s)');
        } catch (e: any) {
          lastError = e.message;
          console.error(`[avatar] Scene ${scene.id} failed:`, e.message);
          scene.type = 'stock' as any;
          fallbacks++;
        }
      }

      if (fallbacks > 0) {
        const fallbackScenes = scenes.filter(s => s.type === 'stock' && !s.mediaUrl);
        for (const fs of fallbackScenes) {
          if (!fs.stockQueries?.length) {
            fs.stockQueries = [(fs.visualDescription || fs.narration || 'business').split(/\s+/).slice(0, 4).join(' ')];
          }
        }
        if (fallbackScenes.length > 0) {
          const resolved = await resolveSceneAssets(fallbackScenes, {
            settings,
            format: opts.format as '9:16' | '16:9',
          });
          for (const r of resolved) {
            const scene = scenes.find(s => s.id === r.sceneId);
            if (scene) {
              scene.mediaUrl = r.mediaUrl;
              scene.thumbnailUrl = r.thumbnailUrl;
            }
          }
        }
      }

      // Generate TTS for avatar scenes that fell back to stock
      if (fallbacks > 0) {
        for (const scene of scenes) {
          if (scene.type !== 'stock' || perSceneAudio.has(scene.id) || !scene.narration?.trim()) continue;
          for (const providerId of providersToTry) {
            try {
              const provider = createTTSProvider(providerId, settings);
              const voiceForProvider = providerId === effectiveTtsProvider ? effectiveVoiceId : undefined;
              const result = await provider.generateSpeech(scene.narration, { ...ttsOptsBase, voice: voiceForProvider });
              perSceneAudio.set(scene.id, { audio: result.audio, durationSec: result.durationMs / 1000 });
              break;
            } catch {}
          }
        }
      }

      job.steps[job.steps.length - 1].status = 'done';
      job.steps[job.steps.length - 1].detail = `${generated} avatar clips${fallbacks > 0 ? `, ${fallbacks} fell back to stock${lastError ? ` (${lastError})` : ''}` : ''}`;
    } else {
      job.steps[job.steps.length - 1].status = 'skipped';
      job.steps[job.steps.length - 1].detail = avatarProvider ? 'No avatar scenes in plan' : 'HeyGen API key not configured';
    }

    job.progress = 65;
    await saveJob(job);
  }

  // Step 4: Compose video with ffmpeg
  job.status = 'rendering';
  job.steps.push({ step: 'render', status: 'running', detail: 'Sahneler indiriliyor...' });
  job.progress = 70;
  await saveJob(job);

  const vWidth = opts.format === '9:16' ? 1080 : 1920;
  const vHeight = opts.format === '9:16' ? 1920 : 1080;

  try {
    const { join } = await import('path');
    const { tmpdir } = await import('os');
    const { mkdtemp, writeFile, readFile, unlink, rm } = await import('fs/promises');
    const { execFileSync } = await import('child_process');

    let ffmpegBin = 'ffmpeg';
    try {
      const mod = await import('ffmpeg-static');
      const bin = (mod as any).default || mod;
      if (bin && typeof bin === 'string') {
        const { access } = await import('fs/promises');
        await access(bin);
        ffmpegBin = bin;
      }
    } catch {}

    const workDir = await mkdtemp(join(tmpdir(), 'smart-video-'));
    const clipPaths: string[] = [];

    const hasAvatarAudio = opts.useAvatar && scenes.some(s => s.type === 'avatar');

    for (let i = 0; i < scenes.length; i++) {
      const scene = scenes[i];
      if (!scene.mediaUrl) continue;

      try {
        const mediaRes = await fetch(scene.mediaUrl);
        if (!mediaRes.ok) continue;
        const buf = Buffer.from(await mediaRes.arrayBuffer());
        const ext = scene.mediaUrl.match(/\.(mp4|webm|mov|jpg|jpeg|png|webp)/i)?.[1] || 'mp4';
        const rawPath = join(workDir, `raw-${i}.${ext}`);
        await writeFile(rawPath, buf);

        const clipPath = join(workDir, `clip-${i}.mp4`);
        const isImage = /^(jpg|jpeg|png|webp)$/i.test(ext);
        const scaleFilter = `scale=${vWidth}:${vHeight}:force_original_aspect_ratio=increase,crop=${vWidth}:${vHeight},setsar=1`;
        const isAvatarClip = scene.type === 'avatar' && hasAvatarAudio;

        // Uniform audio format for ALL clips: stereo 44100Hz AAC 128k
        // This is CRITICAL — concat demuxer requires identical codec params
        // or audio gets garbled/overlapped between clips.
        const audioNorm = 'aresample=44100,aformat=channel_layouts=stereo';

        if (isImage && perSceneAudio.has(scene.id)) {
          const sceneAudioData = perSceneAudio.get(scene.id)!;
          const sceneAudioPath = join(workDir, `scene-audio-${i}.mp3`);
          await writeFile(sceneAudioPath, sceneAudioData.audio);
          const clipDur = Math.max(sceneAudioData.durationSec, scene.duration);
          execFileSync(ffmpegBin, [
            '-y', '-loop', '1', '-i', rawPath,
            '-i', sceneAudioPath,
            '-t', String(clipDur),
            '-vf', scaleFilter, '-af', audioNorm,
            '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '128k',
            '-map', '0:v:0', '-map', '1:a:0',
            '-r', '30', clipPath,
          ], { timeout: 30_000 });
        } else if (isImage) {
          execFileSync(ffmpegBin, [
            '-y', '-loop', '1', '-i', rawPath,
            '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
            '-t', String(scene.duration),
            '-vf', scaleFilter,
            '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '128k',
            '-r', '30', '-shortest', clipPath,
          ], { timeout: 30_000 });
        } else if (isAvatarClip) {
          execFileSync(ffmpegBin, [
            '-y', '-i', rawPath,
            '-vf', scaleFilter, '-af', audioNorm,
            '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '128k',
            '-r', '30', clipPath,
          ], { timeout: 30_000 });
        } else if (perSceneAudio.has(scene.id)) {
          const sceneAudioData = perSceneAudio.get(scene.id)!;
          const sceneAudioPath = join(workDir, `scene-audio-${i}.mp3`);
          await writeFile(sceneAudioPath, sceneAudioData.audio);
          const clipDur = Math.max(sceneAudioData.durationSec, scene.duration);
          execFileSync(ffmpegBin, [
            '-y', '-stream_loop', '-1', '-i', rawPath,
            '-i', sceneAudioPath,
            '-t', String(clipDur),
            '-vf', scaleFilter, '-af', audioNorm,
            '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '128k',
            '-map', '0:v:0', '-map', '1:a:0',
            '-r', '30', clipPath,
          ], { timeout: 30_000 });
        } else {
          execFileSync(ffmpegBin, [
            '-y', '-i', rawPath,
            '-f', 'lavfi', '-i', 'anullsrc=r=44100:cl=stereo',
            '-t', String(scene.duration),
            '-vf', scaleFilter,
            '-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p',
            '-c:a', 'aac', '-ar', '44100', '-ac', '2', '-b:a', '128k',
            '-r', '30', '-shortest', clipPath,
          ], { timeout: 30_000 });
        }

        clipPaths.push(clipPath);
      } catch {
        // skip scenes that fail to process
      }
    }

    if (clipPaths.length === 0) throw new Error('Hiçbir sahne klip olarak işlenemedi');

    job.steps[job.steps.length - 1].detail = `${clipPaths.length} klip birleştiriliyor...`;
    job.progress = 80;
    await saveJob(job);

    const concatFile = join(workDir, 'concat.txt');
    await writeFile(concatFile, clipPaths.map(p => `file '${p}'`).join('\n'));

    const concatPath = join(workDir, 'concat.mp4');
    execFileSync(ffmpegBin, [
      '-y', '-f', 'concat', '-safe', '0', '-i', concatFile,
      '-c', 'copy',
      concatPath,
    ], { timeout: 120_000 });

    let outputPath = concatPath;

    if (hasAvatarAudio) {
      // Avatar mode: clips already carry their own audio (HeyGen lip-synced + silent B-roll).
      // No full narration overlay — avatar audio IS the narration.
      job.steps[job.steps.length - 1].detail = 'Avatar ses birleştiriliyor...';
      job.progress = 85;
      await saveJob(job);
    } else if (ttsResult) {
      // Stock-only mode: overlay full narration TTS on the video.
      job.steps[job.steps.length - 1].detail = 'Seslendirme ekleniyor...';
      job.progress = 85;
      await saveJob(job);

      const audioPath = join(workDir, 'audio.mp3');
      await writeFile(audioPath, Buffer.from(ttsResult.audioBase64, 'base64'));

      const ttsDurationSec = Math.ceil(ttsResult.totalDurationMs / 1000);

      outputPath = join(workDir, 'output.mp4');
      execFileSync(ffmpegBin, [
        '-y',
        '-stream_loop', '-1', '-i', concatPath,
        '-i', audioPath,
        '-t', String(ttsDurationSec),
        '-c:v', 'libx264', '-preset', 'ultrafast', '-crf', '23',
        '-pix_fmt', 'yuv420p',
        '-c:a', 'aac', '-b:a', '128k',
        '-map', '0:v:0', '-map', '1:a:0',
        outputPath,
      ], { timeout: 120_000 });
    }

    job.steps[job.steps.length - 1].detail = 'Cloudinary\'ye yükleniyor...';
    job.progress = 90;
    await saveJob(job);

    const cloudName = settings['cloudinary_cloud_name'];
    const cloudKey = settings['cloudinary_api_key'];
    const cloudSecret = settings['cloudinary_api_secret'];
    let videoUrl = '';

    if (cloudName && cloudKey && cloudSecret) {
      const { createHash } = await import('crypto');
      const timestamp = Math.round(Date.now() / 1000);
      const folder = 'preplarge/smart-video';
      const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
      const signature = createHash('sha1').update(paramsToSign + cloudSecret).digest('hex');
      const videoBuffer = await readFile(outputPath);

      const fd = new FormData();
      fd.append('file', new Blob([new Uint8Array(videoBuffer)], { type: 'video/mp4' }), 'smart-video.mp4');
      fd.append('timestamp', String(timestamp));
      fd.append('signature', signature);
      fd.append('api_key', cloudKey);
      fd.append('folder', folder);
      fd.append('resource_type', 'video');

      const upRes = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/video/upload`, { method: 'POST', body: fd });
      const upData = await upRes.json() as any;
      if (upData.secure_url) videoUrl = upData.secure_url;
    }

    await rm(workDir, { recursive: true, force: true }).catch(() => {});

    if (!videoUrl) throw new Error('Cloudinary yükleme başarısız');

    job.steps[job.steps.length - 1].status = 'done';
    job.steps[job.steps.length - 1].detail = `${clipPaths.length} sahne birleştirildi`;
    job.videoUrl = videoUrl;
    job.progress = 95;
  } catch (e: any) {
    console.error('[smart-video] Render failed:', e.message, e.stderr?.toString?.()?.slice(0, 500) || '');
    job.steps[job.steps.length - 1].status = 'failed';
    job.steps[job.steps.length - 1].detail = e.message;
    job.error = `Render hatası: ${e.message}`;
    job.progress = 90;
  }

  // Final
  const projectData = {
    scenes,
    totalDuration: scenes.reduce((sum, s) => sum + s.duration, 0),
    fps: 30,
    width: vWidth,
    height: vHeight,
    wordTimings: ttsResult?.wordTimings,
  };
  job.scenePlan = { scenes, projectData };
  job.costEstimate = estimatePipelineCost(scenes, opts.useAvatar);
  job.status = job.videoUrl ? 'completed' : 'failed';
  if (!job.videoUrl && !job.error) job.error = 'Video oluşturulamadı';
  job.progress = 100;
  await saveJob(job);
}

// ── Internal scene planner ───────────────────────────────────────────────────

async function planScenes(
  settings: Record<string, string>,
  opts: {
    prompt: string;
    format: string;
    duration: number;
    language: string;
    useAvatar: boolean;
    avatarUrl?: string;
    mediaUrls: string[];
    libraryUrls: string[];
  }
) {
  const apiKey = settings['claude_api_key'];
  if (!apiKey) throw new Error('Claude API key not set');

  const langLabel = opts.language === 'tr' ? 'Türkçe' : 'English';
  const formatLabel = opts.format === '9:16' ? 'Dikey (9:16)' : 'Yatay (16:9)';
  const targetDuration = Math.min(Math.max(opts.duration, 10), 60);

  const avatarInstruction = opts.useAvatar
    ? `4. "avatar" — Sunucu konuşma (~$0.0165/sn). KULLAN.
   - İLK sahne MUTLAKA "avatar" olmalı (sunucu kendini tanıtır, konuya giriş yapar).
   - Toplam sahnelerin ~%40'ı "avatar" olmalı.
   - Avatar sahneleri arasında stock sahneler koy (izleyici sıkılmasın).
   - Avatar sahnelerinde narration KISA ve NET olmalı (sahne süresi × 1.5 kelime).`
    : `4. "avatar" — KULLANMA.`;

  const systemPrompt = `Sen profesyonel bir video yapımcısısın. Maliyet-verimli videolar planlıyorsun.
Tüm metin ${langLabel} olmalı.

KULLANICI İSTEĞİ: ${opts.prompt}
VİDEO FORMATI: ${formatLabel}
HEDEF SÜRE: ${targetDuration} saniye

Sahne tipleri (maliyet sırasıyla):
1. "stock" — Stok video (ÜCRETSİZ, TERCİH ET).
2. "graphic" — Metin/istatistik animasyonu (ÜCRETSİZ)
3. "image" — AI görsel (~$0.003). Sadece stokta bulunamazsa.
${avatarInstruction}
5. "video" — AI video (~$0.08/sn). SON ÇARE, en fazla 1 sahne.

ÖNEMLİ KURALLAR:
- Sahnelerin en az %60'ı "stock" veya "graphic" olmalı.
- Her sahne için ${langLabel} seslendirme metni ZORUNLU.
- Sahne süresi × 2 = maksimum kelime sayısı.
- stockQueries İngilizce olmalı ve DOĞRUDAN seslendirme konusuyla ilgili olmalı.
  YANLIŞLAR: "beautiful temple", "warehouse worker", "city skyline" (genel, alakasız)
  DOĞRULAR: Eğer konu sınav hazırlığıysa → "student studying exam", "online learning platform", "test preparation books"
  Eğer konu yazılımsa → "software developer coding", "programming on laptop"
  Her stockQuery, o sahnenin narration metnindeki KONUYLA BİREBİR eşleşmeli.
- stockQueries dizisinde 3-4 farklı sorgu ver (ilki en spesifik, sonuncusu en genel).

ÇOK ÖNEMLİ — HER SAHNE İÇİN "narration" ALANI DOLU OLMALI:
- narration BOŞ BIRAKILAMAZ. Boş narration = hata.
- Her sahne için doğal, akıcı ${langLabel} seslendirme cümlesi yaz.
- Örnek: "PrepLarge ile ürünlerinizi hızlıca depoya gönderin ve satışa başlayın."

SADECE JSON döndür:
{
  "scenes": [{"label":"Sahne adı","type":"stock","duration":5,"description":"Sahnede ne gösterilecek","visualDescription":"What the scene looks like","stockQueries":["specific query","medium query","general query"],"imagePrompt":"","videoPrompt":"","narration":"Burada seslendirme metni ZORUNLU yazılmalı","transition":"crossDissolve"}],
  "totalDuration": ${targetDuration},
  "musicSuggestion": "müzik önerisi"
}
transition: "cut", "crossDissolve", "fade", "slideLeft", "slideRight"`;

  const userContent: any[] = [];
  if (opts.avatarUrl) {
    userContent.push({ type: 'image', source: { type: 'url', url: opts.avatarUrl } });
  }
  for (const url of opts.libraryUrls) {
    if (url.match(/\.(jpg|jpeg|png|gif|webp|svg)(\?|$)/i)) {
      userContent.push({ type: 'image', source: { type: 'url', url } });
    }
  }
  for (const url of opts.mediaUrls) {
    if (url.match(/\.(jpg|jpeg|png|gif|webp)(\?|$)/i)) {
      userContent.push({ type: 'image', source: { type: 'url', url } });
    }
  }
  userContent.push({ type: 'text', text: systemPrompt });

  const res = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 4096,
      temperature: 0.4,
      messages: [{ role: 'user', content: userContent }],
    }),
  });

  const data = await res.json() as any;
  if (!res.ok || data.error) {
    throw new Error(data.error?.message ?? `Claude API error ${res.status}`);
  }

  await logUsage('claude', 'preplarge-smart-plan', {
    tokensIn: data.usage?.input_tokens ?? 0,
    tokensOut: data.usage?.output_tokens ?? 0,
  });

  const block = data.content?.find((b: any) => b.type === 'text');
  if (!block?.text) throw new Error('Empty response from Claude');

  const text = block.text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
  const plan = JSON.parse(text);

  // Post-validation: fill empty narrations from description
  if (plan.scenes) {
    for (const scene of plan.scenes) {
      if (!scene.narration?.trim() && scene.description?.trim()) {
        scene.narration = scene.description;
      }
    }
  }

  return plan;
}
