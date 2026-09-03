import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';

/*
 * Planning is now GPT-driven end to end.
 *
 * OLD pipeline: reference image → Gemini vision → a JSON descriptor whose field
 * names did NOT match what the compositor's normalizeSpec() reads, so ~80% of the
 * analysed layout was silently discarded and replaced with house defaults. On top
 * of that, the planner never saw the image — only the lossy JSON.
 *
 * NEW pipeline: the reference image goes straight to GPT-4o vision in this call,
 * exactly like pasting it into the ChatGPT app. GPT returns the post copy AND a
 * styleSpec whose keys are the EXACT keys normalizeSpec() consumes, so the layout
 * survives intact to the compositor.
 */

/* The style-spec contract. These keys must stay in lockstep with
 * lib/post-composer.ts → normalizeSpec(). */
const STYLE_SPEC_SCHEMA = `"styleSpec": {
    "archetype": "photo-hero-minimal" | "text-over-photo" | "split-text-photo" | "stacked-text-top" | "stacked-text-bottom",
    "hasHeadline": boolean,
    "hasSubtext": boolean,
    "hasCtaButton": boolean,
    "hasAccentLine": boolean,
    "logoPosition": "top-left" | "top-center" | "top-right" | "bottom-left" | "bottom-center" | "bottom-right" | "none",
    "logoWidthRatio": number (0.08-0.40, fraction of canvas width the logo occupies),
    "textAlign": "left" | "center",
    "textBlockAnchor": "top" | "center" | "bottom",
    "headlineSizeRatio": number (0.04-0.14, headline cap-height as fraction of canvas width),
    "subtextSizeRatio": number (0.018-0.045),
    "overlayStyle": "none" | "bottom-gradient" | "top-gradient" | "left-gradient" | "full-scrim",
    "overlayStrength": number (0-1, how dark the scrim over the photo is),
    "isLightBackground": boolean (true if the text sits on a light/white area),
    "headlineColor": "#RRGGBB (sampled from the reference's headline text)",
    "subtextColor": "#RRGGBB",
    "accentColor": "#RRGGBB (the accent line / highlight colour)",
    "ctaBgColor": "#RRGGBB (the CTA button fill)",
    "ctaTextColor": "#RRGGBB",
    "heroTreatment": "one English sentence describing the reference photo's lighting, colour grade, contrast, depth of field and camera angle — photography only, ignore any text/logos in it",
    "detailedDescription": "one English sentence on the overall composition and spatial hierarchy"
  }`;

function buildPlanPrompt(
  description: string,
  format: string,
  hasReference: boolean,
  libraryUrls: string[]
): string {
  const formatLabel = format === '3:4'
    ? 'Instagram Post (1080x1350px, 3:4 portrait)'
    : 'Instagram Story (1080x1920px, 9:16 portrait)';

  return `You are a professional social media marketing expert specializing in Turkish e-commerce logistics.
Create an Instagram post plan for PrepLarge — a Turkish-owned fulfillment warehouse in New Jersey, USA.

TOPIC / USER DESCRIPTION:
${description}

POST FORMAT: ${formatLabel}

${hasReference ? `A REFERENCE IMAGE IS ATTACHED. Study it like a designer: its layout archetype, where text sits versus the photo, text alignment and vertical anchor, the exact colours (sample them), whether there is an accent line / CTA button, the logo placement and relative size, and the photographic treatment. Reproduce THIS structure in the styleSpec below. Do NOT copy its literal text or logo — only its design system.
` : ''}${libraryUrls.length > 0 ? `BRAND LIBRARY: Logo and brand assets available at: ${libraryUrls.join(', ')}
` : ''}

ABOUT PREPLARGE:
- Fulfillment warehouse in New Jersey, USA for Turkish e-commerce sellers
- Clients sell on Amazon, Walmart, Etsy, eBay targeting US customers
- Services: storage, labeling, packaging, fast US domestic shipping (2-5 days vs 2-4 weeks from Turkey)
- Brand logo: orange flame icon + "PrepLarge" ("Prep" in brand color, "Large" in orange)
- Always use TURKISH language for all copy

IMAGE SOURCE RECOMMENDATION:
- Recommend "pexels" (real stock photo) when: human emotion, authentic workplace, real people, lifestyle
- Recommend "ai-generated" when: branded composite, impossible scenario, abstract concept

Return ONLY valid JSON (no markdown, no explanation):
{
  "headline": "ALL CAPS bold Turkish headline (max 7 words, punchy and impactful)",
  "subtext": "Turkish supporting text, 1-2 sentences explaining the value proposition",
  "ctaText": "Turkish CTA button text (3-5 words, action-oriented)",
  "layout": "split-left-text-right-visual" | "top-text-bottom-visual" | "overlay-text-on-visual",
  "heroImageSource": "pexels" | "ai-generated",
  "pexelsQuery": "ALWAYS provide: specific English Pexels search query. Be precise — include person type, action, setting, mood. Example: 'stressed warehouse worker surrounded by cardboard boxes frustrated expression'",
  "heroImagePrompt": "ALWAYS provide: detailed English prompt for AI image generation. Photorealistic, NO text in image. Include: subject, action, setting, lighting, style.",
  "captionText": "Full Instagram caption in Turkish: 2-3 engaging sentences + 5-8 relevant hashtags. Include PrepLarge brand mention.",
  ${hasReference ? STYLE_SPEC_SCHEMA : `"styleSpec": null`}
}`;
}

type VisionContent =
  | { type: 'image_url'; image_url: { url: string; detail: 'high' | 'low' } }
  | { type: 'text'; text: string };

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { description, format, referenceImageUrl, libraryUrls } = await req.json() as {
    description: string;
    format: string;
    referenceImageUrl?: string | null;
    libraryUrls: string[];
  };

  if (!description?.trim()) {
    return NextResponse.json({ error: 'Description required' }, { status: 400 });
  }

  const settings = await getSettings();
  const openaiKey = settings['openai_api_key'];
  const claudeKey = settings['claude_api_key'];

  const hasReference = !!referenceImageUrl;
  const libUrls = libraryUrls || [];
  const prompt = buildPlanPrompt(description, format || '3:4', hasReference, libUrls);

  // A reference image REQUIRES GPT-4o vision — it is the whole point of the new
  // pipeline. Without a reference we still prefer GPT; Claude is only a text-only
  // last resort when no OpenAI key is configured.
  if (hasReference && !openaiKey) {
    return NextResponse.json(
      { error: 'Referans görseli için OpenAI API anahtarı gerekli (GPT-4o görsel analizi). Ayarlar sayfasından ekleyin.' },
      { status: 400 }
    );
  }
  if (!openaiKey && !claudeKey) {
    return NextResponse.json({ error: 'OpenAI or Claude API key required in Settings' }, { status: 400 });
  }

  try {
    if (openaiKey) {
      const model = settings['openai_post_model'] || 'gpt-4o';

      const userContent: VisionContent[] = [];
      // The reference goes in first so the model treats the following text as
      // instructions about the image it just saw.
      if (referenceImageUrl) {
        userContent.push({ type: 'image_url', image_url: { url: referenceImageUrl, detail: 'high' } });
      }
      // Brand-library images (logo etc.) as low-detail context.
      for (const url of libUrls) {
        if (/\.(jpg|jpeg|png|gif|webp)(\?|$)/i.test(url)) {
          userContent.push({ type: 'image_url', image_url: { url, detail: 'low' } });
        }
      }
      userContent.push({ type: 'text', text: prompt });

      const res = await fetch('https://api.openai.com/v1/chat/completions', {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${openaiKey}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({
          model,
          max_tokens: 2048,
          temperature: 0.7,
          messages: [{ role: 'user', content: userContent }],
          response_format: { type: 'json_object' },
        }),
      });

      const data = await res.json() as {
        choices?: { message: { content: string } }[];
        usage?: { prompt_tokens: number; completion_tokens: number };
        error?: { message: string };
      };

      if (!res.ok || data.error) throw new Error(data.error?.message || `OpenAI error ${res.status}`);

      await logUsage('openai', 'preplarge-post-plan', {
        tokensIn: data.usage?.prompt_tokens ?? 0,
        tokensOut: data.usage?.completion_tokens ?? 0,
      });

      const raw = data.choices?.[0]?.message?.content ?? '';
      if (!raw.trim()) throw new Error('GPT boş yanıt döndürdü. Tekrar deneyin.');
      const match = raw.match(/\{[\s\S]*\}/);
      if (!match) throw new Error('GPT yanıtında JSON bulunamadı. Tekrar deneyin.');

      const parsed = JSON.parse(match[0]) as Record<string, unknown>;
      const styleSpec = parsed.styleSpec ?? null;
      delete parsed.styleSpec;
      return NextResponse.json({ postPlan: parsed, styleSpec });

    } else {
      // Text-only Claude fallback (no reference image — guarded above).
      const res = await fetch('https://api.anthropic.com/v1/messages', {
        method: 'POST',
        headers: {
          'x-api-key': claudeKey,
          'anthropic-version': '2023-06-01',
          'content-type': 'application/json',
        },
        body: JSON.stringify({
          model: 'claude-sonnet-5',
          max_tokens: 2048,
          messages: [{ role: 'user', content: prompt }],
        }),
      });

      const data = await res.json() as {
        content: { type: string; text: string }[];
        stop_reason?: string;
        usage?: { input_tokens: number; output_tokens: number };
        error?: { message: string };
      };

      if (!res.ok || data.error) throw new Error(data.error?.message || `Claude error ${res.status}`);
      if (data.stop_reason === 'max_tokens') {
        throw new Error('Plan yanıtı kesildi. Daha kısa bir açıklama deneyin.');
      }

      await logUsage('claude', 'preplarge-post-plan', {
        tokensIn: data.usage?.input_tokens ?? 0,
        tokensOut: data.usage?.output_tokens ?? 0,
      });

      const raw = (data.content ?? []).find(b => b.type === 'text')?.text ?? '';
      if (!raw.trim()) throw new Error('Claude boş yanıt döndürdü. Tekrar deneyin.');
      const match = raw.match(/\{[\s\S]*\}/);
      if (!match) throw new Error('Claude yanıtında JSON bulunamadı. Tekrar deneyin.');

      const parsed = JSON.parse(match[0]) as Record<string, unknown>;
      const styleSpec = parsed.styleSpec ?? null;
      delete parsed.styleSpec;
      return NextResponse.json({ postPlan: parsed, styleSpec });
    }
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Post plan generation failed' },
      { status: 500 }
    );
  }
}
