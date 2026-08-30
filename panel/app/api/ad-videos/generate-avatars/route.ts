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

const COUNTRY_CONTEXT: Record<string, string> = {
  TR: 'Turkish — warm Mediterranean skin tone, dark hair common, modern casual style, natural look',
  US: 'American — diverse look, approachable and friendly, lifestyle-oriented, clean aesthetic',
  DE: 'German — Northern European look, practical clean style, natural and understated',
  GB: 'British — European look, classic but relaxed, natural everyday style',
  FR: 'French — European, effortlessly chic, natural beauty aesthetic, minimal makeup',
  ES: 'Spanish — Mediterranean skin tone, expressive and warm, stylish casual',
  AU: 'Australian — sun-kissed look, relaxed outdoor lifestyle, natural and healthy',
  NL: 'Dutch — Northern European, tall, clean modern style, minimalist aesthetic',
  AE: 'Arab — Middle Eastern features, modest yet modern style, elegant casual',
  SA: 'Saudi Arabian — Middle Eastern features, modest modern style, professional casual',
  BR: 'Brazilian — warm mixed skin tones, expressive, vibrant casual style',
  PL: 'Polish — Eastern European, fair skin, natural modern style',
  IT: 'Italian — Mediterranean look, stylish and fashion-conscious, warm skin tones',
  CA: 'Canadian — diverse North American look, clean outdoorsy lifestyle, approachable',
};

type ClaudeBlock = { type: string; text?: string };

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { country, templateType, imageModel = 'gpt-image-2' } = await req.json() as {
    country: string;
    templateType: string;
    imageModel?: 'gpt-image-2' | 'imagen-4-ultra';
  };
  if (!country || !templateType) {
    return NextResponse.json({ error: 'country and templateType required' }, { status: 400 });
  }

  const settings = getSettings();
  const claudeKey = settings['claude_api_key'];
  const openaiKey = settings['openai_api_key'];
  const replicateKey = settings['replicate_api_key'];
  if (!claudeKey) return NextResponse.json({ error: 'Claude API key not set' }, { status: 400 });
  if (imageModel === 'gpt-image-2' && !openaiKey) return NextResponse.json({ error: 'OpenAI API key not set' }, { status: 400 });
  if (imageModel === 'imagen-4-ultra' && !replicateKey) return NextResponse.json({ error: 'Replicate API key not set. Go to Settings → AI API Keys → Replicate API Key.' }, { status: 400 });

  const countryCtx = COUNTRY_CONTEXT[country] || `${country} — natural, everyday person, relatable look`;

  // Step 1: Claude generates 4 avatar descriptions
  const claudePrompt = `You are a UGC ad casting director. Generate EXACTLY 4 distinct avatar descriptions for a ${templateType} ad targeting ${country}.

Context for this market: ${countryCtx}

Rules:
- Each avatar must look like a REAL person, not a model — "girl next door" or "regular guy" energy
- Vary across the 4 options: age (22–38 range), hair color/style, energy/personality
- Each description goes directly to an image generation model — be specific about appearance
- NO names, NO poses, NO product — just the person's appearance and vibe
- Format: one description per line, no bullets, no numbering

Return ONLY a JSON array of 4 strings:
["description1", "description2", "description3", "description4"]`;

  let descriptions: string[];

  try {
    const claudeRes = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': claudeKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-5',
        max_tokens: 1024,
        temperature: 1,
        messages: [{ role: 'user', content: claudePrompt }],
      }),
    });

    const claudeData = await claudeRes.json() as { content: ClaudeBlock[]; usage?: { input_tokens: number; output_tokens: number } };
    logUsage('claude', 'avatar-descriptions', {
      tokensIn: claudeData.usage?.input_tokens ?? 0,
      tokensOut: claudeData.usage?.output_tokens ?? 0,
    });

    const raw = claudeData.content?.find((b) => b.type === 'text')?.text ?? '';
    const clean = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    descriptions = JSON.parse(clean);
    if (!Array.isArray(descriptions) || descriptions.length !== 4) {
      throw new Error('Claude did not return 4 descriptions');
    }
  } catch (e: unknown) {
    return NextResponse.json(
      { error: `Avatar description generation failed: ${e instanceof Error ? e.message : String(e)}` },
      { status: 500 },
    );
  }

  // Step 2: Generate one portrait photo per description (in parallel)
  const imagePromptFor = (desc: string) =>
    `Portrait photo of a real person: ${desc}.
Shot on iPhone, UGC style, natural light, candid, authentic, not a model, not professional photography.
Clean neutral background or soft blurred lifestyle setting.
Head and shoulders shot.
Fully clothed, SFW. No text, no props.`;

  const imageResults = await Promise.all(
    descriptions.map(async (desc, i) => {
      const imagePrompt = imagePromptFor(desc);

      try {
        if (imageModel === 'imagen-4-ultra') {
          // Replicate Imagen 4 Ultra — synchronous via Prefer: wait
          const predRes = await fetch('https://api.replicate.com/v1/models/google/imagen-4-ultra/predictions', {
            method: 'POST',
            headers: {
              Authorization: `Token ${replicateKey}`,
              'Content-Type': 'application/json',
              Prefer: 'wait',
            },
            body: JSON.stringify({
              input: {
                prompt: imagePrompt,
                aspect_ratio: '1:1',
                output_format: 'png',
              },
            }),
          });

          const predData = await predRes.json() as {
            id?: string;
            status?: string;
            output?: string | string[];
            error?: string;
          };

          if (!predRes.ok || predData.error) throw new Error(predData.error ?? `Replicate error ${predRes.status}`);
          if (predData.status === 'failed') throw new Error(predData.error ?? 'Replicate generation failed');

          const output = predData.output;
          let imageUrl: string | undefined;
          if (Array.isArray(output) && output.length > 0) imageUrl = String(output[0]);
          else if (typeof output === 'string') imageUrl = output;
          if (!imageUrl) throw new Error('No image URL in Replicate output');

          logUsage('openai', 'avatar-imagen-4-ultra', { images: 1 });
          return { index: i, description: desc, imageUrl, error: null };

        } else {
          // GPT Image 2 (OpenAI)
          const imgRes = await fetch('https://api.openai.com/v1/images/generations', {
            method: 'POST',
            headers: {
              Authorization: `Bearer ${openaiKey}`,
              'Content-Type': 'application/json',
            },
            body: JSON.stringify({
              model: 'gpt-image-2',
              prompt: imagePrompt,
              n: 1,
              size: '1024x1024',
              quality: 'medium',
            }),
          });

          const imgData = await imgRes.json() as { data?: { b64_json?: string }[]; error?: { message: string } };
          if (!imgRes.ok || imgData.error) throw new Error(imgData.error?.message ?? `OpenAI error ${imgRes.status}`);

          const b64 = imgData.data?.[0]?.b64_json;
          if (!b64) throw new Error('No image data');

          logUsage('openai', 'avatar-image-generated', { images: 1 });
          return { index: i, description: desc, imageUrl: `data:image/png;base64,${b64}`, error: null };
        }
      } catch (e: unknown) {
        return { index: i, description: desc, imageUrl: null, error: e instanceof Error ? e.message : 'Image generation failed' };
      }
    }),
  );

  return NextResponse.json({ avatars: imageResults });
}
