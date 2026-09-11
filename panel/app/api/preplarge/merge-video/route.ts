import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import { writeFile, unlink, mkdtemp, access } from 'fs/promises';
import { join } from 'path';
import { tmpdir } from 'os';
import { execFileSync } from 'child_process';
import ffmpegStatic from 'ffmpeg-static';

export const maxDuration = 60;
export const runtime = 'nodejs';

async function ffmpegPath(): Promise<string> {
  if (ffmpegStatic) {
    try { await access(ffmpegStatic as string); return ffmpegStatic as string; }
    catch { /* fall through */ }
  }
  return 'ffmpeg';
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { clipUrls, format } = await req.json();
  if (!clipUrls?.length) {
    return NextResponse.json({ error: 'No clip URLs provided' }, { status: 400 });
  }

  const workDir = await mkdtemp(join(tmpdir(), 'preplarge-merge-'));
  const clipPaths: string[] = [];

  try {
    // Download all clips
    for (let i = 0; i < clipUrls.length; i++) {
      const res = await fetch(clipUrls[i]);
      if (!res.ok) throw new Error(`Failed to download clip ${i + 1}`);
      const buffer = Buffer.from(await res.arrayBuffer());
      const clipPath = join(workDir, `clip_${i}.mp4`);
      await writeFile(clipPath, buffer);
      clipPaths.push(clipPath);
    }

    // Create ffmpeg concat file
    const concatContent = clipPaths.map(p => `file '${p}'`).join('\n');
    const concatFile = join(workDir, 'concat.txt');
    await writeFile(concatFile, concatContent);

    // Merge with ffmpeg (bundled ffmpeg-static so Vercel serverless has a binary).
    const outputPath = join(workDir, 'output.mp4');
    const bin = await ffmpegPath();
    execFileSync(
      bin,
      ['-y', '-f', 'concat', '-safe', '0', '-i', concatFile,
       '-c:v', 'libx264', '-preset', 'fast', '-crf', '23',
       '-c:a', 'aac', '-b:a', '128k', outputPath],
      { timeout: 55_000 }
    );

    // Upload to Cloudinary
    const settings = await getSettings();
    const cloudName = settings['cloudinary_cloud_name'];
    const cloudKey = settings['cloudinary_api_key'];
    const cloudSecret = settings['cloudinary_api_secret'];

    if (!cloudName || !cloudKey || !cloudSecret) {
      // Return local file path as fallback
      const { readFile } = await import('fs/promises');
      const videoBuffer = await readFile(outputPath);
      const base64 = videoBuffer.toString('base64');
      return NextResponse.json({ url: `data:video/mp4;base64,${base64}` });
    }

    const timestamp = Math.round(Date.now() / 1000);
    const folder = 'preplarge/output';
    const { createHash } = await import('crypto');
    const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
    const signature = createHash('sha1').update(paramsToSign + cloudSecret).digest('hex');

    const { readFile } = await import('fs/promises');
    const videoBuffer = await readFile(outputPath);

    const fd = new FormData();
    fd.append('file', new Blob([videoBuffer], { type: 'video/mp4' }), 'preplarge-video.mp4');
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

    return NextResponse.json({ url: upData.secure_url });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  } finally {
    // Cleanup temp files
    for (const p of clipPaths) {
      try { await unlink(p); } catch {}
    }
    try { await unlink(join(workDir, 'concat.txt')); } catch {}
    try { await unlink(join(workDir, 'output.mp4')); } catch {}
    try { const { rmdir } = await import('fs/promises'); await rmdir(workDir); } catch {}
  }
}
