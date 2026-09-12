import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';
import { buildConceptPlanPrompt, normalizeConceptSpec } from '@/lib/concept-post';
import { buildPlanPrompt } from '@/lib/brand-plan';

/*
 * TWO PLANNING MODES.
 *
 *   mode: 'brand'   — the styleSpec pipeline documented below. Decomposes the
 *                     reference into layout fields for the Sharp compositor.
 *                     Use when the logo and Turkish typography must be exact.
 *
 *   mode: 'concept' — extracts the reference's MECHANIC and re-aims it at the
 *                     topic, for single-shot rendering. Use when the design
 *                     itself is interface furniture, nested panels or a
 *                     frame-break, none of which the compositor can express.
 *                     See lib/concept-post.ts for the full rationale.
 *
 * Concept is the default; brand is opt-in.
 *
 * Planning is GPT-driven end to end.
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

/* Both provider branches return the same envelope. Concept mode carries a
 * conceptSpec for the single-shot renderer; brand mode carries a styleSpec for
 * the Sharp compositor. Exactly one of the two is ever non-null. */
function shapeResponse(parsed: Record<string, unknown>, isConcept: boolean) {
  if (isConcept) {
    const conceptSpec = normalizeConceptSpec(parsed.conceptSpec);
    delete parsed.conceptSpec;
    // The renderer owns the visual copy, but the review screen still expects a
    // headline/subtext pair to show the user before they commit to a render.
    const postPlan = {
      ...parsed,
      headline: conceptSpec.beats.inner,
      subtext: conceptSpec.beats.outer,
      ctaText: '',
    };
    return NextResponse.json({ postPlan, styleSpec: null, conceptSpec });
  }
  const styleSpec = parsed.styleSpec ?? null;
  delete parsed.styleSpec;
  return NextResponse.json({ postPlan: parsed, styleSpec, conceptSpec: null });
}

type VisionContent =
  | { type: 'image_url'; image_url: { url: string; detail: 'high' | 'low' } }
  | { type: 'text'; text: string };

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { description, format, referenceImageUrl, libraryUrls, mode } = await req.json() as {
    description: string;
    format: string;
    referenceImageUrl?: string | null;
    libraryUrls: string[];
    mode?: 'concept' | 'brand';
  };

  if (!description?.trim()) {
    return NextResponse.json({ error: 'Description required' }, { status: 400 });
  }

  const settings = await getSettings();
  const openaiKey = settings['openai_api_key'];
  const claudeKey = settings['claude_api_key'];

  const hasReference = !!referenceImageUrl;
  const libUrls = libraryUrls || [];
  const isConcept = (mode ?? 'concept') === 'concept';
  const prompt = isConcept
    ? buildConceptPlanPrompt(description, format || '3:4', hasReference)
    : buildPlanPrompt(description, format || '3:4', hasReference, libUrls);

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
      return shapeResponse(parsed, isConcept);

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
      return shapeResponse(parsed, isConcept);
    }
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Post plan generation failed' },
      { status: 500 }
    );
  }
}
