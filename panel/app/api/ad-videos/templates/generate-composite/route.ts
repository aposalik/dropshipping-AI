import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';

// POST body: { prompt: string, imageUrls: string[], imageModel: string, aspectRatio?: '9:16'|'16:9' }
// Returns: { imageUrl: string }
//
// Runs the chosen image model with the given prompt and reference images,
// uploads the result to Cloudinary, returns the public URL. Used by the
// Templates recreate flow — the prompt is the interpolated compositePrompt
// from the template's workflow_json.
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const {
    prompt,
    imageUrls,
    imageModel,
    aspectRatio = '9:16',
  } = await req.json() as {
    prompt: string;
    imageUrls: string[];
    imageModel: string;
    aspectRatio?: '9:16' | '16:9';
  };

  if (!prompt || !Array.isArray(imageUrls) || imageUrls.length === 0 || !imageModel) {
    return NextResponse.json({ error: 'prompt, imageUrls[] and imageModel are required' }, { status: 400 });
  }

  const settings = await getSettings();

  let generatedBytes: Buffer;
  let mimeType = 'image/png';

  try {
    if (imageModel === 'gpt-image-2') {
      const openaiKey = settings['openai_api_key'];
      if (!openaiKey) return NextResponse.json({ error: 'OpenAI API key not set in Settings' }, { status: 400 });

      const form = new FormData();
      form.append('model', 'gpt-image-2');
      form.append('prompt', prompt);
      form.append('size', aspectRatio === '16:9' ? '1536x1024' : '1024x1536');

      // Attach reference images
      for (let i = 0; i < Math.min(imageUrls.length, 5); i++) {
        const res = await fetch(imageUrls[i]);
        if (!res.ok) throw new Error(`Failed to fetch reference image ${i}: HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        const type = res.headers.get('content-type') || 'image/jpeg';
        form.append('image[]', new Blob([new Uint8Array(buf)], { type }), `ref-${i}.jpg`);
      }

      const openaiRes = await fetch('https://api.openai.com/v1/images/edits', {
        method: 'POST',
        headers: { Authorization: `Bearer ${openaiKey}` },
        body: form,
      });
      const data = await openaiRes.json();
      if (!openaiRes.ok) {
        throw new Error(`OpenAI error (HTTP ${openaiRes.status}): ${data.error?.message ?? JSON.stringify(data).slice(0, 300)}`);
      }
      const b64 = data.data?.[0]?.b64_json as string | undefined;
      if (!b64) throw new Error('No image returned from OpenAI');
      generatedBytes = Buffer.from(b64, 'base64');
      mimeType = 'image/png';
      await logUsage('openai', 'template-composite', { tokensIn: 0, tokensOut: 0 });
    } else if (imageModel === 'gemini-3.1-flash-image') {
      const geminiKey = settings['gemini_api_key'] || settings['google_api_key'];
      if (!geminiKey) return NextResponse.json({ error: 'Gemini API key not set in Settings' }, { status: 400 });

      // Build inline_data parts from each reference image
      const parts: Array<Record<string, unknown>> = [{ text: prompt }];
      for (const url of imageUrls.slice(0, 5)) {
        const res = await fetch(url);
        if (!res.ok) throw new Error(`Failed to fetch reference image: HTTP ${res.status}`);
        const buf = Buffer.from(await res.arrayBuffer());
        const type = res.headers.get('content-type') || 'image/jpeg';
        parts.push({ inline_data: { mime_type: type, data: buf.toString('base64') } });
      }

      const gRes = await fetch(
        'https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-image:generateContent',
        {
          method: 'POST',
          headers: { 'x-goog-api-key': geminiKey, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            contents: [{ role: 'user', parts }],
            generationConfig: { responseModalities: ['IMAGE'] },
          }),
        },
      );
      const data = await gRes.json();
      if (!gRes.ok) {
        throw new Error(`Gemini error (HTTP ${gRes.status}): ${data.error?.message ?? JSON.stringify(data).slice(0, 300)}`);
      }
      // Dig out the returned image bytes
      const cands = data.candidates as Array<Record<string, unknown>> | undefined;
      const cparts = (cands?.[0]?.content as Record<string, unknown> | undefined)?.parts as Array<Record<string, unknown>> | undefined;
      const imgPart = cparts?.find(p => p['inline_data'] || p['inlineData']);
      const inline = (imgPart?.['inline_data'] ?? imgPart?.['inlineData']) as Record<string, string> | undefined;
      const b64 = inline?.['data'];
      if (!b64) throw new Error(`No image returned from Gemini: ${JSON.stringify(data).slice(0, 300)}`);
      generatedBytes = Buffer.from(b64, 'base64');
      mimeType = inline?.['mime_type'] || inline?.['mimeType'] || 'image/jpeg';
      await logUsage('google', 'template-composite', { tokensIn: 0, tokensOut: 0 });
    } else {
      return NextResponse.json(
        { error: `Image model "${imageModel}" is not supported in the Templates flow yet. Currently supported: gpt-image-2, gemini-3.1-flash-image.` },
        { status: 400 },
      );
    }
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Composite generation failed' }, { status: 500 });
  }

  // Upload the generated image to Cloudinary so the video model can fetch it
  const cloudName = settings['cloudinary_cloud_name'];
  const cldApiKey = settings['cloudinary_api_key'];
  const cldApiSecret = settings['cloudinary_api_secret'];
  if (!cloudName || !cldApiKey || !cldApiSecret) {
    return NextResponse.json(
      { error: 'Cloudinary credentials not configured — needed to store the generated composite.' },
      { status: 400 },
    );
  }

  try {
    const timestamp = Math.round(Date.now() / 1000);
    const folder = 'ugc-composites';
    const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
    const signature = createHash('sha1').update(paramsToSign + cldApiSecret).digest('hex');

    const form = new FormData();
    form.append('file', new Blob([new Uint8Array(generatedBytes)], { type: mimeType }), 'composite.png');
    form.append('api_key', cldApiKey);
    form.append('timestamp', String(timestamp));
    form.append('signature', signature);
    form.append('folder', folder);

    const cldRes = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
      method: 'POST',
      body: form,
    });
    const cld = await cldRes.json();
    if (!cldRes.ok) throw new Error(`Cloudinary error (HTTP ${cldRes.status}): ${JSON.stringify(cld).slice(0, 200)}`);

    return NextResponse.json({ imageUrl: cld.secure_url });
  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Cloudinary upload failed' }, { status: 500 });
  }
}
