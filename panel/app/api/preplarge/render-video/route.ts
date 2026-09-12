import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { join } from 'path';
import { tmpdir } from 'os';
import { mkdtemp, readFile, unlink, rmdir } from 'fs/promises';
import { createHash } from 'crypto';
import type { VideoProjectData } from '@/lib/remotion/types';

export const maxDuration = 300; // Vercel Pro: 5 min

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const { projectData, outputFormat = 'mp4' } = body as {
    projectData: VideoProjectData;
    outputFormat?: 'mp4' | 'webm';
  };

  if (!projectData?.scenes?.length) {
    return NextResponse.json({ error: 'projectData with scenes[] required' }, { status: 400 });
  }

  const workDir = await mkdtemp(join(tmpdir(), 'remotion-render-'));
  let outputPath = '';

  try {
    const { bundle } = await import('@remotion/bundler');
    const { renderMedia, selectComposition } = await import('@remotion/renderer');

    const entryPoint = join(process.cwd(), 'lib', 'remotion', 'entry.tsx');

    const bundleLocation = await bundle({
      entryPoint,
      onProgress: (p: number) => {
        if (p % 25 === 0) console.log(`[remotion] bundling: ${p}%`);
      },
    });

    const totalFrames = Math.round(projectData.totalDuration * projectData.fps);

    const composition = await selectComposition({
      serveUrl: bundleLocation,
      id: 'SmartVideo',
      inputProps: projectData,
    });

    const compositionWithOverrides = {
      ...composition,
      width: projectData.width,
      height: projectData.height,
      fps: projectData.fps,
      durationInFrames: totalFrames,
    };

    outputPath = join(workDir, `output.${outputFormat}`);

    await renderMedia({
      composition: compositionWithOverrides,
      serveUrl: bundleLocation,
      codec: outputFormat === 'webm' ? 'vp8' : 'h264',
      outputLocation: outputPath,
      inputProps: projectData,
      onProgress: ({ progress }: { progress: number }) => {
        if (Math.round(progress * 100) % 20 === 0) {
          console.log(`[remotion] rendering: ${Math.round(progress * 100)}%`);
        }
      },
    });

    // Upload to Cloudinary
    const settings = await getSettings();
    const cloudName = settings['cloudinary_cloud_name'];
    const cloudKey = settings['cloudinary_api_key'];
    const cloudSecret = settings['cloudinary_api_secret'];

    if (!cloudName || !cloudKey || !cloudSecret) {
      const videoBuffer = await readFile(outputPath);
      const base64 = videoBuffer.toString('base64');
      return NextResponse.json({
        url: `data:video/${outputFormat};base64,${base64}`,
        source: 'base64',
        durationSeconds: projectData.totalDuration,
        width: projectData.width,
        height: projectData.height,
      });
    }

    const timestamp = Math.round(Date.now() / 1000);
    const folder = 'preplarge/smart-video';
    const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
    const signature = createHash('sha1').update(paramsToSign + cloudSecret).digest('hex');

    const videoBuffer = await readFile(outputPath);

    const fd = new FormData();
    fd.append('file', new Blob([videoBuffer], { type: `video/${outputFormat}` }), `smart-video.${outputFormat}`);
    fd.append('timestamp', String(timestamp));
    fd.append('signature', signature);
    fd.append('api_key', cloudKey);
    fd.append('folder', folder);
    fd.append('resource_type', 'video');

    const upRes = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/video/upload`, {
      method: 'POST',
      body: fd,
    });
    const upData = await upRes.json() as any;

    if (!upData.secure_url) throw new Error('Cloudinary upload failed');

    return NextResponse.json({
      url: upData.secure_url,
      publicId: upData.public_id,
      source: 'cloudinary',
      durationSeconds: projectData.totalDuration,
      width: projectData.width,
      height: projectData.height,
    });
  } catch (e: any) {
    console.error('[remotion] render error:', e);
    return NextResponse.json({ error: e.message }, { status: 500 });
  } finally {
    if (outputPath) try { await unlink(outputPath); } catch {}
    try { await rmdir(workDir); } catch {}
  }
}
