import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { spawn } from 'child_process';
import { promises as fs } from 'fs';
import path from 'path';
import os from 'os';

async function fetchToBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to fetch clip (HTTP ${res.status}): ${url.slice(0, 80)}`);
  const ab = await res.arrayBuffer();
  return Buffer.from(ab);
}

// ffmpeg-full has libfreetype (needed for drawtext); standard Homebrew bottle does not.
// Fall back to the standard binary if ffmpeg-full isn't available.
async function resolveFfmpegBin(): Promise<string> {
  const full = '/opt/homebrew/opt/ffmpeg-full/bin/ffmpeg';
  try {
    await fs.access(full);
    return full;
  } catch {
    return 'ffmpeg';
  }
}

let _ffmpegBin: string | null = null;
async function ffmpegBin() {
  if (!_ffmpegBin) _ffmpegBin = await resolveFfmpegBin();
  return _ffmpegBin;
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
  return new Promise((resolve, reject) => {
    const proc = spawn('ffprobe', [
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

    return NextResponse.json({
      videoBase64: `data:video/mp4;base64,${b64}`,
      ...(overlaysSkipped ? { warning: 'Text overlays were skipped — ffmpeg drawtext filter not available. Install ffmpeg-full: brew install ffmpeg-full' } : {}),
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
