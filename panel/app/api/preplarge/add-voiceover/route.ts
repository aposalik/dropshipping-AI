import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';
import { writeFile, unlink, mkdtemp, readFile, rmdir, access } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { execFileSync } from 'child_process';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

export const maxDuration = 60;
export const runtime = 'nodejs';

async function ffmpegPath(): Promise<string> {
  if (ffmpegStatic) {
    try { await access(ffmpegStatic as string); return ffmpegStatic as string; } catch {}
  }
  return 'ffmpeg';
}
async function ffprobePath(): Promise<string> {
  if (ffprobeStatic?.path) {
    try { await access(ffprobeStatic.path); return ffprobeStatic.path; } catch {}
  }
  return 'ffprobe';
}

const DEFAULT_VOICE_ID = 'pNInz6obpgDQGcFmaJgB';

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { videoUrl, narrationTR } = await req.json();
  if (!videoUrl || !narrationTR?.trim()) {
    return NextResponse.json({ error: 'videoUrl and narrationTR required' }, { status: 400 });
  }

  const settings = await getSettings();
  const elevenLabsKey = settings['elevenlabs_api_key'];
  if (!elevenLabsKey) {
    return NextResponse.json({
      error: 'ElevenLabs API key not configured. Add it in Settings → AI API Keys.',
    }, { status: 400 });
  }

  const voiceId = settings['elevenlabs_voice_id']?.trim() || DEFAULT_VOICE_ID;

  const workDir = await mkdtemp(join(tmpdir(), 'voiceover-'));
  const videoPath = join(workDir, 'video.mp4');
  const audioPath = join(workDir, 'audio.mp3');
  const outputPath = join(workDir, 'output.mp4');

  try {
    // 1. Generate Turkish TTS via ElevenLabs
    const ttsRes = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${voiceId}`, {
      method: 'POST',
      headers: {
        'xi-api-key': elevenLabsKey,
        'Content-Type': 'application/json',
        Accept: 'audio/mpeg',
      },
      body: JSON.stringify({
        text: narrationTR,
        model_id: 'eleven_multilingual_v2',
        voice_settings: {
          stability: 0.5,
          similarity_boost: 0.75,
          style: 0.3,
          use_speaker_boost: true,
        },
      }),
    });

    if (!ttsRes.ok) {
      const errText = await ttsRes.text().catch(() => '');
      throw new Error(`ElevenLabs TTS failed (${ttsRes.status}): ${errText.slice(0, 200)}`);
    }

    const audioBuffer = Buffer.from(await ttsRes.arrayBuffer());
    await writeFile(audioPath, audioBuffer);

    // 2. Download video clip
    const videoRes = await fetch(videoUrl);
    if (!videoRes.ok) throw new Error(`Failed to download video clip (${videoRes.status})`);
    const videoBuffer = Buffer.from(await videoRes.arrayBuffer());
    await writeFile(videoPath, videoBuffer);

    // 3. Get durations of both files, speed up audio if it's longer than the video
    const ffmpegBin = await ffmpegPath();
    const ffprobeBin = await ffprobePath();
    const getDuration = (p: string) => {
      try {
        const out = execFileSync(
          ffprobeBin,
          ['-v', 'error', '-show_entries', 'format=duration', '-of', 'csv=p=0', p],
          { timeout: 5000 },
        ).toString().trim();
        return parseFloat(out) || 0;
      } catch { return 0; }
    };

    const videoDur = getDuration(videoPath);
    const audioDur = getDuration(audioPath);

    const args: string[] = ['-y', '-i', videoPath, '-i', audioPath, '-c:v', 'copy'];
    if (audioDur > 0 && videoDur > 0 && audioDur > videoDur * 1.05) {
      // Audio is longer — speed it up to fit the video duration.
      // atempo only accepts 0.5–2.0, chain filters for larger ratios.
      const ratio = audioDur / videoDur;
      let atempoFilter: string;
      if (ratio <= 2.0) {
        atempoFilter = `atempo=${ratio.toFixed(3)}`;
      } else {
        const first = 2.0;
        const second = Math.min(ratio / first, 2.0);
        atempoFilter = `atempo=${first},atempo=${second.toFixed(3)}`;
      }
      args.push('-filter:a', atempoFilter);
    }
    args.push('-c:a', 'aac', '-b:a', '128k', '-map', '0:v:0', '-map', '1:a:0', '-shortest', outputPath);

    execFileSync(ffmpegBin, args, { timeout: 55_000 });

    // 4. Upload to Cloudinary
    const cloudName = settings['cloudinary_cloud_name'];
    const cloudKey = settings['cloudinary_api_key'];
    const cloudSecret = settings['cloudinary_api_secret'];
    if (!cloudName || !cloudKey || !cloudSecret) {
      throw new Error('Cloudinary not configured');
    }

    const outputBuffer = await readFile(outputPath);
    const timestamp = Math.round(Date.now() / 1000);
    const folder = 'preplarge/output';
    const { createHash } = await import('crypto');
    const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
    const signature = createHash('sha1').update(paramsToSign + cloudSecret).digest('hex');

    const fd = new FormData();
    fd.append('file', new Blob([outputBuffer], { type: 'video/mp4' }), 'voiceover.mp4');
    fd.append('timestamp', String(timestamp));
    fd.append('signature', signature);
    fd.append('api_key', cloudKey);
    fd.append('folder', folder);
    fd.append('resource_type', 'video');

    const upRes = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/video/upload`, {
      method: 'POST',
      body: fd,
    });
    const upData = await upRes.json();
    if (!upData.secure_url) throw new Error('Cloudinary upload failed');

    await logUsage('openai', 'preplarge-voiceover', { tokensIn: narrationTR.length, tokensOut: 0 });

    return NextResponse.json({ url: upData.secure_url });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  } finally {
    await unlink(videoPath).catch(() => {});
    await unlink(audioPath).catch(() => {});
    await unlink(outputPath).catch(() => {});
    await rmdir(workDir).catch(() => {});
  }
}
