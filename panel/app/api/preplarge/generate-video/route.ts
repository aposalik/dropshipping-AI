import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { logFalUsage } from '@/lib/usage';

function safeJson(text: string): Record<string, unknown> | null {
  try { return JSON.parse(text); } catch { return null; }
}

async function readResponse(res: Response) {
  const text = await res.text().catch(() => '');
  return { ok: res.ok, status: res.status, data: safeJson(text), text };
}

const FAL_QUEUE = 'https://queue.fal.run';

interface FalModelSpec {
  provider: 'fal';
  falId: string;
  defaultResolution: string;
  hasAudio: boolean;
  buildBody: (opts: { prompt: string; imageUrl: string; durationSec: number; aspectRatio: string }) => Record<string, any>;
}

interface MuApiModelSpec {
  provider: 'muapi';
  endpoint: string;
  defaultResolution: string;
  hasAudio: boolean;
  buildBody: (opts: { prompt: string; imageUrl: string; durationSec: number; aspectRatio: string; resolution?: string }) => Record<string, any>;
}

type ModelSpec = FalModelSpec | MuApiModelSpec;

const MODEL_CATALOG: Record<string, ModelSpec> = {
  'seedance-2': {
    provider: 'fal',
    falId: 'bytedance/seedance-2.0/image-to-video',
    defaultResolution: '720p',
    hasAudio: true,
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
    provider: 'fal',
    falId: 'fal-ai/kling-video/v1.6/pro/image-to-video',
    defaultResolution: '720p',
    hasAudio: false,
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
    provider: 'fal',
    falId: 'fal-ai/kling-video/v1.6/standard/image-to-video',
    defaultResolution: '720p',
    hasAudio: false,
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
    provider: 'fal',
    falId: 'xai/grok-imagine-video/v1.5/image-to-video',
    defaultResolution: '480p',
    hasAudio: true,
    buildBody({ prompt, imageUrl, durationSec, aspectRatio }) {
      return {
        prompt,
        image_url: imageUrl,
        duration: Math.min(Math.max(Math.round(durationSec), 3), 10),
        aspect_ratio: aspectRatio,
      };
    },
  },
  'minimax': {
    provider: 'fal',
    falId: 'fal-ai/minimax/video-01/image-to-video',
    defaultResolution: '480p',
    hasAudio: false,
    buildBody({ prompt, imageUrl }) {
      return {
        prompt,
        first_frame_image: imageUrl,
      };
    },
  },
  'hailuo': {
    provider: 'fal',
    falId: 'fal-ai/hailuo-ai/video-01-live/image-to-video',
    defaultResolution: '480p',
    hasAudio: false,
    buildBody({ prompt, imageUrl }) {
      return {
        prompt,
        image_url: imageUrl,
      };
    },
  },
  'wan-i2v': {
    provider: 'fal',
    falId: 'fal-ai/wan/i2v/480p',
    defaultResolution: '480p',
    hasAudio: false,
    buildBody({ prompt, imageUrl }) {
      return {
        prompt,
        image_url: imageUrl,
      };
    },
  },
  'grok-muapi': {
    provider: 'muapi',
    endpoint: 'grok-imagine-image-to-video',
    defaultResolution: '480p',
    hasAudio: true,
    buildBody({ prompt, imageUrl, durationSec, resolution }) {
      return {
        prompt,
        image_url: imageUrl,
        duration: Math.min(Math.max(Math.round(durationSec), 3), 10),
        resolution: resolution || '480p',
      };
    },
  },
  'seedance-pro-fast-muapi': {
    provider: 'muapi',
    endpoint: 'seedance-pro-i2v-fast',
    defaultResolution: '720p',
    hasAudio: false,
    buildBody({ prompt, imageUrl, durationSec }) {
      return {
        prompt,
        image_url: imageUrl,
        duration: Math.min(Math.max(Math.round(durationSec), 3), 12),
      };
    },
  },
  'runway-act-two-muapi': {
    provider: 'muapi',
    endpoint: 'runway-act-two-i2v',
    defaultResolution: '720p',
    hasAudio: false,
    buildBody({ prompt, imageUrl, durationSec }) {
      return {
        prompt,
        image_url: imageUrl,
        duration: Math.min(Math.max(Math.round(durationSec), 3), 10),
      };
    },
  },
};

function extractVideoUrl(data: Record<string, unknown>): string | undefined {
  const video = data['video'] as Record<string, unknown> | undefined;
  if (typeof video?.url === 'string') return video.url as string;
  if (typeof data['video_url'] === 'string') return data['video_url'] as string;
  const videos = data['videos'] as Array<{ url?: string }> | undefined;
  if (Array.isArray(videos) && typeof videos[0]?.url === 'string') return videos[0].url;
  const output = data['output'] as Record<string, unknown> | undefined;
  if (output) {
    if (typeof (output['video'] as any)?.url === 'string') return (output['video'] as any).url;
    if (typeof output['video_url'] === 'string') return output['video_url'] as string;
    const outVids = output['videos'] as Array<{ url?: string }> | undefined;
    if (Array.isArray(outVids) && typeof outVids[0]?.url === 'string') return outVids[0].url;
  }
  return undefined;
}

// POST — submit video generation job, return immediately
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { imageUrl, prompt, duration, format, model, narrationTR, resolution } = await req.json();
  if (!imageUrl || !prompt) {
    return NextResponse.json({ error: 'imageUrl and prompt required' }, { status: 400 });
  }

  const settings = await getSettings();

  const selectedModel = model || 'kling-1.6-std';
  const spec = MODEL_CATALOG[selectedModel];
  if (!spec) {
    return NextResponse.json({ error: `Unknown video model: ${selectedModel}` }, { status: 400 });
  }

  const clipDuration = Math.min(duration || 5, 10);
  const aspectRatio = format === '16:9' ? '16:9' : '9:16';

  let finalPrompt = prompt;
  if (spec.hasAudio && narrationTR) {
    finalPrompt = `${prompt}. IMPORTANT AUDIO/SPEECH INSTRUCTION: The person in the video speaks clearly in TURKISH language. They say exactly this in Turkish: "${narrationTR}". The speech must be in Turkish, NOT English. Clear Turkish voiceover.`;
  }

  try {
    // ── MuApi provider ──────────────────────────────────────────────────────
    if (spec.provider === 'muapi') {
      const muapiKey = settings['muapi_api_key'];
      if (!muapiKey) {
        return NextResponse.json({ error: 'MuApi API key not configured. Add it in Settings.' }, { status: 400 });
      }

      const body = spec.buildBody({ prompt: finalPrompt, imageUrl, durationSec: clipDuration, aspectRatio, resolution });

      const submitRaw = await fetch(`https://api.muapi.ai/api/v1/${spec.endpoint}`, {
        method: 'POST',
        headers: {
          'x-api-key': muapiKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }).catch(e => { throw new Error(`MuApi submit network error: ${e.message}`); });

      const submit = await readResponse(submitRaw);
      if (!submit.ok || !submit.data) {
        return NextResponse.json({
          error: `MuApi submit failed (HTTP ${submit.status}): ${submit.text.slice(0, 300)}`,
        }, { status: 500 });
      }

      const requestId = submit.data['request_id'] as string | undefined;
      if (!requestId) {
        return NextResponse.json({
          error: `No request_id from MuApi: ${submit.text.slice(0, 300)}`,
        }, { status: 500 });
      }

      return NextResponse.json({
        requestId,
        provider: 'muapi',
        model: spec.endpoint,
        videoModel: selectedModel,
        resolution: resolution || spec.defaultResolution,
        status: 'IN_QUEUE',
      });
    }

    // ── fal.ai provider ─────────────────────────────────────────────────────
    const falKey = settings['fal_api_key'];
    if (!falKey) {
      return NextResponse.json({ error: 'fal.ai API key not configured. Add it in Settings.' }, { status: 400 });
    }

    const body = spec.buildBody({ prompt: finalPrompt, imageUrl, durationSec: clipDuration, aspectRatio });

    const submitRaw = await fetch(`${FAL_QUEUE}/${spec.falId}`, {
      method: 'POST',
      headers: {
        'Authorization': `Key ${falKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify(body),
    }).catch(e => { throw new Error(`fal.ai submit network error: ${e.message}`); });

    const submit = await readResponse(submitRaw);
    if (!submit.ok || !submit.data) {
      return NextResponse.json({
        error: `fal.ai submit failed (HTTP ${submit.status}): ${submit.text.slice(0, 300)}`,
      }, { status: 500 });
    }

    const requestId = submit.data['request_id'] as string | undefined;
    const statusUrl = submit.data['status_url'] as string | undefined;
    const responseUrl = submit.data['response_url'] as string | undefined;

    if (!requestId) {
      return NextResponse.json({
        error: `No request_id from fal.ai: ${submit.text.slice(0, 300)}`,
      }, { status: 500 });
    }

    return NextResponse.json({
      requestId,
      statusUrl,
      responseUrl,
      model: spec.falId,
      videoModel: selectedModel,
      resolution: spec.defaultResolution,
      status: 'IN_QUEUE',
    });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

// GET — poll video generation status
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const requestId = searchParams.get('requestId');
  const statusUrl = searchParams.get('statusUrl');
  const responseUrl = searchParams.get('responseUrl');
  const model = searchParams.get('model') ?? '';
  const videoModel = searchParams.get('videoModel') ?? 'kling-1.6-std';
  const durationSec = parseInt(searchParams.get('durationSec') ?? '5', 10);
  const resolution = searchParams.get('resolution') ?? '480p';
  const provider = searchParams.get('provider') ?? 'fal';

  if (!requestId) return NextResponse.json({ error: 'requestId required' }, { status: 400 });

  const settings = await getSettings();

  // ── MuApi polling ──────────────────────────────────────────────────────────
  if (provider === 'muapi') {
    const muapiKey = settings['muapi_api_key'];
    if (!muapiKey) return NextResponse.json({ error: 'MuApi API key not set' }, { status: 400 });

    const pollRaw = await fetch(`https://api.muapi.ai/api/v1/predictions/${requestId}/result`, {
      headers: { 'x-api-key': muapiKey },
    }).catch(e => { throw new Error(`MuApi poll network error: ${e.message}`); });

    const poll = await readResponse(pollRaw);
    if (!poll.ok || !poll.data) {
      return NextResponse.json({ status: 'FAILED', error: `MuApi poll failed (HTTP ${poll.status}): ${poll.text.slice(0, 300)}` });
    }

    const muStatus = (poll.data['status'] as string)?.toLowerCase();

    if (muStatus === 'failed' || muStatus === 'error') {
      return NextResponse.json({ status: 'FAILED', error: (poll.data['error'] as string) ?? 'MuApi generation failed' });
    }

    if (muStatus === 'completed' || muStatus === 'succeeded') {
      const output = poll.data['output'] as any;
      const videoUrl = typeof output === 'string' ? output
        : output?.video_url || output?.video?.url || output?.url
        || (Array.isArray(output) ? output[0] : undefined);
      if (videoUrl) {
        await logFalUsage(videoModel, durationSec, resolution);
        return NextResponse.json({ status: 'COMPLETED', videoUrl });
      }
      return NextResponse.json({ status: 'FAILED', error: `No video URL in MuApi result: ${poll.text.slice(0, 300)}` });
    }

    return NextResponse.json({ status: muStatus === 'processing' ? 'IN_PROGRESS' : 'IN_QUEUE' });
  }

  // ── fal.ai polling ─────────────────────────────────────────────────────────
  const falKey = settings['fal_api_key'];
  if (!falKey) return NextResponse.json({ error: 'fal.ai API key not set' }, { status: 400 });

  const falHeaders = { Authorization: `Key ${falKey}`, 'Content-Type': 'application/json' };

  const resolvedStatusUrl = statusUrl || `${FAL_QUEUE}/${model}/requests/${requestId}/status`;

  const statusRaw = await fetch(resolvedStatusUrl, { headers: falHeaders })
    .catch(e => { throw new Error(`Status check network error: ${e.message}`); });

  const status = await readResponse(statusRaw);
  const statusVal = status.data?.['status'] as string | undefined;

  if (!status.ok) {
    return NextResponse.json({
      status: 'FAILED',
      error: `Status check failed (HTTP ${status.status}): ${status.text.slice(0, 200)}`,
    });
  }

  if (!statusVal) {
    return NextResponse.json({
      status: 'IN_PROGRESS',
      detail: `Unexpected status response: ${status.text.slice(0, 200)}`,
    });
  }

  if (statusVal === 'FAILED') {
    const err = status.data?.['error'];
    const msg = typeof err === 'object' && err !== null
      ? ((err as Record<string, unknown>)['message'] ?? JSON.stringify(err))
      : (typeof err === 'string' ? err : 'Video generation failed');
    return NextResponse.json({ status: 'FAILED', error: msg });
  }

  if (statusVal !== 'COMPLETED') {
    return NextResponse.json({ status: statusVal });
  }

  // COMPLETED — try inline output first
  const output = status.data?.['output'] as Record<string, unknown> | undefined;
  if (output) {
    const inlineUrl = extractVideoUrl(output);
    if (inlineUrl) {
      await logFalUsage(videoModel, durationSec, resolution);
      return NextResponse.json({ status: 'COMPLETED', videoUrl: inlineUrl });
    }
  }

  // Fetch from response_url
  const fetchUrl = (status.data?.['response_url'] as string | undefined) ?? responseUrl;
  if (fetchUrl) {
    const resultRaw = await fetch(fetchUrl, { headers: falHeaders }).catch(() => null);
    if (resultRaw) {
      const result = await readResponse(resultRaw);
      const videoUrl = result.data ? extractVideoUrl(result.data) : undefined;
      if (videoUrl) {
        await logFalUsage(videoModel, durationSec, resolution);
        return NextResponse.json({ status: 'COMPLETED', videoUrl });
      }
      return NextResponse.json({
        status: 'FAILED',
        error: `No video URL in fal.ai result (HTTP ${result.status}): ${result.text.slice(0, 300)}`,
      });
    }
  }

  return NextResponse.json({
    status: 'FAILED',
    error: 'Could not fetch result from fal.ai — no response_url available',
  });
}
