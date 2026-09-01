import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';

type ReferenceAnalysis = Record<string, unknown> | null;

function buildPlanPrompt(
  description: string,
  format: string,
  referenceAnalysis: ReferenceAnalysis,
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

${referenceAnalysis ? `REFERENCE IMAGE STYLE ANALYSIS — the generated post must follow this style:
${JSON.stringify(referenceAnalysis, null, 2)}
` : ''}
${libraryUrls.length > 0 ? `BRAND LIBRARY: Logo and brand assets available at: ${libraryUrls.join(', ')}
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
  "heroImagePrompt": "ALWAYS provide: detailed English prompt for AI image generation. Photorealistic, NO text in image. Include: subject, action, setting, lighting, style. Example: 'photorealistic young Turkish man in blue denim shirt stressed at warehouse desk surrounded by scattered cardboard boxes, cinematic lighting, professional photography'",
  "captionText": "Full Instagram caption in Turkish: 2-3 engaging sentences + 5-8 relevant hashtags. Include PrepLarge brand mention."
}`;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { description, format, referenceAnalysis, libraryUrls } = await req.json() as {
    description: string;
    format: string;
    referenceAnalysis: ReferenceAnalysis;
    libraryUrls: string[];
  };

  if (!description?.trim()) {
    return NextResponse.json({ error: 'Description required' }, { status: 400 });
  }

  const settings = await getSettings();
  const claudeKey = settings['claude_api_key'];
  const openaiKey = settings['openai_api_key'];

  if (!claudeKey && !openaiKey) {
    return NextResponse.json({ error: 'Claude or OpenAI API key required in Settings' }, { status: 400 });
  }

  const libUrls = libraryUrls || [];
  const prompt = buildPlanPrompt(description, format || '3:4', referenceAnalysis || null, libUrls);

  try {
    // Prefer Claude; fall back to OpenAI if Claude key not set
    if (claudeKey) {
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

      // Extract the JSON object — tolerates any preamble Claude might add
      const jsonMatch = raw.match(/\{[\s\S]*\}/);
      if (!jsonMatch) throw new Error('Claude yanıtında JSON bulunamadı. Tekrar deneyin.');

      const postPlan = JSON.parse(jsonMatch[0]);
      return NextResponse.json({ postPlan });

    } else {
      // OpenAI fallback — supports vision for brand library
      const userContent: ({ type: 'image_url'; image_url: { url: string; detail: 'low' } } | { type: 'text'; text: string })[] = [];
      for (const url of libUrls) {
        if (url.match(/\.(jpg|jpeg|png|gif|webp)(\?|$)/i)) {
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
          model: settings['openai_post_model'] || 'gpt-4o',
          max_tokens: 1024,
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

      const oaiRaw = data.choices?.[0]?.message?.content ?? '';
      if (!oaiRaw.trim()) throw new Error('OpenAI boş yanıt döndürdü. Tekrar deneyin.');
      const oaiMatch = oaiRaw.match(/\{[\s\S]*\}/);
      if (!oaiMatch) throw new Error('OpenAI yanıtında JSON bulunamadı.');
      const postPlan = JSON.parse(oaiMatch[0]);
      return NextResponse.json({ postPlan });
    }

  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Post plan generation failed' },
      { status: 500 }
    );
  }
}
