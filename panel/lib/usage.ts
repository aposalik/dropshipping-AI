import { execute } from './db';

/* ─── Pricing (approximate, USD) ──────────────────────────────────────────
   These are deliberately rough. The goal is that the dashboard shows a
   realistic spend figure instead of $0, not exact provider invoicing.
   Update as provider prices change. All token prices are $ per 1M tokens. */
const TOKEN_PRICING: Record<string, { in: number; out: number }> = {
  claude: { in: 3.00, out: 15.00 },   // claude-sonnet-5
  openai: { in: 2.50, out: 10.00 },   // gpt-4o class text
  google: { in: 0.30, out: 2.50 },    // gemini-2.5-flash class
};

const DALLE3_PER_IMAGE = 0.040;   // OpenAI/Google image gen, standard 1024²
const ELEVENLABS_PER_1K_CHARS = 0.18;  // TTS, creator-tier estimate

// fal.ai pricing per second of video ($/s) by model and resolution
const FAL_PRICING: Record<string, Record<string, number>> = {
  'seedance-2':         { '480p': 0.09, '720p': 0.14, '1080p': 0.20 },
  'kling-1.6-pro':      { '480p': 0.06, '720p': 0.10, '1080p': 0.18 },
  'kling-1.6-std':      { '480p': 0.04, '720p': 0.06 },
  'wan-i2v':            { '480p': 0.02 },
  'minimax':            { '480p': 0.05 },
  'hailuo':             { '480p': 0.05 },
  'grok-imagine-video': { '480p': 0.08, '720p': 0.14, '1080p': 0.25 },
};

export function tokenCost(provider: string, tokensIn: number, tokensOut: number): number {
  const p = TOKEN_PRICING[provider] ?? TOKEN_PRICING.openai;
  return (tokensIn / 1_000_000) * p.in + (tokensOut / 1_000_000) * p.out;
}

/** Back-compat alias — some call sites import claudeCost directly. */
export function claudeCost(tokensIn: number, tokensOut: number): number {
  return tokenCost('claude', tokensIn, tokensOut);
}

export function imageCost(count: number): number {
  return count * DALLE3_PER_IMAGE;
}

export function falVideoCost(videoModel: string, durationSec: number, resolution = '480p'): number {
  const modelPricing = FAL_PRICING[videoModel];
  if (!modelPricing) return 0.08 * durationSec; // unknown model: assume mid-tier, never $0
  const perSec = modelPricing[resolution] ?? Object.values(modelPricing)[0] ?? 0.08;
  return perSec * durationSec;
}

/* Provider identifiers stored in api_usage. These MUST match the keys the
   Admin → API Connections page uses for per-provider spend, otherwise a
   connection card reads $0. 'claude' is stored for the 'anthropic' connection;
   the admin page maps anthropic→claude. */
export type UsageProvider = 'claude' | 'openai' | 'google' | 'elevenlabs' | 'fal' | 'apify' | 'replicate' | 'grok';

export async function logUsage(
  provider: UsageProvider,
  feature: string,
  opts: { tokensIn?: number; tokensOut?: number; images?: number; chars?: number; costUsd?: number }
) {
  const tokensIn  = opts.tokensIn  ?? 0;
  const tokensOut = opts.tokensOut ?? 0;
  const images    = opts.images    ?? 0;
  const chars     = opts.chars     ?? 0;

  // Cost precedence: explicit override → image cost → char-based (TTS) → tokens.
  let cost: number;
  if (typeof opts.costUsd === 'number') {
    cost = opts.costUsd;
  } else if (images > 0) {
    cost = imageCost(images);
  } else if (provider === 'elevenlabs' && chars > 0) {
    cost = (chars / 1000) * ELEVENLABS_PER_1K_CHARS;
  } else {
    cost = tokenCost(provider, tokensIn, tokensOut);
  }

  try {
    await execute(
      'INSERT INTO api_usage (provider, feature, tokens_in, tokens_out, images, cost_usd) VALUES (?, ?, ?, ?, ?, ?)',
      [provider, feature, tokensIn, tokensOut, images, cost]
    );
  } catch {
    // Usage logging must never break the feature that generated the spend.
  }
}

export async function logFalUsage(videoModel: string, durationSec: number, resolution = '480p') {
  const cost = falVideoCost(videoModel, durationSec, resolution);
  const feature = `video-generated:${videoModel}:${resolution}:${Math.round(durationSec)}s`;
  try {
    await execute(
      'INSERT INTO api_usage (provider, feature, tokens_in, tokens_out, images, cost_usd) VALUES (?, ?, ?, ?, ?, ?)',
      ['fal', feature, 0, 0, 0, cost]
    );
  } catch { /* never break generation on a logging failure */ }
}

/** Apify actor runs. Prefer the real usageTotalUsd from the finished run; fall
   back to a conservative per-run estimate so scraping spend is never invisible. */
export async function logApifyUsage(feature: string, costUsd: number | null | undefined) {
  const cost = typeof costUsd === 'number' && costUsd > 0 ? costUsd : 0.05;
  try {
    await execute(
      'INSERT INTO api_usage (provider, feature, tokens_in, tokens_out, images, cost_usd) VALUES (?, ?, ?, ?, ?, ?)',
      ['apify', feature, 0, 0, 0, cost]
    );
  } catch { /* never break scraping on a logging failure */ }
}
