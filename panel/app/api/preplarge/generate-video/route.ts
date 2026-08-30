import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { logFalUsage } from '@/lib/usage';

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

interface ModelSpec {
  falId: string;
  buildBody: (opts: { prompt: string; imageUrl: string; durationSec: number; aspectRatio: string }) => Record<string, any>;
}

const MODEL_CATALOG: Record<string, ModelSpec> = {
  'seedance-2': {
    falId: 'bytedance/seedance-2.0/image-to-video',
    buildBody({ prompt, imageUrl, durationSec, aspectRatio }) {
      return {
        prompt,
        image_url: imageUrl,
        duration: String(Math.min(Math.max(Math.round(durationSec), 4), 15)),
        resolution: '720p',
        generate_audio: true,
        aspect_ratio: aspectRatio,
      };
    },
  },
  'kling-1.6-pro': {
    falId: 'fal-ai/kling-video/v1.6/pro/image-to-video',
    buildBody({ prompt, imageUrl, durationSec, aspectRatio }) {
      return {
        prompt,
        image_url: imageUrl,
        duration: String(durationSec >= 8 ? 10 : 5),
        aspect_ratio: aspectRatio,
      };
    },
  },
  'kling-1.6-std': {
    falId: 'fal-ai/kling-video/v1.6/standard/image-to-video',
    buildBody({ prompt, imageUrl, durationSec, aspectRatio }) {
      return {
        prompt,
        image_url: imageUrl,
        duration: String(durationSec >= 8 ? 10 : 5),
        aspect_ratio: aspectRatio,
      };
    },
  },
  'grok-imagine-video': {
    falId: 'xai/grok-imagine-video/v1.5/image-to-video',
    buildBody({ prompt, imageUrl, durationSec, aspectRatio }) {
      return {
        prompt,
        image_url: imageUrl,
        duration: durationSec,
        aspect_ratio: aspectRatio,
      };
    },
  },
  'minimax': {
    falId: 'fal-ai/minimax/video-01/image-to-video',
    buildBody({ prompt, imageUrl }) {
      return {
        prompt,
        first_frame_image: imageUrl,
      };
    },
  },
  'hailuo': {
    falId: 'fal-ai/hailuo-ai/video-01-live/image-to-video',
    buildBody({ prompt, imageUrl }) {
      return {
        prompt,
        image_url: imageUrl,
      };
    },
  },
  'wan-i2v': {
    falId: 'fal-ai/wan/i2v/480p',
    buildBody({ prompt, imageUrl }) {
      return {
        prompt,
        image_url: imageUrl,
      };
    },
  },
};

async function pollFalResult(statusUrl: string, falKey: string, maxAttempts = 120): Promise<any> {
  for (let i = 0; i < maxAttempts; i++) {
    const res = await fetch(statusUrl, {
      headers: { 'Authorization': `Key ${falKey}` },
    });
    const data = await res.json();
    if (data.status === 'COMPLETED') return data;
    if (data.status === 'FAILED') throw new Error(data.error || 'fal.ai generation failed');
    await new Promise(r => setTimeout(r, 5000));
  }
  throw new Error('Video generation timed out');
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { imageUrl, prompt, duration, format, model } = await req.json();
  if (!imageUrl || !prompt) {
    return NextResponse.json({ error: 'imageUrl and prompt required' }, { status: 400 });
  }

  const settings = getSettings();
  const falKey = settings['fal_api_key'];

  if (!falKey) {
    return NextResponse.json(
      { error: 'fal.ai API key not configured. Add it in Settings.' },
      { status: 400 }
    );
  }

  const selectedModel = model || 'kling-1.6-std';
  const spec = MODEL_CATALOG[selectedModel];
  if (!spec) {
    return NextResponse.json({ error: `Unknown video model: ${selectedModel}` }, { status: 400 });
  }

  const clipDuration = Math.min(duration || 5, 10);
  const aspectRatio = format === '16:9' ? '16:9' : '9:16';

  try {
    const body = spec.buildBody({ prompt, imageUrl, durationSec: clipDuration, aspectRatio });

    const submitRes = await fetch(`https://queue.fal.run/${spec.falId}`, {
      method: 'POST',
      headers: {
        'Authorization': `Key ${falKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    });

    const submitData = await submitRes.json();
    if (!submitRes.ok) throw new Error(submitData.detail || `fal.ai submit failed (${submitRes.status})`);

    const statusUrl = submitData.response_url || submitData.status_url;
    if (!statusUrl) throw new Error('No status URL returned from fal.ai');

    const result = await pollFalResult(statusUrl, falKey);
    const videoUrl = result.video?.url || result.output?.video?.url;
    if (!videoUrl) throw new Error('No video URL in fal.ai result');

    logFalUsage(selectedModel, clipDuration, '480p');

    return NextResponse.json({ url: videoUrl, provider: selectedModel });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
