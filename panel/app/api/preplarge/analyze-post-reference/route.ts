import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';

const ANALYSIS_PROMPT = `You are a professional graphic design analyst. Analyze this Instagram post image and return a detailed JSON description of its design style. This will be used as a reference to generate a new post in the same style.

Return ONLY valid JSON with no markdown fences:
{
  "layout": "split-left-text-right-visual" | "centered" | "overlay-text-on-image" | "before-after" | "top-text-bottom-visual",
  "backgroundStyle": "solid-dark" | "solid-light" | "gradient-dark" | "gradient-light" | "photographic",
  "primaryColor": "the dominant background hex color",
  "accentColor": "the accent/highlight hex color used for lines, buttons, highlights",
  "typographyStyle": "bold-uppercase" | "bold-mixed-case" | "light-minimal",
  "typographySize": "large-dominant" | "medium-balanced" | "small-subtle",
  "visualStyle": "photorealistic-person" | "product-photo" | "3d-render" | "photomontage" | "before-after-comparison" | "illustration",
  "visualPosition": "right-side" | "center" | "full-background" | "left-side" | "bottom-half",
  "hasAccentLine": true | false,
  "hasCtaButton": true | false,
  "ctaStyle": "pill-rounded" | "rectangle" | "text-only",
  "hasBadgeSticker": true | false,
  "mood": "professional" | "energetic" | "friendly" | "urgent" | "trust-building",
  "detailedDescription": "A detailed English paragraph describing the visual composition, color palette, typography choices, placement of elements, what makes it look professional, and specific design techniques used. Be very specific about spacing, proportions, and hierarchy."
}`;

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { imageUrl } = await req.json();
  if (!imageUrl) return NextResponse.json({ error: 'imageUrl required' }, { status: 400 });

  const settings = await getSettings();
  const geminiKey = settings['gemini_api_key'];
  if (!geminiKey) return NextResponse.json({ error: 'Gemini API key not configured in Settings' }, { status: 400 });

  // Download image and convert to base64 for Gemini inline data
  let base64: string;
  let mimeType: string;
  try {
    const imgRes = await fetch(imageUrl, { headers: { 'User-Agent': 'Mozilla/5.0' } });
    if (!imgRes.ok) throw new Error(`HTTP ${imgRes.status}`);
    const buffer = await imgRes.arrayBuffer();
    base64 = Buffer.from(buffer).toString('base64');
    mimeType = imgRes.headers.get('content-type')?.split(';')[0] || 'image/jpeg';
  } catch (e) {
    return NextResponse.json({ error: `Failed to fetch reference image: ${e instanceof Error ? e.message : 'unknown'}` }, { status: 400 });
  }

  const body = {
    contents: [{
      parts: [
        { inlineData: { mimeType, data: base64 } },
        { text: ANALYSIS_PROMPT },
      ],
    }],
    generationConfig: { temperature: 0.1, maxOutputTokens: 1024 },
  };

  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.0-flash:generateContent?key=${geminiKey}`,
    { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) }
  );

  const data = await res.json() as { candidates?: { content: { parts: { text: string }[] } }[]; error?: { message: string } };
  if (!res.ok || data.error) {
    return NextResponse.json({ error: data.error?.message || `Gemini API error ${res.status}` }, { status: 500 });
  }

  const text = data.candidates?.[0]?.content?.parts?.[0]?.text || '';
  const cleaned = text.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();

  try {
    const analysis = JSON.parse(cleaned);
    return NextResponse.json({ analysis });
  } catch {
    return NextResponse.json({ error: 'Failed to parse Gemini style analysis' }, { status: 500 });
  }
}
