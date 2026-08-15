import db from './db';

// Pricing as of 2025
const CLAUDE_INPUT_PER_M  = 3.00;   // claude-sonnet-5 input  $/1M tokens
const CLAUDE_OUTPUT_PER_M = 15.00;  // claude-sonnet-5 output $/1M tokens
const DALLE3_PER_IMAGE    = 0.040;  // DALL-E 3 standard 1024×1024

export function claudeCost(tokensIn: number, tokensOut: number): number {
  return (tokensIn / 1_000_000) * CLAUDE_INPUT_PER_M
       + (tokensOut / 1_000_000) * CLAUDE_OUTPUT_PER_M;
}

export function imageCost(count: number): number {
  return count * DALLE3_PER_IMAGE;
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
