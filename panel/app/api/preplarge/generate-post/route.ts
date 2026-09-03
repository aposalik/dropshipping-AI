import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';
import {
  composePost, normalizeSpec, outputSize, ensureFonts,
  HOUSE_SPEC, type LayoutSpec,
} from '@/lib/post-composer';

export const maxDuration = 300;

/* ─── Cloudinary ──────────────────────────────────────────────── */
async function uploadToCloudinary(buffer: Buffer, settings: Record<string, string>): Promise<string | null> {
  const cloudName = settings['cloudinary_cloud_name'];
  const cloudKey = settings['cloudinary_api_key'];
  const cloudSecret = settings['cloudinary_api_secret'];
  if (!cloudName || !cloudKey || !cloudSecret) return null;

  const timestamp = Math.round(Date.now() / 1000);
  const folder = 'preplarge/posts';
  const signature = createHash('sha1')
    .update(`folder=${folder}&timestamp=${timestamp}${cloudSecret}`).digest('hex');

  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(buffer)], { type: 'image/png' }), 'post.png');
  fd.append('timestamp', String(timestamp));
  fd.append('signature', signature);
  fd.append('api_key', cloudKey);
  fd.append('folder', folder);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
    method: 'POST', body: fd,
  });
  const data = await res.json() as { secure_url?: string };
  return data.secure_url || null;
}

/* ─── Types ───────────────────────────────────────────────────── */
interface PostPlan {
  headline: string;
  subtext: string;
  ctaText: string;
  heroImagePrompt?: string;
}

async function fetchBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`Fetch failed ${res.status} for ${url.slice(0, 80)}`);
  return Buffer.from(await res.arrayBuffer());
}

/* ─── Layer 1: the hero photograph, and NOTHING else ──────────── */
/*
 * The old pipeline asked one model for background + layout + Turkish
 * typography + logo in a single shot. That is why text came out truncated,
 * the CTA pill was empty, and the logo was a redrawn approximation that also
 * got painted onto the cardboard box. Layer 1 now produces a clean plate.
 */
function buildHeroPrompt(plan: PostPlan, spec: LayoutSpec, hasStyleRef: boolean): string {
  return `Produce a single photorealistic editorial photograph for a brand social media post.

SUBJECT:
${plan.heroImagePrompt || 'a modern logistics fulfilment warehouse scene, professional and clean'}

PHOTOGRAPHIC TREATMENT:
${spec.heroTreatment}
${spec.detailedDescription ? `Compositional feel to echo: ${spec.detailedDescription}` : ''}

FRAMING:
Vertical portrait. Keep the ${spec.archetype === 'split-text-photo' ? 'left 45%' : spec.textBlockAnchor === 'bottom' ? 'lower third' : spec.textBlockAnchor === 'top' ? 'upper third' : 'left half'} visually calm and uncluttered — quiet tone, low detail, no important subject matter there. Graphics will be placed over that area later.

${hasStyleRef ? `STYLE REFERENCE:
The attached reference image is provided for PHOTOGRAPHY ONLY — match its lighting, colour grade, contrast, depth of field and camera angle.
Completely ignore any text, logos, buttons, captions or interface elements in the reference. Do not reproduce them.

` : ''}ABSOLUTE PROHIBITIONS — the output must contain NONE of the following:
- No text, letters, words, numbers, captions or watermarks anywhere in the frame
- No logos, brand marks, wordmarks, emblems or icons — not on products, packaging, boxes, vehicles, walls or signage
- No buttons, badges, stickers, banners, frames or user interface elements
- No collage, no split panels, no borders

This is a clean photographic plate. Any text or logo in the output makes it unusable.`;
}

async function generateHero(
  prompt: string, styleRefUrl: string | null, openaiKey: string, model: string,
): Promise<{ buffer: Buffer; tokens: number }> {
  const size = '1024x1536'; // gpt-image only supports 1024x1024 / 1024x1536 / 1536x1024
  let res: Response;

  if (styleRefUrl) {
    const fd = new FormData();
    fd.append('model', model);
    fd.append('prompt', prompt);
    fd.append('size', size);
    fd.append('quality', 'high');
    fd.append('n', '1');
    fd.append('input_fidelity', 'high'); // without this, input detail is largely discarded
    const buf = await fetchBuffer(styleRefUrl);
    fd.append('image[]', new Blob([new Uint8Array(buf)], { type: 'image/png' }), 'style_ref.png');
    res = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST', headers: { Authorization: `Bearer ${openaiKey}` }, body: fd,
    });
  } else {
    res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
      // NOTE: no response_format — gpt-image rejects it and always returns b64_json.
      body: JSON.stringify({ model, prompt, size, quality: 'high', n: 1 }),
    });
  }

  const data = await res.json() as {
    data?: { b64_json?: string }[];
    usage?: { total_tokens?: number };
    error?: { message: string };
  };
  if (!res.ok || data.error) throw new Error(data.error?.message || `OpenAI image error ${res.status}`);
  const b64 = data.data?.[0]?.b64_json;
  if (!b64) throw new Error('OpenAI returned no image');
  return { buffer: Buffer.from(b64, 'base64'), tokens: data.usage?.total_tokens ?? 0 };
}

/* ─── Handler ─────────────────────────────────────────────────── */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const {
    postPlan, heroSource, heroImageUrl, referenceImageUrl,
    referenceAnalysis, libraryUrls, logoUrl, format,
  } = await req.json() as {
    postPlan: PostPlan;
    heroSource?: 'pexels' | 'ai';
    heroImageUrl?: string | null;
    referenceImageUrl?: string | null;
    referenceAnalysis?: unknown;
    libraryUrls?: string[];
    logoUrl?: string | null;
    format?: string;
  };

  if (!postPlan) return NextResponse.json({ error: 'postPlan required' }, { status: 400 });

  const settings = await getSettings();
  const openaiKey = settings['openai_api_key'];

  // The reference now drives the layout literally, instead of being reduced
  // to a light/dark boolean and two hex colours.
  const spec: LayoutSpec = referenceAnalysis ? normalizeSpec(referenceAnalysis) : HOUSE_SPEC;
  const { width, height } = outputSize(format || '3:4');
  const fontsOk = ensureFonts();

  const libImages = (libraryUrls || []).filter(u => /\.(jpg|jpeg|png|gif|webp)(\?|$)/i.test(u));
  const logoSrc = logoUrl || libImages[0] || null;
  const usePexels = heroSource === 'pexels' && !!heroImageUrl;

  try {
    // ── Layer 1 — hero plate ──────────────────────────────────
    let heroBuffer: Buffer;
    let heroOrigin: string;

    if (usePexels) {
      heroBuffer = await fetchBuffer(heroImageUrl!);
      heroOrigin = 'pexels';
    } else {
      if (!openaiKey) {
        return NextResponse.json({ error: 'OpenAI API key not configured in Settings' }, { status: 400 });
      }
      const prompt = buildHeroPrompt(postPlan, spec, !!referenceImageUrl);
      const preferred = settings['preplarge_image_model'] || 'gpt-image-2';
      try {
        const r = await generateHero(prompt, referenceImageUrl || null, openaiKey, preferred);
        heroBuffer = r.buffer; heroOrigin = preferred;
        await logUsage('openai', 'preplarge-post-hero', { tokensIn: 0, tokensOut: r.tokens });
      } catch (e) {
        if (preferred === 'gpt-image-1') throw e;
        const r = await generateHero(prompt, referenceImageUrl || null, openaiKey, 'gpt-image-1');
        heroBuffer = r.buffer; heroOrigin = 'gpt-image-1 (fallback)';
        await logUsage('openai', 'preplarge-post-hero', { tokensIn: 0, tokensOut: r.tokens });
      }
    }

    // ── Layer 2 — deterministic composite ─────────────────────
    let logoBuffer: Buffer | null = null;
    if (logoSrc && spec.logoPosition !== 'none') {
      try { logoBuffer = await fetchBuffer(logoSrc); } catch { logoBuffer = null; }
    }

    const png = await composePost({
      heroBuffer, spec,
      headline: postPlan.headline,
      subtext: postPlan.subtext,
      ctaText: postPlan.ctaText,
      logoBuffer,
      width, height,
    });

    const url = await uploadToCloudinary(png, settings);
    return NextResponse.json({
      imageUrl: url || `data:image/png;base64,${png.toString('base64')}`,
      meta: {
        heroOrigin,
        archetype: spec.archetype,
        rendered: {
          headline: spec.hasHeadline,
          subtext: spec.hasSubtext,
          cta: spec.hasCtaButton,
          accentLine: spec.hasAccentLine,
          logo: !!logoBuffer,
        },
        size: `${width}x${height}`,
        fontsOk,
      },
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Post generation failed' },
      { status: 500 },
    );
  }
}
