import db from './db';

// Pricing as of 2025
const CLAUDE_INPUT_PER_M  = 3.00;   // claude-sonnet-5 input  $/1M tokens
const CLAUDE_OUTPUT_PER_M = 15.00;  // claude-sonnet-5 output $/1M tokens
const DALLE3_PER_IMAGE    = 0.040;  // DALL-E 3 standard 1024×1024

// fal.ai pricing per second of video ($/s) by model and resolution
// Source: fal.ai pricing pages — mark as approximate where unconfirmed
const FAL_PRICING: Record<string, Record<string, number>> = {
  'seedance-2':         { '480p': 0.09, '720p': 0.14, '1080p': 0.20 },
  'kling-1.6-pro':      { '480p': 0.06, '720p': 0.10, '1080p': 0.18 },
  'kling-1.6-std':      { '480p': 0.04, '720p': 0.06 },
  'wan-i2v':            { '480p': 0.02 },
  'minimax':            { '480p': 0.05 },
  'hailuo':             { '480p': 0.05 },
  'grok-imagine-video': { '480p': 0.08, '720p': 0.14, '1080p': 0.25 }, // confirmed from fal.ai
};

export function claudeCost(tokensIn: number, tokensOut: number): number {
  return (tokensIn / 1_000_000) * CLAUDE_INPUT_PER_M
       + (tokensOut / 1_000_000) * CLAUDE_OUTPUT_PER_M;
}

export function imageCost(count: number): number {
  return count * DALLE3_PER_IMAGE;
}

export function falVideoCost(videoModel: string, durationSec: number, resolution = '480p'): number {
  const modelPricing = FAL_PRICING[videoModel];
  if (!modelPricing) return 0;
  const perSec = modelPricing[resolution] ?? Object.values(modelPricing)[0] ?? 0.08;
  return perSec * durationSec;
}

export function logUsage(
  provider: 'claude' | 'openai',
  feature: string,
  opts: { tokensIn?: number; tokensOut?: number; images?: number }
) {
  const tokensIn  = opts.tokensIn  ?? 0;
  const tokensOut = opts.tokensOut ?? 0;
  const images    = opts.images    ?? 0;

  const cost = provider === 'claude'
    ? claudeCost(tokensIn, tokensOut)
    : imageCost(images);

  db.prepare(`
    INSERT INTO api_usage (provider, feature, tokens_in, tokens_out, images, cost_usd)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(provider, feature, tokensIn, tokensOut, images, cost);
}

// Log a fal.ai video generation with actual cost tracking
// feature encodes model + resolution + duration for later analysis
export function logFalUsage(videoModel: string, durationSec: number, resolution = '480p') {
  const cost = falVideoCost(videoModel, durationSec, resolution);
  const feature = `video-generated:${videoModel}:${resolution}:${Math.round(durationSec)}s`;
  db.prepare(`
    INSERT INTO api_usage (provider, feature, tokens_in, tokens_out, images, cost_usd)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run('fal', feature, 0, 0, 0, cost);
}
