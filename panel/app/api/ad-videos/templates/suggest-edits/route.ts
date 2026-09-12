import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';

interface ClaudeBlock { type: string; text?: string; }
function extractText(blocks: ClaudeBlock[]): string {
  return blocks.filter(b => b.type === 'text').map(b => b.text ?? '').join('\n');
}

// POST body: {
//   templateId,
//   productDescription?,       // if you already have it (scraped or typed)
//   productLink?,              // else we'll fetch + summarize
//   country?,                  // 'US' | 'TR' | ...
//   voLanguage?,               // display name of target language
// }
// Returns: { suggestions: string[] }  // 4 short edit-idea options
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const {
    templateId,
    productDescription,
    productLink,
    country,
    voLanguage,
  } = await req.json() as {
    templateId?: number;
    productDescription?: string;
    productLink?: string;
    country?: string;
    voLanguage?: string;
  };

  if (!productDescription && !productLink) {
    return NextResponse.json({ error: 'Need productDescription or productLink' }, { status: 400 });
  }

  const settings = await getSettings();
  const claudeKey = settings['claude_api_key'];
  if (!claudeKey) {
    return NextResponse.json({ error: 'Claude API key not set — needed for suggestions.' }, { status: 400 });
  }

  // Load template context (label + description) if provided
  let templateContext = '';
  if (templateId) {
    const t = await execute(
      'SELECT label, description FROM ugc_templates WHERE id = ? AND active = 1',
      [templateId],
    );
    if (t.rows.length > 0) {
      const row = t.rows[0] as unknown as { label: string; description: string };
      templateContext = `\nTemplate style: "${row.label}" — ${row.description}`;
    }
  }

  const productSummary = productDescription
    ? productDescription
    : `Product page: ${productLink}`;

  const langNote = voLanguage
    ? `Target market: ${country ?? 'US'}, target VO language: ${voLanguage}.`
    : `Target market: ${country ?? 'US'}.`;

  const systemPrompt =
    `You are a UGC ad creative director. Given a product and a chosen template style, ` +
    `suggest short, DISTINCT edit ideas the user can drop into a "describe your edit" field. ` +
    `Each idea should tweak mood, wardrobe, setting, extra beat, angle, hook style, or CTA — ` +
    `not restructure the template. Keep each idea 1-2 sentences, plain, actionable, in ENGLISH ` +
    `(these are internal instructions, not the actual VO). ${langNote}\n\n` +
    `Return ONLY a JSON array of exactly 4 strings. No preamble, no markdown, no code fences. ` +
    `Example format: ["Idea 1 text.", "Idea 2 text.", "Idea 3 text.", "Idea 4 text."]`;

  const userPrompt =
    `Product: ${productSummary}${templateContext}\n\n` +
    `Give me 4 DIFFERENT edit-idea directions that would work well for this product in this template style, ` +
    `each aiming at a slightly different angle (e.g. one problem-first, one lifestyle, one social-proof, one urgency).`;

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': claudeKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-5',
        max_tokens: 900,
        temperature: 1,
        system: systemPrompt,
        messages: [{ role: 'user', content: userPrompt }],
      }),
    });

    const data = await res.json() as {
      content: ClaudeBlock[];
      usage?: { input_tokens: number; output_tokens: number };
      error?: { message: string };
    };
    if (!res.ok || data.error) {
      throw new Error(data.error?.message ?? `Claude error HTTP ${res.status}`);
    }

    await logUsage('claude', 'template-suggest-edits', {
      tokensIn: data.usage?.input_tokens ?? 0,
      tokensOut: data.usage?.output_tokens ?? 0,
    });

    const raw = extractText(data.content).replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    let suggestions: string[] = [];
    try {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) suggestions = parsed.filter(x => typeof x === 'string');
    } catch {
      // fallback: split lines
      suggestions = raw.split('\n').map(l => l.replace(/^[-\d.)\s]*/, '').trim()).filter(Boolean);
    }

    if (suggestions.length === 0) {
      throw new Error(`Could not parse suggestions from Claude response: ${raw.slice(0, 200)}`);
    }

    return NextResponse.json({ suggestions: suggestions.slice(0, 6) });
  } catch (e) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Suggestion failed' },
      { status: 500 },
    );
  }
}
