import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';
import { createHash } from 'crypto';

interface ProductAnalysis {
  productName: string;
  productDescription: string;
  headline: string;
  badge: string;
  bulletPoints: string[];
  trustSignal: string;
  backgroundStyle: string;
  props: string;
  colorScheme: string;
}

const ANALYSIS_PROMPT = `You are a world-class e-commerce ad creative director. Analyze this product image and return ONLY a valid JSON object — no explanation, no markdown, just the JSON.

{
  "productName": "exact product name",
  "productDescription": "one sentence describing the product — shape, material, key visual details",
  "headline": "3-5 word punchy benefit headline in ALL CAPS (e.g. RIDE PAIN-FREE, FADE SPOTS FAST, SLEEP DEEPER TONIGHT)",
  "badge": "short credibility badge text (e.g. RATED #1 BY CYCLISTS, CLINICALLY APPROVED, BEST SELLER 2025)",
  "bulletPoints": ["✓ Key benefit 1", "✓ Key benefit 2", "✓ Key benefit 3"],
  "trustSignal": "trust signal text (e.g. 30-Day Money Back Guarantee, Free Shipping Worldwide)",
  "backgroundStyle": "describe the ideal ad background for this product — color, texture, mood, any environmental elements that reinforce the product story. Must be LIGHT and bright, no dark backgrounds.",
  "props": "describe 2-3 contextual props to place around the product that visually reinforce what it does (e.g. for a serum: orange slices and dark stones; for a saddle: cycling gloves and wheel edge)",
  "colorScheme": "describe the full color palette for the ad — background color, accent color, text color, CTA button color. Keep it light, premium, and product-appropriate."
}`;

function buildAdPrompt(a: ProductAnalysis, aspectRatio: string): string {
  const isSquare = aspectRatio === '1:1';
  return `Professional e-commerce product advertisement image.

PRODUCT: ${a.productName}. ${a.productDescription}. Placed as the dominant hero element — large, sharp, photorealistic, slightly angled at 3/4 view. Positioned center-right of the frame. Preserve every visual detail of the product exactly as it appears.

BACKGROUND & SETTING: ${a.backgroundStyle}. Light, airy, premium feel. No dark backgrounds whatsoever.

PROPS: ${a.props}. Props are placed naturally around the product at different depths to create visual storytelling.

LIGHTING: Soft professional studio lighting from slightly above-left. Clean crisp highlights on product edges. Soft natural shadows beneath and behind. Product looks premium, polished, and inviting.

TEXT OVERLAYS:
- Top-left corner: Bold rounded navy/dark pill-shaped badge reading "${a.badge}"
- Left side upper area: Large bold dark headline "${a.headline}"
- Below headline: Three benefit lines — ${a.bulletPoints.map(b => `"${b}"`).join(', ')}
- Bottom-left: Small elegant text "${a.trustSignal}"
- Bottom-right: Solid colored rounded button with white bold text "SHOP NOW"

COLOR SCHEME: ${a.colorScheme}. Clean, modern, high-end DTC brand feel. Light background only.

COMPOSITION: ${isSquare ? 'Square 1:1 format.' : 'Portrait 3:4 format.'} Product large in center-right (60% of frame). Text hierarchy on left third. Badge at top-left. CTA button at bottom-right. Benefit bullets in middle-left. Generous white space. Photorealistic, no AI artifacts, no distorted text.`;
}

async function uploadToCloudinary(
  b64: string,
  cloudName: string,
  apiKey: string,
  apiSecret: string,
): Promise<string> {
  const timestamp = Math.round(Date.now() / 1000);
  const folder = 'ad-images';
  const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
  const signature = createHash('sha1').update(paramsToSign + apiSecret).digest('hex');

  const form = new FormData();
  form.append('file', `data:image/png;base64,${b64}`);
  form.append('api_key', apiKey);
  form.append('timestamp', String(timestamp));
  form.append('signature', signature);
  form.append('folder', folder);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
    method: 'POST',
    body: form,
  });

  const data = await res.json() as { secure_url?: string; error?: { message: string } };
  if (!res.ok || data.error) throw new Error(data.error?.message ?? `Cloudinary upload failed (${res.status})`);
  if (!data.secure_url) throw new Error('No URL returned from Cloudinary');
  return data.secure_url;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { imageUrl, imageBase64, imageMimeType, aspectRatio = '3:4' } = await req.json() as {
    imageUrl?: string;
    imageBase64?: string;
    imageMimeType?: string;
    aspectRatio?: '1:1' | '3:4' | '9:16';
  };

  if (!imageUrl && !imageBase64) {
    return NextResponse.json({ error: 'Provide imageUrl or imageBase64' }, { status: 400 });
  }

  const settings = await getSettings();
  const openaiKey = settings['openai_api_key'];
  const cloudName = settings['cloudinary_cloud_name'];
  const cloudApiKey = settings['cloudinary_api_key'];
  const cloudApiSecret = settings['cloudinary_api_secret'];

  if (!openaiKey) return NextResponse.json({ error: 'OpenAI API key not set in Settings' }, { status: 400 });
  if (!cloudName || !cloudApiKey || !cloudApiSecret) {
    return NextResponse.json({ error: 'Cloudinary credentials not configured in Settings' }, { status: 400 });
  }

  try {
    // --- Step 1: Get image as base64 ---
    let b64: string;
    let mimeType: string;

    if (imageBase64) {
      b64 = imageBase64;
      mimeType = imageMimeType ?? 'image/jpeg';
    } else {
      const imgRes = await fetch(imageUrl!);
      if (!imgRes.ok) throw new Error(`Could not fetch image: ${imgRes.status}`);
      const contentType = imgRes.headers.get('content-type') ?? 'image/jpeg';
      mimeType = contentType.split(';')[0];
      const buffer = await imgRes.arrayBuffer();
      b64 = Buffer.from(buffer).toString('base64');
    }

    // --- Step 2: Analyze product with GPT-4o vision ---
    const analysisRes = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: 'gpt-4o',
        max_tokens: 800,
        response_format: { type: 'json_object' },
        messages: [{
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: `data:${mimeType};base64,${b64}`, detail: 'low' } },
            { type: 'text', text: ANALYSIS_PROMPT },
          ],
        }],
      }),
    });

    const analysisData = await analysisRes.json() as {
      choices?: { message: { content: string } }[];
      error?: { message: string };
      usage?: { prompt_tokens: number; completion_tokens: number };
    };

    if (!analysisRes.ok || analysisData.error) {
      throw new Error(analysisData.error?.message ?? `GPT-4o analysis failed (${analysisRes.status})`);
    }

    logUsage('openai', 'ad-image-analysis', {
      tokensIn: analysisData.usage?.prompt_tokens ?? 0,
      tokensOut: analysisData.usage?.completion_tokens ?? 0,
    });

    const analysis: ProductAnalysis = JSON.parse(analysisData.choices![0].message.content);

    // --- Step 3: Build the ad prompt ---
    const adPrompt = buildAdPrompt(analysis, aspectRatio);

    // --- Step 4: Generate ad image with gpt-image-1 ---
    const sizeMap: Record<string, string> = {
      '1:1': '1024x1024',
      '3:4': '1024x1536',
      '9:16': '1024x1536',
    };
    const size = sizeMap[aspectRatio] ?? '1024x1536';

    const PRODUCT_PRESERVE =
      'IMPORTANT: The reference image shows the exact product. Preserve every visual detail — colors, materials, shape, branding, proportions — exactly as shown. Place this exact product into the ad scene described below.\n\n';

    const imgBlob = new Blob([Buffer.from(b64, 'base64')], { type: mimeType });
    const form = new FormData();
    form.append('model', 'gpt-image-1');
    form.append('prompt', PRODUCT_PRESERVE + adPrompt);
    form.append('size', size);
    form.append('n', '1');
    form.append('quality', 'high');
    form.append('image', imgBlob, 'product.jpg');

    const genRes = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}` },
      body: form,
    });

    const genData = await genRes.json() as {
      data?: { b64_json?: string }[];
      error?: { message: string };
    };

    if (!genRes.ok || genData.error) throw new Error(genData.error?.message ?? `Image generation failed (${genRes.status})`);

    const generatedB64 = genData.data?.[0]?.b64_json;
    if (!generatedB64) throw new Error('No image returned from OpenAI');

    logUsage('openai', 'ad-image-generated', { images: 1 });

    // --- Step 5: Upload to Cloudinary ---
    const cloudinaryUrl = await uploadToCloudinary(generatedB64, cloudName, cloudApiKey, cloudApiSecret);

    return NextResponse.json({ cloudinaryUrl, analysis, prompt: adPrompt });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Ad generation failed' },
      { status: 500 },
    );
  }
}
