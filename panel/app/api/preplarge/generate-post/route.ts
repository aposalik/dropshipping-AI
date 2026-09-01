import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';

async function uploadToCloudinary(base64: string, settings: Record<string, string>): Promise<string | null> {
  const cloudName = settings['cloudinary_cloud_name'];
  const cloudKey = settings['cloudinary_api_key'];
  const cloudSecret = settings['cloudinary_api_secret'];
  if (!cloudName || !cloudKey || !cloudSecret) return null;

  const timestamp = Math.round(Date.now() / 1000);
  const folder = 'preplarge/posts';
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
  const upData = await upRes.json() as { secure_url?: string };
  return upData.secure_url || null;
}

interface PostPlan {
  headline: string;
  subtext: string;
  ctaText: string;
  layout: string;
  heroImageSource: 'pexels' | 'ai-generated';
  heroImagePrompt?: string;
  captionText: string;
}

type RefAnalysis = Record<string, unknown> | null | undefined;

// Derive concrete design tokens from Gemini's style analysis
function deriveDesignTokens(ref: RefAnalysis) {
  if (!ref) {
    return {
      isLight: false,
      bgInstruction: 'Deep solid navy blue (#0d1b3e) background. Clean smooth gradient.',
      headlineColor: '#FFFFFF',
      headlineStyle: 'bold ALL CAPS white',
      accentColor: '#f97316',
      accentInstruction: 'Orange (#f97316) thin horizontal accent line below headline',
      subtextColor: '#d1d5db',
      logoVariant: 'light: white "Prep" text + orange "Large" + orange flame icon',
      ctaStyle: 'Two pill buttons: orange (#f97316) primary CTA + green (#25D366) "İletişime Geç"',
    };
  }

  const bgStyle = (ref.backgroundStyle as string) || '';
  const isLight = bgStyle.includes('light') || bgStyle.includes('white') || bgStyle.includes('cream');

  const primaryColor = (ref.primaryColor as string) || (isLight ? '#1a3a8f' : '#0d1b3e');
  const accentColor = (ref.accentColor as string) || '#f97316';
  const typoStyle = (ref.typographyStyle as string) || 'bold-uppercase';

  const bgInstruction = isLight
    ? `Clean white or very light background (${primaryColor === '#1a3a8f' ? '#f0f4ff' : '#ffffff'} or pure white). Airy, minimal, professional — NO dark backgrounds.`
    : `Dark background using ${primaryColor} or close to it. Rich, deep, professional.`;

  const headlineColor = isLight ? primaryColor : '#FFFFFF';
  const headlineStyle = typoStyle === 'light-minimal'
    ? `bold, mixed case, color ${headlineColor}`
    : `bold ALL CAPS, color ${headlineColor}`;

  const subtextColor = isLight ? '#374151' : '#d1d5db';

  const accentInstruction = `Thin horizontal accent line (${accentColor}) below headline, ~60px wide`;

  const logoVariant = isLight
    ? `dark version: "${primaryColor}" colored or dark navy "Prep" text + orange "Large" text + orange flame icon — legible on light background`
    : `light version: white "Prep" text + orange "Large" text + orange flame icon — legible on dark background`;

  const ctaStyle = `Two rounded pill buttons side by side: primary button in ${accentColor} with white bold text + secondary green WhatsApp button (#25D366 "İletişime Geç")`;

  return { isLight, bgInstruction, headlineColor, headlineStyle, accentColor, accentInstruction, subtextColor, logoVariant, ctaStyle };
}

function buildCompositionPrompt(
  postPlan: PostPlan,
  format: string,
  heroSource: 'pexels' | 'ai',
  hasHeroImage: boolean,
  ref: RefAnalysis
): string {
  const isStory = format === '9:16';
  const hasRef = !!ref;
  const tokens = deriveDesignTokens(ref);

  // Visual layout — prefer reference layout over plan layout
  const refLayout = (ref?.layout as string) || '';
  const planLayout = postPlan.layout || '';
  const effectiveLayout = refLayout || planLayout;

  const layoutDesc = effectiveLayout.includes('split') || effectiveLayout.includes('left-text-right')
    ? `SPLIT: all text on LEFT 45%. Hero visual on RIGHT 55%, bleeding to edge.`
    : effectiveLayout.includes('top') || effectiveLayout.includes('bottom')
    ? `STACKED: text block at top ~40%. Hero visual fills the bottom ~60%.`
    : `OVERLAY: hero visual fills the full canvas. Dark gradient on left for text legibility. Text sits on top of the gradient.`;

  // Reference style block
  const refBlock = hasRef ? `━━ REFERENCE STYLE — MUST FOLLOW EXACTLY ━━
The reference image defines the design language. These are HARD RULES, not suggestions:
- Background: ${tokens.bgInstruction}
- Headline color: ${tokens.headlineColor} — use this EXACT color for the headline
- Accent color: ${tokens.accentColor} — use for accent line, highlights
- Typography: ${tokens.headlineStyle}
- Detailed style notes: ${(ref?.detailedDescription as string) || ''}
- Mood: ${(ref?.mood as string) || 'professional'}

Do NOT default to dark navy just because this is PrepLarge. Match the reference background and colors.

` : '';

  // Hero visual block
  const heroBlock = heroSource === 'pexels' && hasHeroImage
    ? `━━ HERO VISUAL — PRESERVE STOCK PHOTO ━━
image[0] is a real photograph selected by the user. DO NOT replace, redraw, or alter it.
ONLY composite design elements over it:
→ ${tokens.isLight
    ? 'A soft white-to-transparent gradient on the left 40% to create a text area'
    : 'A dark semi-transparent gradient overlay on the left 40% for text legibility'}
→ All text and branding elements placed on the LEFT side only
→ The RIGHT 55%+ of the image shows the photograph unobstructed
`
    : `━━ HERO VISUAL ━━
Generate this scene within the composition:
${postPlan.heroImagePrompt || 'photorealistic professional person in a modern logistics warehouse, cinematic lighting'}
Photorealistic. NO text or typography inside the hero visual itself.
`;

  return `Create a professional Instagram ${isStory ? 'story' : 'post'} image. Ultra-clean, high-end, looks designed by a senior graphic designer. NOT AI-generated looking.

FORMAT: ${isStory ? '9:16 vertical (1080×1920px)' : '3:4 portrait (1080×1350px)'}

${refBlock}━━ BACKGROUND ━━
${tokens.bgInstruction}

━━ TOP — LOGO ━━
PrepLarge logo, top-left corner.
${tokens.logoVariant}.
Small, clean, professional. Not oversized.

━━ TYPOGRAPHY ━━
Headline: "${postPlan.headline}"
→ ${tokens.headlineStyle}
→ Large, strong visual presence, left-aligned
→ Natural line breaks, heavy sans-serif weight (Montserrat Black / Bebas Neue style)
Accent separator: ${tokens.accentInstruction}
Subtext: "${postPlan.subtext}"
→ Smaller, ${tokens.subtextColor} color, regular weight, left-aligned, readable line-height

━━ LAYOUT ━━
${layoutDesc}

${heroBlock}
━━ CTA BUTTONS — BOTTOM ROW ━━
${tokens.ctaStyle}
Primary button text: "${postPlan.ctaText} →"

━━ BOTTOM-RIGHT ━━
Small PrepLarge secondary mark, subtle. ${tokens.logoVariant}

━━ NON-NEGOTIABLE DESIGN RULES ━━
- No sparkles, neon, glow halos, lens flares, or glowing orbs
- No AI-looking gradient blobs or painterly textures
- Typography crisp and pixel-perfect — every letter sharp
- Elements on a clean grid with generous whitespace between sections
- Background must be ${tokens.isLight ? 'LIGHT/WHITE — NOT dark navy' : 'DARK — deep and rich'}
- The result must be indistinguishable from a professionally designed post in Canva Pro or Adobe Express`;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { postPlan, heroSource, heroImageUrl, referenceImageUrl, referenceAnalysis, libraryUrls, format } = await req.json() as {
    postPlan: PostPlan;
    heroSource?: 'pexels' | 'ai';
    heroImageUrl?: string;
    referenceImageUrl?: string;
    referenceAnalysis?: Record<string, unknown> | null;
    libraryUrls?: string[];
    format: string;
  };

  if (!postPlan) return NextResponse.json({ error: 'postPlan required' }, { status: 400 });

  const settings = await getSettings();
  const openaiKey = settings['openai_api_key'];
  if (!openaiKey) return NextResponse.json({ error: 'OpenAI API key not configured in Settings' }, { status: 400 });

  const source: 'pexels' | 'ai' = heroSource || (heroImageUrl ? 'pexels' : 'ai');
  const hasHeroImage = source === 'pexels' && !!heroImageUrl;
  const libUrls = (libraryUrls || []).filter(u => u.match(/\.(jpg|jpeg|png|gif|webp)(\?|$)/i));
  const ref = referenceAnalysis || null;

  const compositionPrompt = buildCompositionPrompt(postPlan, format || '3:4', source, hasHeroImage, ref);

  // Image ordering:
  // Pexels mode: [pexels_photo, reference_style?, ...library]  (photo must be image[0] to preserve it)
  // AI mode:    [reference_style?, ...library]
  const referenceUrls: string[] = [];
  if (source === 'pexels' && heroImageUrl) {
    referenceUrls.push(heroImageUrl);
    if (referenceImageUrl) referenceUrls.push(referenceImageUrl);
  } else {
    if (referenceImageUrl) referenceUrls.push(referenceImageUrl);
  }
  for (const url of libUrls) referenceUrls.push(url);

  try {
    let imageBase64: string;

    if (referenceUrls.length > 0) {
      const formData = new FormData();
      formData.append('model', 'gpt-image-1');
      formData.append('prompt', compositionPrompt);
      formData.append('size', format === '9:16' ? '1024x1792' : '1024x1536');
      formData.append('quality', 'high');
      formData.append('n', '1');

      for (let i = 0; i < Math.min(referenceUrls.length, 4); i++) {
        const imgRes = await fetch(referenceUrls[i]);
        if (!imgRes.ok) continue;
        const blob = await imgRes.blob();
        const ext = referenceUrls[i].match(/\.(jpg|jpeg|png|webp)/i)?.[1] || 'jpg';
        formData.append('image[]', blob, `ref_${i}.${ext}`);
      }

      const res = await fetch('https://api.openai.com/v1/images/edits', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${openaiKey}` },
        body: formData,
      });

      const data = await res.json() as {
        data?: { b64_json?: string }[];
        usage?: { total_tokens: number };
        error?: { message: string };
      };

      if (!res.ok || data.error) throw new Error(data.error?.message || `OpenAI image error ${res.status}`);
      await logUsage('openai', 'preplarge-post-generate', { tokensIn: 0, tokensOut: data.usage?.total_tokens ?? 0 });
      imageBase64 = data.data?.[0]?.b64_json || '';

    } else {
      const res = await fetch('https://api.openai.com/v1/images/generations', {
        method: 'POST',
        headers: { 'Authorization': `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
        body: JSON.stringify({
          model: 'gpt-image-1',
          prompt: compositionPrompt,
          size: format === '9:16' ? '1024x1792' : '1024x1536',
          quality: 'high',
          n: 1,
          response_format: 'b64_json',
        }),
      });

      const data = await res.json() as {
        data?: { b64_json?: string }[];
        usage?: { total_tokens: number };
        error?: { message: string };
      };

      if (!res.ok || data.error) throw new Error(data.error?.message || `OpenAI image error ${res.status}`);
      await logUsage('openai', 'preplarge-post-generate', { tokensIn: 0, tokensOut: data.usage?.total_tokens ?? 0 });
      imageBase64 = data.data?.[0]?.b64_json || '';
    }

    if (!imageBase64) throw new Error('No image returned from OpenAI');

    const cloudinaryUrl = await uploadToCloudinary(imageBase64, settings);
    if (!cloudinaryUrl) {
      return NextResponse.json({ imageUrl: `data:image/png;base64,${imageBase64}` });
    }
    return NextResponse.json({ imageUrl: cloudinaryUrl });

  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Post generation failed' },
      { status: 500 }
    );
  }
}
