import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { logUsage, logFalUsage } from '@/lib/usage';

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

const FAL_MODELS: Record<string, string> = {
  'fal-flux-schnell': 'fal-ai/flux/schnell',
  'fal-flux-dev': 'fal-ai/flux/dev',
  'fal-flux-pro': 'fal-ai/flux-pro/v1.1',
};

async function uploadToCloudinary(base64: string, settings: Record<string, string>): Promise<string | null> {
  const cloudName = settings['cloudinary_cloud_name'];
  const cloudKey = settings['cloudinary_api_key'];
  const cloudSecret = settings['cloudinary_api_secret'];
  if (!cloudName || !cloudKey || !cloudSecret) return null;

  const timestamp = Math.round(Date.now() / 1000);
  const folder = 'preplarge/generated';
  const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
  const { createHash } = await import('crypto');
  const signature = createHash('sha1').update(paramsToSign + cloudSecret).digest('hex');

  const fd = new FormData();
  fd.append('file', `data:image/png;base64,${base64}`);
  fd.append('timestamp', String(timestamp));
  fd.append('signature', signature);
  fd.append('api_key', cloudKey);
  fd.append('folder', folder);

  const upRes = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
    method: 'POST',
    body: fd,
  });
  const upData = await upRes.json();
  return upData.secure_url || null;
}

async function generateWithFal(prompt: string, format: string, model: string, falKey: string): Promise<{ url: string }> {
  const falModel = FAL_MODELS[model];
  if (!falModel) throw new Error(`Unknown fal.ai model: ${model}`);

  const imageSize = format === '16:9'
    ? { width: 1536, height: 1024 }
    : { width: 1024, height: 1536 };

  const submitRes = await fetch(`https://queue.fal.run/${falModel}`, {
    method: 'POST',
    headers: {
      'Authorization': `Key ${falKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      prompt,
      image_size: imageSize,
      num_images: 1,
    }),
  });

  const submitData = await submitRes.json();
  if (!submitRes.ok) throw new Error(submitData.detail || `fal.ai submit failed: ${submitRes.status}`);

  const statusUrl = submitData.response_url || submitData.status_url;
  if (!statusUrl) throw new Error('No status URL returned from fal.ai');

  for (let i = 0; i < 60; i++) {
    const res = await fetch(statusUrl, {
      headers: { 'Authorization': `Key ${falKey}` },
    });
    const data = await res.json();
    if (data.status === 'COMPLETED') {
      const imgUrl = data.images?.[0]?.url || data.output?.images?.[0]?.url;
      if (!imgUrl) throw new Error('No image URL in fal.ai result');
      return { url: imgUrl };
    }
    if (data.status === 'FAILED') throw new Error(data.error || 'fal.ai image generation failed');
    await new Promise(r => setTimeout(r, 2000));
  }
  throw new Error('fal.ai image generation timed out');
}

async function generateWithOpenAI(prompt: string, format: string, apiKey: string): Promise<{ base64: string }> {
  const size = format === '16:9' ? '1536x1024' : '1024x1536';
  const res = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      model: 'gpt-image-2',
      prompt,
      n: 1,
      size,
      quality: 'high',
    }),
  });
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message ?? 'OpenAI image generation failed');
  const imageData = data.data?.[0];
  if (!imageData?.b64_json) throw new Error('No image returned from OpenAI');
  return { base64: imageData.b64_json };
}

async function generateWithReplicateImagen(prompt: string, format: string, apiKey: string): Promise<{ url: string }> {
  const predRes = await fetch('https://api.replicate.com/v1/models/google/imagen-4-ultra/predictions', {
    method: 'POST',
    headers: {
      'Authorization': `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({
      input: {
        prompt,
        aspect_ratio: format === '16:9' ? '16:9' : '9:16',
        safety_filter_level: 'block_only_high',
      },
    }),
  });
  const predData = await predRes.json();
  if (!predRes.ok) throw new Error(predData.detail || 'Replicate prediction failed');

  const getUrl = predData.urls?.get;
  if (!getUrl) throw new Error('No prediction URL returned from Replicate');

  for (let i = 0; i < 60; i++) {
    const res = await fetch(getUrl, {
      headers: { 'Authorization': `Bearer ${apiKey}` },
    });
    const data = await res.json();
    if (data.status === 'succeeded') {
      const outputUrl = Array.isArray(data.output) ? data.output[0] : data.output;
      if (!outputUrl) throw new Error('No output URL from Replicate');
      return { url: outputUrl };
    }
    if (data.status === 'failed') throw new Error(data.error || 'Replicate prediction failed');
    await new Promise(r => setTimeout(r, 3000));
  }
  throw new Error('Replicate prediction timed out');
}

async function generateWithGoogle(prompt: string, format: string, apiKey: string): Promise<{ base64: string }> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/imagen-4:predict?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        instances: [{ prompt }],
        parameters: {
          sampleCount: 1,
          aspectRatio: format === '16:9' ? '16:9' : '9:16',
        },
      }),
    }
  );
  const data = await res.json();
  if (!res.ok) throw new Error(data.error?.message ?? 'Google Imagen failed');
  const prediction = data.predictions?.[0];
  if (!prediction?.bytesBase64Encoded) throw new Error('No image returned from Imagen');
  return { base64: prediction.bytesBase64Encoded };
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { prompt, format, model } = await req.json();
  if (!prompt?.trim()) {
    return NextResponse.json({ error: 'Image prompt required' }, { status: 400 });
  }

  const settings = getSettings();
  const selectedModel = model || 'fal-flux-schnell';

  try {
    if (selectedModel in FAL_MODELS) {
      const falKey = settings['fal_api_key'];
      if (!falKey) return NextResponse.json({ error: 'fal.ai API key not configured. Add it in Settings.' }, { status: 400 });

      const result = await generateWithFal(prompt, format || '9:16', selectedModel, falKey);
      logFalUsage(selectedModel, 1, format === '16:9' ? '1536x1024' : '1024x1536');
      return NextResponse.json({ url: result.url, provider: selectedModel });
    }

    if (selectedModel === 'gpt-image') {
      const openaiKey = settings['openai_api_key'];
      if (!openaiKey) return NextResponse.json({ error: 'OpenAI API key not configured. Add it in Settings.' }, { status: 400 });

      const result = await generateWithOpenAI(prompt, format || '9:16', openaiKey);
      const cloudUrl = await uploadToCloudinary(result.base64, settings);
      logUsage('openai', 'preplarge-image', { images: 1 });
      return NextResponse.json({
        url: cloudUrl || `data:image/png;base64,${result.base64}`,
        provider: 'gpt-image-2',
      });
    }

    if (selectedModel === 'imagen-4-ultra') {
      const replicateKey = settings['replicate_api_key'];
      if (!replicateKey) return NextResponse.json({ error: 'Replicate API key not configured. Add it in Settings.' }, { status: 400 });

      const result = await generateWithReplicateImagen(prompt, format || '9:16', replicateKey);
      logUsage('openai', 'preplarge-image-imagen-ultra', { images: 1 });
      return NextResponse.json({ url: result.url, provider: 'imagen-4-ultra' });
    }

    if (selectedModel === 'imagen-4') {
      const googleKey = settings['google_api_key'];
      if (!googleKey) return NextResponse.json({ error: 'Google API key not configured. Add it in Settings.' }, { status: 400 });

      const result = await generateWithGoogle(prompt, format || '9:16', googleKey);
      const cloudUrl = await uploadToCloudinary(result.base64, settings);
      logUsage('openai', 'preplarge-image', { images: 1 });
      return NextResponse.json({
        url: cloudUrl || `data:image/png;base64,${result.base64}`,
        provider: 'imagen-4',
      });
    }

    return NextResponse.json({ error: `Unknown model: ${selectedModel}` }, { status: 400 });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
