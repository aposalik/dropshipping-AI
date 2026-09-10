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

interface GoogleModelSpec {
  provider: 'google';
  googleModel: string;      // e.g. veo-3.1-fast-generate-preview
  hasAudio: boolean;
  defaultResolution: string;
  buildBody(p: BuildBodyParams & { imageBase64?: string; imageMimeType?: string }): Record<string, unknown>;
}

interface StubModelSpec {
  provider: 'stub';
  errorMsg: string;
}

type ModelSpec = FalModelSpec | ReplicateModelSpec | MuApiModelSpec | GoogleModelSpec | StubModelSpec;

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
  'veo-3.1-fast': {
    provider: 'google',
    googleModel: 'veo-3.1-fast-generate-preview',
    hasAudio: true,
    defaultResolution: '720p',
    buildBody({ prompt, durationSec, aspectRatio, imageBase64, imageMimeType }) {
      const duration = [4, 6, 8].includes(Math.round(durationSec))
        ? Math.round(durationSec)
        : (durationSec >= 7 ? 8 : durationSec >= 5 ? 6 : 4);
      const instance: Record<string, unknown> = { prompt };
      if (imageBase64) {
        // Gemini API renamed `imageBytes` → `bytesBase64Encoded`.
        instance.image = {
          bytesBase64Encoded: imageBase64,
          mimeType: imageMimeType ?? 'image/jpeg',
        };
      }
      // Veo 3.1 fast: audio is baked automatically, no toggle. `personGeneration`
      // and `sampleCount` also removed — Google rejects them in the current API.
      return {
        instances: [instance],
        parameters: {
          aspectRatio: aspectRatio === '9:16' ? '9:16' : '16:9',
          durationSeconds: duration,
        },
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

  // ── Google Veo provider ───────────────────────────────────────────────────
  if (spec.provider === 'google') {
    const googleKey = settings['gemini_api_key'] || settings['google_api_key'];
    if (!googleKey) {
      return NextResponse.json({
        error: 'Gemini API key not set. Go to Settings → AI API Keys → Gemini API Key (get one at aistudio.google.com/apikey).',
      }, { status: 400 });
    }

    // Fetch composite image and convert to base64 for Veo's image-to-video
    let imageBase64: string | undefined;
    let imageMimeType: string | undefined;
    if (compositeImageUrl) {
      try {
        const imgRes = await fetch(compositeImageUrl);
        if (!imgRes.ok) throw new Error(`HTTP ${imgRes.status}`);
        const buf = await imgRes.arrayBuffer();
        imageBase64 = Buffer.from(buf).toString('base64');
        imageMimeType = imgRes.headers.get('content-type') || 'image/jpeg';
      } catch (e: any) {
        return NextResponse.json({
          error: `Failed to fetch composite image for Veo: ${e.message}`,
        }, { status: 500 });
      }
    }

    const body = spec.buildBody({
      prompt: videoPrompt,
      durationSec,
      aspectRatio: aspectRatio ?? '9:16',
      generateAudio: generateAudio !== false,
      imageBase64,
      imageMimeType,
    });

    const submitRaw = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/${spec.googleModel}:predictLongRunning`,
      {
        method: 'POST',
        headers: {
          'x-goog-api-key': googleKey,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify(body),
      }
    ).catch(e => { throw new Error(`Google Veo submit network error: ${e.message}`); });

    const submit = await readResponse(submitRaw);
    if (!submit.ok || !submit.data) {
      return NextResponse.json({
        error: `Google Veo submit failed (HTTP ${submit.status}): ${submit.text.slice(0, 300)}`,
      }, { status: 500 });
    }

    const operationName = submit.data['name'] as string | undefined;
    if (!operationName) {
      return NextResponse.json({
        error: `No operation name from Google Veo: ${submit.text.slice(0, 300)}`,
      }, { status: 500 });
    }

    return NextResponse.json({
      requestId: operationName,
      provider: 'google',
      model: spec.googleModel,
      videoModel,
      resolution: spec.defaultResolution,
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

  // ── Google Veo polling ────────────────────────────────────────────────────
  if (provider === 'google') {
    const googleKey = settings['gemini_api_key'] || settings['google_api_key'];
    if (!googleKey) return NextResponse.json({ error: 'Gemini API key not set' }, { status: 400 });

    // requestId here is the full operation name (e.g. "models/veo-.../operations/abc")
    const opRaw = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/${requestId}`,
      { headers: { 'x-goog-api-key': googleKey } }
    ).catch(e => { throw new Error(`Google Veo poll network error: ${e.message}`); });

    const op = await readResponse(opRaw);
    if (!op.ok || !op.data) {
      return NextResponse.json({
        status: 'FAILED',
        error: `Google Veo poll failed (HTTP ${op.status}): ${op.text.slice(0, 300)}`,
      });
    }

    const opError = op.data['error'] as Record<string, unknown> | undefined;
    if (opError) {
      const msg = (opError['message'] as string) ?? JSON.stringify(opError);
      return NextResponse.json({ status: 'FAILED', error: `Google Veo error: ${msg}` });
    }

    const done = op.data['done'] === true;
    if (!done) return NextResponse.json({ status: 'IN_PROGRESS' });

    // Done — dig out the video URI
    const opResponse = op.data['response'] as Record<string, unknown> | undefined;
    const generateVideoResponse = opResponse?.['generateVideoResponse'] as Record<string, unknown> | undefined;
    const samples = generateVideoResponse?.['generatedSamples'] as Array<Record<string, unknown>> | undefined;
    const firstVideo = samples?.[0]?.['video'] as Record<string, unknown> | undefined;
    const videoUri = (firstVideo?.['uri'] as string | undefined)
                  ?? (firstVideo?.['url'] as string | undefined);

    if (!videoUri) {
      return NextResponse.json({
        status: 'FAILED',
        error: `No video URI in Veo response: ${op.text.slice(0, 400)}`,
      });
    }

    // Veo's URI requires the API key to download. Download server-side, upload
    // to Cloudinary so the browser can play it without exposing the API key.
    const cloudName = settings['cloudinary_cloud_name'];
    const cldApiKey = settings['cloudinary_api_key'];
    const cldApiSecret = settings['cloudinary_api_secret'];

    if (!cloudName || !cldApiKey || !cldApiSecret) {
      return NextResponse.json({
        status: 'FAILED',
        error: 'Veo generated a video but Cloudinary is not configured. Add Cloudinary credentials in Settings so we can rehost the video.',
      });
    }

    try {
      const dlUrl = videoUri.includes('?') ? `${videoUri}&key=${googleKey}` : `${videoUri}?key=${googleKey}`;
      const dl = await fetch(dlUrl);
      if (!dl.ok) throw new Error(`download HTTP ${dl.status}`);
      const videoBuf = Buffer.from(await dl.arrayBuffer());

      const timestamp = Math.round(Date.now() / 1000);
      const folder = 'veo-generations';
      const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
      const signature = (await import('crypto')).createHash('sha1').update(paramsToSign + cldApiSecret).digest('hex');

      const form = new FormData();
      form.append('file', new Blob([new Uint8Array(videoBuf)], { type: 'video/mp4' }), 'veo.mp4');
      form.append('api_key', cldApiKey);
      form.append('timestamp', String(timestamp));
      form.append('signature', signature);
      form.append('folder', folder);

      const cldRaw = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/video/upload`, {
        method: 'POST',
        body: form,
      });
      const cld = await readResponse(cldRaw);
      const secureUrl = cld.data?.['secure_url'] as string | undefined;
      if (!secureUrl) throw new Error(`Cloudinary upload failed: ${cld.text.slice(0, 200)}`);

      await logFalUsage(videoModel, durationSec, resolution);
      return NextResponse.json({ status: 'COMPLETED', videoUrl: secureUrl });
    } catch (e: any) {
      return NextResponse.json({
        status: 'FAILED',
        error: `Failed to rehost Veo video to Cloudinary: ${e.message}`,
      });
    }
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
