/* OpenAI provider — the panel's single point of contact with the
   OpenAI API. Every V2 stage that needed Claude now goes through here.

   Two shapes:

     chatJson(...)         plain text prompt → structured JSON
     chatJsonVision(...)   prompt + base64 image → structured JSON

   Both use response_format={type:'json_object'} so we get valid JSON
   without a regex extractor. On the (rare) case where OpenAI still
   emits stray text around the object, we fall back to first-object
   extraction for resilience.

   Model tiering:
     SONNET_EQUIV = gpt-4o             (text-quality tier, replaces Sonnet 5)
     HAIKU_EQUIV  = gpt-4o-mini        (fast/cheap tier, replaces Haiku 4.5)
     VISION       = gpt-4o             (multimodal, replaces Haiku vision)

   Pricing (per 1M tokens, in / out, as of Sep 2026):
     gpt-4o        $2.50 / $10.00     (Sonnet was $3 / $15)
     gpt-4o-mini   $0.15 /  $0.60     (Haiku  was $0.80 / $4)

   Both are cheaper than the Claude equivalents. Cost is captured
   accurately post-call using the API's usage payload.
*/

import { getSetting } from '@/lib/db';

export const OPENAI_MODELS = {
  SONNET_EQUIV: 'gpt-4o',
  HAIKU_EQUIV: 'gpt-4o-mini',
  VISION: 'gpt-4o',
} as const;

export const OPENAI_UNIT_COSTS = {
  'gpt-4o': {
    inputPerToken: 2.50 / 1_000_000,
    outputPerToken: 10.00 / 1_000_000,
  },
  'gpt-4o-mini': {
    inputPerToken: 0.15 / 1_000_000,
    outputPerToken: 0.60 / 1_000_000,
  },
} as const;

export type OpenAIModel = keyof typeof OPENAI_UNIT_COSTS;

interface Usage {
  input_tokens: number;
  output_tokens: number;
  cost_usd: number;
}

export interface ChatJsonResult<T> {
  data: T;
  usage: Usage;
}

/* ─── Auth ─────────────────────────────────────────────── */

async function key(): Promise<string> {
  const k = await getSetting('openai_api_key');
  if (!k) throw new Error('OpenAI API key not configured — add openai_api_key in Settings');
  return k;
}

/* ─── Cost estimation ─────────────────────────────────── */

export function estimateOpenAiCost(
  model: OpenAIModel, inputTokens: number, outputTokens: number,
): number {
  const c = OPENAI_UNIT_COSTS[model];
  return inputTokens * c.inputPerToken + outputTokens * c.outputPerToken;
}

/* ─── Core call ────────────────────────────────────────
   Uses /v1/chat/completions with response_format json_object which
   forces valid JSON. system prompt describes the schema; the user
   message contains the task.

   Retry policy: 429 (rate limit) or 5xx retried once with a 2s wait.
   4xx auth errors throw immediately. */

interface ChatArgs {
  model: OpenAIModel;
  system: string;
  user: string;
  maxTokens: number;
  temperature?: number;
  imageBase64?: { mediaType: string; data: string } | null;
}

interface RawResponse {
  choices?: Array<{ message?: { content?: string } }>;
  usage?: { prompt_tokens?: number; completion_tokens?: number };
  error?: { message?: string; type?: string };
}

async function callChat(args: ChatArgs): Promise<{ content: string; usage: Usage }> {
  const apiKey = await key();

  /* Build content — string when no image, array when there is one.
     Vision content array uses "image_url" with a data: URL for base64. */
  const content: unknown = args.imageBase64
    ? [
        { type: 'text', text: args.user },
        {
          type: 'image_url',
          image_url: {
            url: `data:${args.imageBase64.mediaType};base64,${args.imageBase64.data}`,
          },
        },
      ]
    : args.user;

  const body = {
    model: args.model,
    messages: [
      { role: 'system', content: args.system },
      { role: 'user', content },
    ],
    max_tokens: args.maxTokens,
    temperature: args.temperature ?? 0,
    response_format: { type: 'json_object' as const },
  };

  const doFetch = () => fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'authorization': `Bearer ${apiKey}`,
    },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(45_000),
  });

  let res = await doFetch();
  if (res.status === 429 || res.status >= 500) {
    /* One retry, 2s wait. Anything more and we'd hit the stage deadline. */
    await new Promise(r => setTimeout(r, 2000));
    res = await doFetch();
  }

  const raw = await res.text();
  let parsed: RawResponse;
  try { parsed = JSON.parse(raw); } catch { throw new Error(`OpenAI returned non-JSON: ${raw.slice(0, 200)}`); }

  if (!res.ok) {
    throw new Error(`OpenAI ${res.status}: ${parsed.error?.message ?? raw.slice(0, 200)}`);
  }

  const content_ = parsed.choices?.[0]?.message?.content;
  if (typeof content_ !== 'string') {
    throw new Error(`OpenAI response missing message.content: ${raw.slice(0, 200)}`);
  }

  const inputTokens = Number(parsed.usage?.prompt_tokens ?? 0);
  const outputTokens = Number(parsed.usage?.completion_tokens ?? 0);
  const usage: Usage = {
    input_tokens: inputTokens,
    output_tokens: outputTokens,
    cost_usd: estimateOpenAiCost(args.model, inputTokens, outputTokens),
  };

  return { content: content_, usage };
}

/* ─── Public API ─────────────────────────────────────── */

/* chatJson — parses model output as JSON, retries first-object extraction
   if response_format didn't fully catch it. T is the caller-declared shape. */
export async function chatJson<T>(args: Omit<ChatArgs, 'imageBase64'>): Promise<ChatJsonResult<T>> {
  const { content, usage } = await callChat({ ...args, imageBase64: null });
  return { data: parseJson<T>(content), usage };
}

/* chatJsonVision — same, plus an image block. Model must be a vision-
   capable one; the caller passes OPENAI_MODELS.VISION. */
export async function chatJsonVision<T>(
  args: ChatArgs & { imageBase64: NonNullable<ChatArgs['imageBase64']> },
): Promise<ChatJsonResult<T>> {
  const { content, usage } = await callChat(args);
  return { data: parseJson<T>(content), usage };
}

function parseJson<T>(text: string): T {
  const trimmed = text.trim();
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    /* response_format usually prevents this, but a stray ```json fence
       occasionally slips through. Extract first {...} block. */
    const m = trimmed.match(/\{[\s\S]*\}/);
    if (!m) throw new Error('OpenAI response was not parseable JSON');
    return JSON.parse(m[0]) as T;
  }
}
