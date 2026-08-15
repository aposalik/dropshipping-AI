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

const ANALYZE_PROMPT = (
  url: string,
  productData?: { title: string; image: string | null; price: string; storeDomain: string } | null,
) => `You are a performance marketing expert and creative director for dropshipping ad videos.

${productData
  ? `Analyze this Shopify product:
Title: ${productData.title}
Price: $${productData.price}
Store: ${productData.storeDomain}
Product URL: ${url}
${productData.image ? `Main Image: ${productData.image}` : ''}`
  : `Analyze this product URL: ${url}`
}

Your job:
1. Identify the product name and write a 2-3 sentence marketer's perspective on it
2. Assess how "video-friendly" this product is
3. Generate EXACTLY 3 highly unique marketing angles — NOT generic. Each angle must:
   - Feel emotionally intelligent and tap into real consumer psychology
   - Have a strong hook for Meta/TikTok ads
   - Solve a specific real pain point
   - Feel native to social media and realistic to scale

For each angle, provide ALL 8 fields listed in the JSON structure below.

Return ONLY a JSON object (no markdown, no explanation):
{
  "productName": "exact product name",
  "productSummary": "2-3 sentence marketer's perspective on this product and its video potential",
  "videoFriendliness": "high | medium | low",
  "angles": [
    {
      "angleName": "Unique, memorable name for this angle",
      "emotionalDriver": "e.g. FOMO, aspiration, relief, identity, fear of missing out, belonging",
      "mainPainPoint": "the specific problem this angle addresses — be concrete, not generic",
      "targetPersona": "specific: age range, context, situation, mindset — e.g. 'Working moms 28-38 who feel guilty about self-care'",
      "hookVariations": [
        "scroll-stopping hook 1 — bold, specific, NOT generic",
        "scroll-stopping hook 2",
        "scroll-stopping hook 3"
      ],
      "openingVisual": "describe the exact first image or visual moment that would appear — be specific",
      "ugcCreatorType": "who should be on camera: age, look, energy, context — e.g. 'Stylish woman 24-29, minimal makeup, cozy apartment'",
      "adStyle": "one of: Native UGC / Testimonial / Problem-Solution / Founder Story / Luxury / Humor / Comparison / Lifestyle"
    }
  ]
}`;

type ClaudeBlock = { type: string; text?: string };

function extractText(content: ClaudeBlock[] | undefined): string {
  if (!content?.length) throw new Error('Empty response from Claude');
  const block = content.find(b => b.type === 'text');
  if (!block?.text) throw new Error('No text block in Claude response');
  return block.text;
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { url, productData } = await req.json();
  if (!url?.trim()) return NextResponse.json({ error: 'Product URL required' }, { status: 400 });

  const settings = getSettings();
  const apiKey = settings['claude_api_key'];
  if (!apiKey) return NextResponse.json({ error: 'Claude API key not set in Settings' }, { status: 400 });

  try {
    const res = await fetch('https://api.anthropic.com/v1/messages', {
      method: 'POST',
      headers: {
        'x-api-key': apiKey,
        'anthropic-version': '2023-06-01',
        'content-type': 'application/json',
      },
      body: JSON.stringify({
        model: 'claude-sonnet-5',
        max_tokens: 2048,
        temperature: 1,
        messages: [{ role: 'user', content: ANALYZE_PROMPT(url, productData) }],
      }),
    });

    const data = await res.json() as {
      content: ClaudeBlock[];
      usage?: { input_tokens: number; output_tokens: number };
      error?: { message: string; type?: string };
    };

    if (!res.ok || data.error) {
      throw new Error(data.error?.message ?? `Claude API error ${res.status}`);
    }

    logUsage('claude', 'ad-analyze', {
      tokensIn: data.usage?.input_tokens ?? 0,
      tokensOut: data.usage?.output_tokens ?? 0,
    });

    const raw = extractText(data.content);
    const text = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const analysis = JSON.parse(text);
    return NextResponse.json(analysis);
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Analysis failed' }, { status: 500 });
  }
}
