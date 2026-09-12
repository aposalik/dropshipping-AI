import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';

// ─── Workflow shape ──────────────────────────────────────────────────────────

interface WorkflowScene {
  id: string;
  compositeRefs: Array<'avatar' | 'product' | string>;  // 'scene:<id>' also allowed
  compositePrompt: string;    // template string with {placeholders}
  videoPrompt: string;        // template string with {placeholders}
  duration: number;
}

interface WorkflowJson {
  version: number;
  aspectRatio: '9:16' | '16:9';
  scenes: WorkflowScene[];
  voPlan?: {
    beats: string[];          // e.g. ["voBeat1", "voBeat2"]
    planPrompt: string;       // template string
  };
  stitch?: { reencode?: boolean };
}

interface TemplateRow {
  id: number;
  label: string;
  workflow_json: string;
  description: string;
  default_image_model: string | null;
  default_video_model: string | null;
}

// ─── Claude helpers ──────────────────────────────────────────────────────────

interface ClaudeBlock { type: string; text?: string; }
function extractText(blocks: ClaudeBlock[]): string {
  return blocks.filter(b => b.type === 'text').map(b => b.text ?? '').join('\n');
}

// Simple placeholder interpolation: {name} → values[name]
function interpolate(tpl: string, values: Record<string, string>): string {
  return tpl.replace(/\{([a-zA-Z0-9_:]+)\}/g, (_match, key) => {
    return values[key] ?? `{${key}}`;
  });
}

// POST /api/ad-videos/templates/recreate
// Body: {
//   templateId,
//   productDescription,        // scraped or user-provided
//   avatarDescription?,        // from ugc_avatars.description
//   avatarImageUrl?,
//   productImageUrl,
//   editNotes,                 // "describe your edit"
// }
// Returns: {
//   plan: { scenes: [{ id, compositePrompt, videoPrompt, duration, compositeRefs }], voBeats: {...} },
//   template: { label, workflow_json, ... }
// }
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const {
    templateId,
    productDescription,
    avatarDescription,
    avatarImageUrl,
    productImageUrl,
    editNotes,
    country,
    voLanguage,
    countryAccent,
  } = await req.json() as {
    templateId: number;
    productDescription: string;
    avatarDescription?: string;
    avatarImageUrl?: string;
    productImageUrl: string;
    editNotes?: string;
    country?: string;
    voLanguage?: string;
    countryAccent?: string;
  };

  if (!templateId || !productDescription || !productImageUrl) {
    return NextResponse.json(
      { error: 'templateId, productDescription and productImageUrl are required' },
      { status: 400 },
    );
  }

  // Load template
  const result = await execute(
    'SELECT id, label, workflow_json, description, default_image_model, default_video_model FROM ugc_templates WHERE id = ? AND active = 1',
    [templateId],
  );
  if (result.rows.length === 0) {
    return NextResponse.json({ error: 'Template not found' }, { status: 404 });
  }
  const template = result.rows[0] as unknown as TemplateRow;

  let workflow: WorkflowJson;
  try {
    workflow = JSON.parse(template.workflow_json);
  } catch {
    return NextResponse.json({ error: 'Template has invalid workflow_json' }, { status: 500 });
  }

  // Build base placeholder values
  const resolvedVoLanguage = voLanguage ?? 'American English';
  const resolvedAccent     = countryAccent ?? 'natural upbeat';
  const resolvedCountry    = country ?? 'US';

  // Compose an appended override that pins the VO language for any template
  // whose prompts hardcoded English (e.g. the initial LILYSILK seed). We prepend
  // it to editNotes so the placeholder-substitution downstream picks it up.
  const languageOverride =
    `VOICEOVER LANGUAGE OVERRIDE: The voiceover MUST be spoken in ${resolvedVoLanguage} with a ${resolvedAccent} cadence, natural and conversational. ` +
    `Ignore any other language mentioned in the prompt (e.g. "American English") — this overrides it.`;

  const combinedNotes = [languageOverride, editNotes?.trim()].filter(Boolean).join(' ');

  const values: Record<string, string> = {
    productDescription,
    avatarDescription: avatarDescription ?? 'a natural, expressive woman around 25-30 years old',
    userEditNotes: combinedNotes,
    setting: 'a cozy, well-lit realistic home setting matching the product mood',
    productImageUrl,
    avatarImageUrl: avatarImageUrl ?? '',
    country: resolvedCountry,
    voLanguage: resolvedVoLanguage,
    countryAccent: resolvedAccent,
  };

  // If workflow has a voPlan, run Claude to generate the VO beats
  if (workflow.voPlan && workflow.voPlan.beats.length > 0) {
    const settings = await getSettings();
    const claudeKey = settings['claude_api_key'];
    if (!claudeKey) {
      return NextResponse.json(
        { error: 'Claude API key not set — needed to plan voiceover beats. Add it in Settings.' },
        { status: 400 },
      );
    }

    const planPrompt = interpolate(workflow.voPlan.planPrompt, values);
    const beatsList = workflow.voPlan.beats.join(', ');

    const systemPrompt =
      `You are a UGC ad copywriter for the ${resolvedCountry} market.\n\n` +
      `LANGUAGE: Write ALL beat text in ${resolvedVoLanguage} with a ${resolvedAccent} cadence — ` +
      `natural spoken UGC, not formal, not translated-feeling. ` +
      `Ignore any language mentioned inside the template's prompt; obey THIS instruction.\n\n` +
      `Return a single valid JSON object mapping beat keys to their voiceover text. ` +
      `No other text, no markdown, no code fences.\n\n` +
      `Beat keys needed: ${beatsList}`;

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
          max_tokens: 800,
          temperature: 1,
          system: systemPrompt,
          messages: [{ role: 'user', content: planPrompt }],
        }),
      });

      const data = await res.json() as {
        content: ClaudeBlock[];
        usage?: { input_tokens: number; output_tokens: number };
        error?: { message: string };
      };

      if (!res.ok || data.error) {
        throw new Error(data.error?.message ?? `Claude API error ${res.status}`);
      }

      await logUsage('claude', 'template-recreate-vo', {
        tokensIn: data.usage?.input_tokens ?? 0,
        tokensOut: data.usage?.output_tokens ?? 0,
      });

      const raw = extractText(data.content);
      const cleaned = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
      const voBeats = JSON.parse(cleaned) as Record<string, string>;

      // Merge beats into values so scene prompts can reference {voBeat1}, {voBeat2}, ...
      for (const [key, text] of Object.entries(voBeats)) {
        values[key] = text;
      }
    } catch (e) {
      return NextResponse.json(
        { error: `Failed to plan VO beats: ${e instanceof Error ? e.message : String(e)}` },
        { status: 500 },
      );
    }
  }

  // Rewrite hardcoded English references so Veo doesn't over-ride our language
  // choice. Templates may embed "upbeat American English", "in English:", etc.
  // in videoPrompt (the LILYSILK seed does). We scrub those and append a strong
  // trailing VO language directive that Veo will follow because it's the last
  // language instruction in the prompt.
  const patchVoLanguage = (prompt: string): string => {
    let out = prompt;
    // Common patterns that pin English
    const patterns: RegExp[] = [
      /upbeat American English/gi,
      /American English/gi,
      /British English/gi,
      /\bin English\b/gi,
      /\bEnglish voice\b/gi,
      /voice, English/gi,
    ];
    for (const re of patterns) {
      out = out.replace(re, `${resolvedVoLanguage}`);
    }
    // Append an unambiguous trailing directive
    return `${out}\n\nVOICEOVER LANGUAGE (STRICT): The spoken voiceover MUST be in ${resolvedVoLanguage} with a ${resolvedAccent} cadence. Do NOT speak in English or any other language. Ignore any earlier language cue in this prompt — obey THIS instruction.`;
  };

  // Interpolate scene prompts
  const scenes = workflow.scenes.map(s => ({
    id: s.id,
    compositePrompt: interpolate(s.compositePrompt, values),
    videoPrompt: patchVoLanguage(interpolate(s.videoPrompt, values)),
    duration: s.duration,
    compositeRefs: s.compositeRefs,
  }));

  return NextResponse.json({
    plan: {
      scenes,
      voBeats: workflow.voPlan
        ? Object.fromEntries(workflow.voPlan.beats.map(k => [k, values[k] ?? '']))
        : {},
      aspectRatio: workflow.aspectRatio,
      stitch: workflow.stitch ?? { reencode: true },
    },
    template: {
      id: template.id,
      label: template.label,
      description: template.description,
      defaultImageModel: template.default_image_model,
      defaultVideoModel: template.default_video_model,
    },
  });
}
