import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { spawn } from 'child_process';
import { createHash } from 'crypto';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';
import ffmpegStatic from 'ffmpeg-static';
import ffprobeStatic from 'ffprobe-static';

// Vercel Hobby caps serverless routes at 60s; leave headroom for the response.
export const maxDuration = 60;
export const runtime = 'nodejs';

async function uploadMergedToCloudinary(
  buffer: Buffer,
  cloudName: string,
  apiKey: string,
  apiSecret: string,
): Promise<string> {
  const timestamp = Math.round(Date.now() / 1000);
  const folder = 'ugc-merged';
  const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
  const signature = createHash('sha1').update(paramsToSign + apiSecret).digest('hex');
  const form = new FormData();
  form.append('file', new Blob([new Uint8Array(buffer)], { type: 'video/mp4' }), 'merged.mp4');
  form.append('api_key', apiKey);
  form.append('timestamp', String(timestamp));
  form.append('signature', signature);
  form.append('folder', folder);
  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/video/upload`, {
    method: 'POST',
    body: form,
  });
  const data = await res.json();
  if (!res.ok) throw new Error(`Cloudinary upload failed: ${JSON.stringify(data).slice(0, 300)}`);
  return data.secure_url as string;
}

async function fetchToBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch clip (HTTP ${res.status}): ${url.slice(0, 80)}`);
  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}

// Resolution order:
//   1. ffmpeg-full via Homebrew on developer macOS (libfreetype for drawtext).
//   2. ffmpeg-static npm package (bundled prebuilt binary, works on Vercel).
//   3. bare "ffmpeg" on $PATH (last-resort dev fallback).
// Vercel has no system ffmpeg, so #2 is what makes production work.
async function resolveFfmpegBin(): Promise<string> {
  const full = '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg';
  try {
    await fs.access(full);
    return full;
  } catch { /* fall through */ }
  if (ffmpegStatic) {
    try {
      await fs.access(ffmpegStatic as string);
      return ffmpegStatic as string;
    } catch { /* fall through */ }
  }
  return 'ffmpeg';
}

async function resolveFfprobeBin(): Promise<string> {
  const bundled = ffprobeStatic?.path;
  if (bundled) {
    try {
      await fs.access(bundled);
      return bundled;
    } catch { /* fall through */ }
  }
  return 'ffprobe';
}

let _ffmpegBin: string | null = null;
async function ffmpegBin() {
  if (!_ffmpegBin) _ffmpegBin = await resolveFfmpegBin();
  return _ffmpegBin;
}

let _ffprobeBin: string | null = null;
async function ffprobeBin() {
  if (!_ffprobeBin) _ffprobeBin = await resolveFfprobeBin();
  return _ffprobeBin;
}

function runFfmpeg(bin: string, args: string[], timeoutMs = 5 * 60 * 1000): Promise<void> {
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, args, { stdio: ['ignore', 'pipe', 'pipe'] });
    let stderr = '';
    proc.stderr?.on('data', (d: Buffer) => { stderr += d.toString(); });
    const timer = setTimeout(() => { proc.kill(); reject(new Error('ffmpeg timed out')); }, timeoutMs);
    proc.on('close', (code) => {
      clearTimeout(timer);
      if (code === 0) resolve();
      else reject(new Error(`ffmpeg exit ${code}: ${stderr.slice(-600)}`));
    });
    proc.on('error', (e) => { clearTimeout(timer); reject(e); });
  });
}

async function getVideoDuration(videoPath: string): Promise<number> {
  const bin = await ffprobeBin();
  return new Promise((resolve, reject) => {
    const proc = spawn(bin, [
      '-v', 'error',
      '-show_entries', 'format=duration',
      '-of', 'default=noprint_wrappers=1:nokey=1',
      videoPath,
    ], { stdio: ['ignore', 'pipe', 'pipe'] });
    let out = '';
    proc.stdout?.on('data', (d: Buffer) => { out += d.toString(); });
    proc.on('close', () => {
      const val = parseFloat(out.trim());
      if (isNaN(val)) reject(new Error('Could not read video duration'));
      else resolve(val);
    });
    proc.on('error', reject);
  });
}

function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/'/g, "’")   // replace apostrophe with right single quote (avoids ffmpeg escaping issues)
    .replace(/:/g, '\\:')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]');
}

// POST body: { videoUrls: string[], overlays?: { hook?: string; cta?: string } | null }
// Backward-compat: { videoUrl: string } (single clip, no overlays)
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const videoUrls: string[] = body.videoUrls ?? (body.videoUrl ? [body.videoUrl] : []);
  const overlays: { hook?: string; cta?: string } | null = body.overlays ?? null;

  if (!videoUrls.length) {
    return NextResponse.json({ error: 'videoUrls required' }, { status: 400 });
  }

  const bin = await ffmpegBin();
  const tmpDir = await fs.mkdtemp(path.join(os.tmpdir(), 'ugc-merge-'));
  let overlaysSkipped = false;

  try {
    // Download all clips in parallel
    const clipBuffers = await Promise.all(videoUrls.map(u => fetchToBuffer(u)));

    // Write clip files
    const clipPaths: string[] = await Promise.all(
      clipBuffers.map(async (buf, i) => {
        const p = path.join(tmpDir, `clip${i}.mp4`);
        await fs.writeFile(p, buf);
        return p;
      })
    );

    let mergedPath = path.join(tmpDir, 'merged.mp4');

    if (clipPaths.length === 1) {
      await fs.copyFile(clipPaths[0], mergedPath);
    } else {
      // Write concat list file
      const concatFile = path.join(tmpDir, 'concat.txt');
      await fs.writeFile(concatFile, clipPaths.map(p => `file '${p}'`).join('\n'));

      // Concat: re-encode to ensure uniform streams (clips may differ in audio channels)
      await runFfmpeg(bin, [
        '-y', '-f', 'concat', '-safe', '0', '-i', concatFile,
        '-c:v', 'libx264', '-preset', 'fast', '-crf', '23',
        '-c:a', 'aac', '-b:a', '128k',
        '-movflags', '+faststart',
        mergedPath,
      ]);
    }

    // Add text overlays if requested (requires libfreetype — ffmpeg-full on macOS)
    if (overlays?.hook || overlays?.cta) {
      const totalDuration = await getVideoDuration(mergedPath);
      const overlaidPath = path.join(tmpDir, 'overlaid.mp4');
      const filters: string[] = [];

      const baseFont = 'fontsize=36:fontcolor=white:shadowx=2:shadowy=2:shadowcolor=black@0.8:box=1:boxcolor=black@0.55:boxborderw=10';

      if (overlays.hook) {
        const t = escapeDrawtext(overlays.hook);
        filters.push(`drawtext=text='${t}':x=(w-text_w)/2:y=72:${baseFont}:enable='between(t,0,3)'`);
      }

      if (overlays.cta) {
        const t = escapeDrawtext(overlays.cta);
        const ctaStart = Math.max(0, totalDuration - 3.5).toFixed(2);
        filters.push(`drawtext=text='${t}':x=(w-text_w)/2:y=h-110:fontsize=32:fontcolor=white:shadowx=2:shadowy=2:shadowcolor=black@0.8:box=1:boxcolor=black@0.55:boxborderw=10:enable='gte(t,${ctaStart})'`);
      }

      try {
        await runFfmpeg(bin, [
          '-y', '-i', mergedPath,
          '-vf', filters.join(','),
          '-c:v', 'libx264', '-preset', 'fast', '-crf', '23',
          '-c:a', 'copy',
          '-movflags', '+faststart',
          overlaidPath,
        ]);
        mergedPath = overlaidPath;
      } catch (overlayErr: unknown) {
        // drawtext requires libfreetype — skip overlays gracefully rather than failing the whole merge
        const msg = overlayErr instanceof Error ? overlayErr.message : '';
        if (msg.includes('drawtext') || msg.includes('No such filter') || msg.includes('Filter not found')) {
          overlaysSkipped = true;
          // mergedPath stays as the concat result — video is returned without text overlays
        } else {
          throw overlayErr;
        }
      }
    }

    const outputBuffer = await fs.readFile(mergedPath);
    const b64 = outputBuffer.toString('base64');

    // Try to upload the merged MP4 to Cloudinary so we can return a durable URL
    // (the previous data-URI response wasn't usable by the Templates flow).
    let videoUrl: string | null = null;
    let uploadWarning: string | null = null;
    try {
      const settings = await getSettings();
      const cloudName = settings['cloudinary_cloud_name'];
      const apiKey    = settings['cloudinary_api_key'];
      const apiSecret = settings['cloudinary_api_secret'];
      if (cloudName && apiKey && apiSecret) {
        videoUrl = await uploadMergedToCloudinary(outputBuffer, cloudName, apiKey, apiSecret);
      } else {
        uploadWarning = 'Cloudinary not configured — merged video is base64 only.';
      }
    } catch (e) {
      uploadWarning = `Cloudinary upload failed: ${e instanceof Error ? e.message : String(e)}`;
    }

    return NextResponse.json({
      videoUrl,
      videoBase64: `data:video/mp4;base64,${b64}`,
      ...(overlaysSkipped ? { warning: 'Text overlays were skipped — ffmpeg drawtext filter not available. Install ffmpeg-full: brew install ffmpeg-full' } : {}),
      ...(uploadWarning ? { uploadWarning } : {}),
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Video merge failed' },
      { status: 500 },
    );
  } finally {
    await fs.rm(tmpDir, { recursive: true, force: true }).catch(() => {});
  }
}
