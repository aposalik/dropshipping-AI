import { execute } from './db';

// Pricing as of 2025
const CLAUDE_INPUT_PER_M  = 3.00;   // claude-sonnet-5 input  $/1M tokens
const CLAUDE_OUTPUT_PER_M = 15.00;  // claude-sonnet-5 output $/1M tokens
const DALLE3_PER_IMAGE    = 0.040;  // DALL-E 3 standard 1024×1024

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

// HeyGen Avatar III pricing ($/sec)
const HEYGEN_PRICING: Record<string, number> = {
  'photo_avatar': 0.0165,
  'custom_video_avatar': 0.01,
  'studio_avatar': 0.01,
};

// TTS pricing per 1000 characters
const TTS_PRICING: Record<string, number> = {
  'google-tts': 0.016,
  'elevenlabs': 0.30,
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

export async function logUsage(
  provider: 'claude' | 'openai' | 'google' | 'elevenlabs',
  feature: string,
  opts: { tokensIn?: number; tokensOut?: number; images?: number }
) {
  const tokensIn  = opts.tokensIn  ?? 0;
  const tokensOut = opts.tokensOut ?? 0;
  const images    = opts.images    ?? 0;

  const cost = provider === 'claude'
    ? claudeCost(tokensIn, tokensOut)
    : imageCost(images);
  // Google is currently priced roughly like OpenAI for image gen — imageCost() covers both.

  await execute(
    'INSERT INTO api_usage (provider, feature, tokens_in, tokens_out, images, cost_usd) VALUES (?, ?, ?, ?, ?, ?)',
    [provider, feature, tokensIn, tokensOut, images, cost]
  );
}

export async function logFalUsage(videoModel: string, durationSec: number, resolution = '480p') {
  const cost = falVideoCost(videoModel, durationSec, resolution);
  const feature = `video-generated:${videoModel}:${resolution}:${Math.round(durationSec)}s`;
  await execute(
    'INSERT INTO api_usage (provider, feature, tokens_in, tokens_out, images, cost_usd) VALUES (?, ?, ?, ?, ?, ?)',
    ['fal', feature, 0, 0, 0, cost]
  );
}

export function heygenCost(durationSec: number, avatarType = 'photo_avatar'): number {
  const perSec = HEYGEN_PRICING[avatarType] ?? 0.0165;
  return perSec * durationSec;
}

export function ttsCost(charCount: number, providerId = 'google-tts'): number {
  const per1k = TTS_PRICING[providerId] ?? 0.016;
  return (charCount / 1000) * per1k;
}

export async function logHeygenUsage(durationSec: number, avatarType = 'photo_avatar') {
  const cost = heygenCost(durationSec, avatarType);
  const feature = `avatar-video:${avatarType}:${Math.round(durationSec)}s`;
  await execute(
    'INSERT INTO api_usage (provider, feature, tokens_in, tokens_out, images, cost_usd) VALUES (?, ?, ?, ?, ?, ?)',
    ['heygen', feature, 0, 0, 0, cost]
  );
}

export async function logApifyUsage(feature: string, costUsd: number) {
  await execute(
    'INSERT INTO api_usage (provider, feature, tokens_in, tokens_out, images, cost_usd) VALUES (?, ?, ?, ?, ?, ?)',
    ['apify', feature, 0, 0, 0, costUsd]
  );
}

export async function logTTSUsage(charCount: number, providerId = 'google-tts') {
  const cost = ttsCost(charCount, providerId);
  const feature = `tts:${providerId}:${charCount}chars`;
  await execute(
    'INSERT INTO api_usage (provider, feature, tokens_in, tokens_out, images, cost_usd) VALUES (?, ?, ?, ?, ?, ?)',
    [providerId === 'google-tts' ? 'google' : 'elevenlabs', feature, 0, 0, 0, cost]
  );
}
