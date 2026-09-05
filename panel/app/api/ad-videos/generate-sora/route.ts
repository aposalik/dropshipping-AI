import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import { logFalUsage } from '@/lib/usage';

function safeJson(text: string): Record<string, unknown> | null {
  try { return JSON.parse(text); } catch { return null; }
}

async function readResponse(res: Response) {
  const text = await res.text().catch(() => '');
  return { ok: res.ok, status: res.status, data: safeJson(text), text };
}

const FAL_QUEUE = 'https://queue.fal.run';

// ─── Model Catalog ────────────────────────────────────────────────────────────

interface BuildBodyParams {
  prompt: string;
  imageUrl?: string;
  durationSec: number;
  generateAudio: boolean;
  aspectRatio: '9:16' | '16:9';
}

interface FalModelSpec {
  provider: 'fal';
  falImageId: string;
  falTextId?: string;
  hasAudio: boolean;
  defaultResolution: string;
  buildBody(p: BuildBodyParams): Record<string, unknown>;
}

interface ReplicateModelSpec {
  provider: 'replicate';
  replicateModel: string;
  hasAudio: boolean;
  defaultResolution: string;
  buildInput(p: BuildBodyParams): Record<string, unknown>;
}

interface MuApiModelSpec {
  provider: 'muapi';
  endpoint: string;
  hasAudio: boolean;
  defaultResolution: string;
  buildBody(p: BuildBodyParams & { resolution?: string }): Record<string, unknown>;
}

interface StubModelSpec {
  provider: 'stub';
  errorMsg: string;
}

type ModelSpec = FalModelSpec | ReplicateModelSpec | MuApiModelSpec | StubModelSpec;

const MODEL_CATALOG: Record<string, ModelSpec> = {
  'seedance-2': {
    provider: 'fal',
    falImageId: 'bytedance/seedance-2.0/image-to-video',
    falTextId:  'bytedance/seedance-2.0/text-to-video',
    hasAudio: true,
    defaultResolution: '720p',
    buildBody({ prompt, imageUrl, durationSec, generateAudio, aspectRatio }) {
      return {
        prompt,
        duration: String(Math.min(Math.max(Math.round(durationSec), 4), 15)),
        resolution: '720p',
        generate_audio: generateAudio,
        aspect_ratio: aspectRatio,
        ...(imageUrl ? { image_url: imageUrl } : {}),
      };
    },
  },
  'kling-1.6-pro': {
    provider: 'fal',
    falImageId: 'fal-ai/kling-video/v1.6/pro/image-to-video',
    hasAudio: false,
    defaultResolution: '720p',
    buildBody({ prompt, imageUrl, durationSec, aspectRatio }) {
      return {
        prompt,
        duration: String(durationSec >= 8 ? 10 : 5),
        aspect_ratio: aspectRatio,
        ...(imageUrl ? { image_url: imageUrl } : {}),
      };
    },
  },
  'kling-1.6-std': {
    provider: 'fal',
    falImageId: 'fal-ai/kling-video/v1.6/standard/image-to-video',
    hasAudio: false,
    defaultResolution: '720p',
    buildBody({ prompt, imageUrl, durationSec, aspectRatio }) {
      return {
        prompt,
        duration: String(durationSec >= 8 ? 10 : 5),
        aspect_ratio: aspectRatio,
        ...(imageUrl ? { image_url: imageUrl } : {}),
      };
    },
  },
  'wan-i2v': {
    provider: 'fal',
    falImageId: 'fal-ai/wan/i2v/480p',
    hasAudio: false,
    defaultResolution: '480p',
    buildBody({ prompt, imageUrl }) {
      return {
        prompt,
        ...(imageUrl ? { image_url: imageUrl } : {}),
      };
    },
  },
  'minimax': {
    provider: 'fal',
    falImageId: 'fal-ai/minimax/video-01/image-to-video',
    hasAudio: false,
    defaultResolution: '480p',
    buildBody({ prompt, imageUrl }) {
      return {
        prompt,
        ...(imageUrl ? { first_frame_image: imageUrl } : {}),
      };
    },
  },
  'hailuo': {
    provider: 'fal',
    falImageId: 'fal-ai/hailuo-ai/video-01-live/image-to-video',
    hasAudio: false,
    defaultResolution: '480p',
    buildBody({ prompt, imageUrl }) {
      return {
        prompt,
        ...(imageUrl ? { image_url: imageUrl } : {}),
      };
    },
  },
  'grok-imagine-video': {
    provider: 'fal',
    falImageId: 'xai/grok-imagine-video/v1.5/image-to-video',
    hasAudio: true,
    defaultResolution: '480p',
    buildBody({ prompt, imageUrl, durationSec, aspectRatio }) {
      return {
        prompt,
        resolution: '480p',
        duration: Math.min(Math.max(Math.round(durationSec), 3), 10),
        aspect_ratio: aspectRatio,
        ...(imageUrl ? { image_url: imageUrl } : {}),
      };
    },
  },
  'kling-replicate-std': {
    provider: 'replicate',
    replicateModel: 'kwaivgi/kling-v1.6-standard',
    hasAudio: false,
    defaultResolution: '720p',
    buildInput({ prompt, imageUrl, durationSec, aspectRatio }) {
      return {
        prompt,
        duration: durationSec >= 8 ? 10 : 5,
        aspect_ratio: aspectRatio,
        ...(imageUrl ? { start_image_url: imageUrl } : {}),
      };
    },
  },
  'grok-muapi': {
    provider: 'muapi',
    endpoint: 'grok-imagine-image-to-video',
    hasAudio: true,
    defaultResolution: '480p',
    buildBody({ prompt, imageUrl, durationSec, resolution }) {
      return {
        prompt,
        ...(imageUrl ? { image_url: imageUrl } : {}),
        duration: Math.min(Math.max(Math.round(durationSec), 3), 10),
        resolution: resolution || '480p',
      };
    },
  },
  'seedance-pro-fast-muapi': {
    provider: 'muapi',
    endpoint: 'seedance-pro-i2v-fast',
    hasAudio: false,
    defaultResolution: '720p',
    buildBody({ prompt, imageUrl, durationSec }) {
      return {
        prompt,
        ...(imageUrl ? { image_url: imageUrl } : {}),
        duration: Math.min(Math.max(Math.round(durationSec), 3), 12),
      };
    },
  },
  'runway-act-two-muapi': {
    provider: 'muapi',
    endpoint: 'runway-act-two-i2v',
    hasAudio: false,
    defaultResolution: '720p',
    buildBody({ prompt, imageUrl, durationSec }) {
      return {
        prompt,
        ...(imageUrl ? { image_url: imageUrl } : {}),
        duration: Math.min(Math.max(Math.round(durationSec), 3), 10),
      };
    },
  },
  'grok-video': {
    provider: 'stub',
    errorMsg: 'Grok Video (xAI direct API) coming soon. Use "Grok Imagine Video" (fal.ai) instead — it works now.',
  },
  'sora': {
    provider: 'stub',
    errorMsg: 'Sora integration coming soon. OpenAI API key will be required in Settings.',
  },
};

function extractFalVideoUrl(data: Record<string, unknown>): string | undefined {
  const video = data['video'] as Record<string, unknown> | undefined;
  if (typeof video?.url === 'string') return video.url;
  if (typeof data['video_url'] === 'string') return data['video_url'] as string;
  const videos = data['videos'] as Array<{ url?: string }> | undefined;
  if (Array.isArray(videos) && typeof videos[0]?.url === 'string') return videos[0].url;
  return undefined;
}

// Extract actual video duration from a fal.ai result if available
function extractFalDuration(data: Record<string, unknown>): number | null {
  const video = data['video'] as Record<string, unknown> | undefined;
  if (typeof video?.duration === 'number') return video.duration;
  return null;
}

// POST /api/ad-videos/generate-sora
// { compositeImageUrl?, videoPrompt, duration, generateAudio?, videoModel?, aspectRatio? }
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const {
    compositeImageUrl,
    videoPrompt,
    duration,
    generateAudio,
    videoModel = 'seedance-2',
    aspectRatio = '9:16',
    resolution,
  } = await req.json() as {
    compositeImageUrl?: string;
    videoPrompt: string;
    duration?: number;
    generateAudio?: boolean;
    videoModel?: string;
    aspectRatio?: '9:16' | '16:9';
    resolution?: string;
  };

  if (!videoPrompt) return NextResponse.json({ error: 'videoPrompt required' }, { status: 400 });

  const spec = MODEL_CATALOG[videoModel] ?? MODEL_CATALOG['seedance-2'];

  if (spec.provider === 'stub') {
    return NextResponse.json({ error: spec.errorMsg }, { status: 501 });
  }

  const settings = await getSettings();
  const durationSec = Math.min(Math.max(Math.round(duration ?? 5), 4), 15);

  // ── Replicate provider ────────────────────────────────────────────────────
  if (spec.provider === 'replicate') {
    const replicateKey = settings['replicate_api_key'];
    if (!replicateKey) {
      return NextResponse.json({
        error: 'Replicate API key not set. Go to Settings → AI API Keys → Replicate API Key.',
      }, { status: 400 });
    }

    const input = spec.buildInput({
      prompt: videoPrompt,
      imageUrl: compositeImageUrl,
      durationSec,
      generateAudio: generateAudio !== false,
      aspectRatio: aspectRatio ?? '9:16',
    });

    const submitRaw = await fetch(`https://api.replicate.com/v1/models/${spec.replicateModel}/predictions`, {
      method: 'POST',
      headers: {
        Authorization: `Token ${replicateKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({ input }),
    }).catch(e => { throw new Error(`Replicate submit network error: ${e.message}`); });

    const submitData = await readResponse(submitRaw);
    if (!submitData.ok || !submitData.data) {
      return NextResponse.json({
        error: `Replicate submit failed (HTTP ${submitData.status}): ${submitData.text.slice(0, 300)}`,
      }, { status: 500 });
    }

    const predId = submitData.data['id'] as string | undefined;
    if (!predId) {
      return NextResponse.json({
        error: `No prediction id from Replicate: ${submitData.text.slice(0, 300)}`,
      }, { status: 500 });
    }

    return NextResponse.json({
      requestId: predId,
      provider: 'replicate',
      model: spec.replicateModel,
      videoModel,
      resolution: spec.defaultResolution,
      status: 'IN_QUEUE',
    });
  }

  // ── MuApi provider ────────────────────────────────────────────────────────
  if (spec.provider === 'muapi') {
    const muapiKey = settings['muapi_api_key'];
    if (!muapiKey) {
      return NextResponse.json({
        error: 'MuApi API key not set. Go to Settings → AI API Keys → MuApi API Key.',
      }, { status: 400 });
    }

    const body = spec.buildBody({
      prompt: videoPrompt,
      imageUrl: compositeImageUrl,
      durationSec,
      generateAudio: generateAudio !== false,
      aspectRatio: aspectRatio ?? '9:16',
      resolution,
    });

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
      videoModel,
      resolution: resolution || spec.defaultResolution,
      status: 'IN_QUEUE',
    });
  }

  // ── fal.ai provider ───────────────────────────────────────────────────────
  const apiKey = settings['fal_api_key'];
  if (!apiKey) {
    return NextResponse.json({
      error: 'fal.ai API key not set. Go to Settings → AI API Keys → fal.ai API Key.',
    }, { status: 400 });
  }

  const hasImage = !!compositeImageUrl;

  const falEndpoint = hasImage
    ? spec.falImageId
    : (spec.falTextId ?? spec.falImageId);

  const body = spec.buildBody({
    prompt: videoPrompt,
    imageUrl: compositeImageUrl,
    durationSec,
    generateAudio: generateAudio !== false,
    aspectRatio: aspectRatio ?? '9:16',
  });

  const falHeaders = {
    Authorization: `Key ${apiKey}`,
    'Content-Type': 'application/json',
  };

  const submitRaw = await fetch(`${FAL_QUEUE}/${falEndpoint}`, {
    method: 'POST',
    headers: falHeaders,
    body: JSON.stringify(body),
  }).catch(e => { throw new Error(`fal.ai submit network error: ${e.message}`); });

  const submit = await readResponse(submitRaw);

  // Content-policy fallback: Seedance 2.0 rejects images of real human faces.
  // Retry with Kling 1.6 Standard (image-to-video, no face restriction) using the same image.
  if (submit.status === 422 && hasImage && submit.text.includes('content_policy_violation')) {
    const fallbackSpec = MODEL_CATALOG['kling-1.6-std'] as FalModelSpec;
    const fallbackBody = fallbackSpec.buildBody({
      prompt: videoPrompt,
      imageUrl: compositeImageUrl,
      durationSec,
      generateAudio: generateAudio !== false,
      aspectRatio: aspectRatio ?? '9:16',
    });
    const retryRaw = await fetch(`${FAL_QUEUE}/${fallbackSpec.falImageId}`, {
      method: 'POST',
      headers: falHeaders,
      body: JSON.stringify(fallbackBody),
    }).catch(e => { throw new Error(`fal.ai fallback network error: ${e.message}`); });
    const retry = await readResponse(retryRaw);
    if (retry.ok && retry.data) {
      const retryId = retry.data['request_id'] as string | undefined;
      if (retryId) {
        return NextResponse.json({
          requestId: retryId,
          statusUrl: retry.data['status_url'],
          responseUrl: retry.data['response_url'],
          model: fallbackSpec.falImageId,
          videoModel: 'kling-1.6-std',
          resolution: fallbackSpec.defaultResolution,
          status: 'IN_QUEUE',
          warning: 'Seedance 2.0 rejected avatar face — switched to Kling 1.6 Standard (image-to-video)',
        });
      }
    }
    return NextResponse.json({
      error: `Avatar image rejected by Seedance 2.0 content policy. Kling fallback also failed: ${retry.text?.slice(0, 200) ?? 'unknown'}`,
    }, { status: 422 });
  }

  if (!submit.ok || !submit.data) {
    return NextResponse.json({
      error: `fal.ai submit failed (HTTP ${submit.status}): ${submit.text.slice(0, 300)}`,
    }, { status: 500 });
  }

  const requestId = submit.data['request_id'] as string | undefined;
  const statusUrl  = submit.data['status_url'] as string | undefined;
  const responseUrl = submit.data['response_url'] as string | undefined;

  if (!requestId) {
    return NextResponse.json({
      error: `No request_id from fal.ai: ${submit.text.slice(0, 300)}`,
    }, { status: 500 });
  }

  return NextResponse.json({
    requestId, statusUrl, responseUrl,
    model: falEndpoint,
    videoModel,
    resolution: spec.defaultResolution,
    status: 'IN_QUEUE',
  });
}

// GET /api/ad-videos/generate-sora?requestId=...&statusUrl=...&responseUrl=...&model=...&videoModel=...&durationSec=...&provider=...
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const requestId    = searchParams.get('requestId');
  const statusUrl    = searchParams.get('statusUrl');
  const responseUrl  = searchParams.get('responseUrl');
  const model        = searchParams.get('model') ?? 'bytedance/seedance-2.0/image-to-video';
  const videoModel   = searchParams.get('videoModel') ?? 'seedance-2';
  const durationSec  = parseInt(searchParams.get('durationSec') ?? '5', 10);
  const resolution   = searchParams.get('resolution') ?? '480p';
  const provider     = searchParams.get('provider') ?? 'fal';

  if (!requestId) return NextResponse.json({ error: 'requestId required' }, { status: 400 });

  const settings = await getSettings();

  // ── Replicate polling ─────────────────────────────────────────────────────
  if (provider === 'replicate') {
    const replicateKey = settings['replicate_api_key'];
    if (!replicateKey) return NextResponse.json({ error: 'Replicate API key not set' }, { status: 400 });

    const predRaw = await fetch(`https://api.replicate.com/v1/predictions/${requestId}`, {
      headers: { Authorization: `Token ${replicateKey}` },
    }).catch(e => { throw new Error(`Replicate poll network error: ${e.message}`); });

    const pred = await readResponse(predRaw);
    if (!pred.ok || !pred.data) {
      return NextResponse.json({ status: 'FAILED', error: `Replicate poll failed (HTTP ${pred.status}): ${pred.text.slice(0, 300)}` });
    }

    const predStatus = pred.data['status'] as string | undefined;

    if (predStatus === 'failed') {
      return NextResponse.json({ status: 'FAILED', error: (pred.data['error'] as string) ?? 'Replicate generation failed' });
    }

    if (predStatus === 'canceled') {
      return NextResponse.json({ status: 'FAILED', error: 'Replicate prediction was canceled' });
    }

    if (predStatus !== 'succeeded') {
      const falStatus = predStatus === 'starting' ? 'IN_QUEUE' : 'IN_PROGRESS';
      return NextResponse.json({ status: falStatus });
    }

    // succeeded — output is an array of video URLs
    const output = pred.data['output'];
    let videoUrl: string | undefined;
    if (Array.isArray(output) && output.length > 0) {
      videoUrl = String(output[0]);
    } else if (typeof output === 'string') {
      videoUrl = output;
    }

    if (!videoUrl) {
      return NextResponse.json({ status: 'FAILED', error: `No video URL in Replicate output: ${pred.text.slice(0, 300)}` });
    }

    await logFalUsage(videoModel, durationSec, resolution);
    return NextResponse.json({ status: 'COMPLETED', videoUrl });
  }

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

  // ── fal.ai polling ────────────────────────────────────────────────────────
  const apiKey = settings['fal_api_key'];
  if (!apiKey) return NextResponse.json({ error: 'fal.ai API key not set' }, { status: 400 });

  const falHeaders = { Authorization: `Key ${apiKey}`, 'Content-Type': 'application/json' };

  const resolvedStatusUrl = statusUrl
    ?? `${FAL_QUEUE}/${model}/requests/${requestId}/status`;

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
    const inlineUrl = extractFalVideoUrl(output);
    if (inlineUrl) {
      const actualDuration = extractFalDuration(output) ?? durationSec;
      await logFalUsage(videoModel, actualDuration, resolution);
      return NextResponse.json({ status: 'COMPLETED', videoUrl: inlineUrl, actualCostUsd: null });
    }
  }

  // Fetch from response_url
  const fetchUrl = (status.data?.['response_url'] as string | undefined) ?? responseUrl;
  if (fetchUrl) {
    const resultRaw = await fetch(fetchUrl, { headers: falHeaders }).catch(() => null);
    if (resultRaw) {
      const result = await readResponse(resultRaw);
      const videoUrl = result.data ? extractFalVideoUrl(result.data) : undefined;
      if (videoUrl) {
        const actualDuration = result.data ? (extractFalDuration(result.data) ?? durationSec) : durationSec;
        await logFalUsage(videoModel, actualDuration, resolution);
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
