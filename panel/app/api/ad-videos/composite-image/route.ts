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

// Convert a URL or existing base64 data URL to a Blob for FormData
async function toBlob(urlOrData: string, filename: string): Promise<Blob> {
  if (urlOrData.startsWith('data:')) {
    const [header, b64] = urlOrData.split(',');
    const mime = header.match(/data:([^;]+)/)?.[1] ?? 'image/png';
    const binary = Buffer.from(b64, 'base64');
    return new Blob([binary], { type: mime });
  }
  const res = await fetch(urlOrData);
  if (!res.ok) throw new Error(`Could not fetch image ${filename}: ${res.status}`);
  const buffer = await res.arrayBuffer();
  const ct = res.headers.get('content-type') ?? 'image/jpeg';
  return new Blob([new Uint8Array(buffer)], { type: ct });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { avatarImageUrl, productImageUrl, avatarDescription, productTitle, templateType, aspectRatio } = await req.json();

  if (!avatarImageUrl || !productImageUrl) {
    return NextResponse.json({ error: 'avatarImageUrl and productImageUrl required' }, { status: 400 });
  }

  const settings = getSettings();
  const openaiKey = settings['openai_api_key'];
  if (!openaiKey) return NextResponse.json({ error: 'OpenAI API key not set' }, { status: 400 });

  const compositePrompt = `Create a UGC-style composite image for a ${templateType || 'Product in Hand'} ad.

The person in the image: ${avatarDescription || 'A relatable everyday person holding the product'}
Product: ${productTitle || 'the product shown in the reference'}

IMPORTANT RULES:
- Preserve the person's face, skin tone, hair, and appearance exactly as in the avatar reference
- Preserve the product's exact appearance — colors, shape, branding, packaging — exactly as shown
- The person should be naturally interacting with or holding the product
- Setting: bright, clean lifestyle environment (kitchen counter, desk, outdoor, or neutral background)
- Style: authentic UGC look — natural light, iPhone-quality, candid feel, not a studio shot
- Portrait orientation, 9:16 aspect ratio framing
- Both the person and product clearly visible and well-lit
- SFW, no text overlays`;

  try {
    const [avatarBlob, productBlob] = await Promise.all([
      toBlob(avatarImageUrl, 'avatar.png'),
      toBlob(productImageUrl, 'product.jpg'),
    ]);

    const form = new FormData();
    form.append('model', 'gpt-image-2');
    form.append('prompt', compositePrompt);
    // Portrait for 9:16 (TikTok/Reels), landscape for 16:9 (YouTube/ads)
    const imageSize = aspectRatio === '16:9' ? '1536x1024' : '1024x1536';
    form.append('size', imageSize);
    form.append('n', '1');
    form.append('quality', 'high');
    // Primary reference: avatar (gpt-image-2 edits endpoint accepts multiple images)
    form.append('image[]', avatarBlob, 'avatar.png');
    form.append('image[]', productBlob, 'product.jpg');

    const res = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}` },
      body: form,
    });

    const data = await res.json() as {
      data?: { b64_json?: string }[];
      error?: { message: string };
    };

    if (!res.ok || data.error) throw new Error(data.error?.message ?? `OpenAI error ${res.status}`);

    const b64 = data.data?.[0]?.b64_json;
    if (!b64) throw new Error('No image data in response');

    logUsage('openai', 'composite-image-generated', { images: 1 });
    return NextResponse.json({ imageUrl: `data:image/png;base64,${b64}` });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Composite image generation failed' },
      { status: 500 },
    );
  }
}
