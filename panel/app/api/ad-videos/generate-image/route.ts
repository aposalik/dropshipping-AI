import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { logUsage } from '@/lib/usage';

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { prompt, productImageUrl, avatarReferenceUrl } = await req.json();
  if (!prompt?.trim()) return NextResponse.json({ error: 'Prompt required' }, { status: 400 });

  const settings = getSettings();
  const apiKey = settings['openai_api_key'];
  if (!apiKey) return NextResponse.json({ error: 'OpenAI API key not set in Settings' }, { status: 400 });

  // Instruction prepended when product reference is provided — tells the model to preserve product appearance exactly
  const PRODUCT_PRESERVE =
    'IMPORTANT: The reference image shows the exact product. You MUST preserve every visual detail of this product (colors, patterns, materials, shape, branding, proportions) exactly as shown. Do not redesign, recolor, reinterpret, or generalize the product. The product in the generated image must be visually identical to the reference. Your task is to place this exact product into the described scene.\n\n';

  // Instruction prepended when avatar reference is provided — keeps the same person across scenes
  const AVATAR_PRESERVE =
    'IMPORTANT: The reference image shows the exact person who appears in this ad. You MUST preserve their appearance exactly — same face, skin tone, hair color, hair style, body type, and outfit. Show this SAME PERSON in the new scene described below. Only their action, expression, camera angle, or setting should differ. Do not change who the person is or how they look.\n\n';

  try {
    let b64: string | undefined;

    const referenceUrl = avatarReferenceUrl || productImageUrl;
    const preserveInstruction = avatarReferenceUrl ? AVATAR_PRESERVE : PRODUCT_PRESERVE;

    if (referenceUrl) {
      // Use gpt-image-1 edits endpoint with reference image
      const imgRes = await fetch(referenceUrl);
      if (!imgRes.ok) throw new Error(`Could not fetch reference image: ${imgRes.status}`);
      const imgBuffer = await imgRes.arrayBuffer();
      const imgBlob = new Blob([new Uint8Array(imgBuffer)], { type: 'image/jpeg' });

      const form = new FormData();
      form.append('model', 'gpt-image-1');
      form.append('prompt', preserveInstruction + prompt);
      form.append('size', '1024x1536'); // portrait — gpt-image-1 doesn't support 1024x1792
      form.append('n', '1');
      form.append('quality', 'high'); // high quality for product fidelity
      form.append('image', imgBlob, 'product.jpg');

      const res = await fetch('https://api.openai.com/v1/images/edits', {
        method: 'POST',
        headers: { Authorization: `Bearer ${apiKey}` },
        body: form,
      });

      const data = await res.json() as {
        data?: { b64_json?: string; url?: string }[];
        error?: { message: string };
      };

      if (!res.ok || data.error) throw new Error(data.error?.message ?? `OpenAI error ${res.status}`);
      b64 = data.data?.[0]?.b64_json;
    } else {
      // No reference image — use gpt-image-1 text-to-image
      const res = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${apiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model: 'gpt-image-1',
          prompt,
          n: 1,
          size: '1024x1536', // portrait — gpt-image-1's closest to 9:16
          quality: 'medium',
        }),
      });

      const data = await res.json() as {
        data?: { b64_json?: string; url?: string }[];
        error?: { message: string };
      };

      if (!res.ok || data.error) throw new Error(data.error?.message ?? `OpenAI error ${res.status}`);
      b64 = data.data?.[0]?.b64_json;
    }

    if (!b64) throw new Error('No image data in response');

    const url = `data:image/png;base64,${b64}`;
    logUsage('openai', 'ad-image-generated', { images: 1 });
    return NextResponse.json({ url });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Image generation failed' },
      { status: 500 },
    );
  }
}
