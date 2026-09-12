import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';

const ANALYZE_PROMPT = (
  url: string,
  productData?: { title: string; image: string | null; price: string; storeDomain: string; description?: string | null; productType?: string | null; tags?: string | null } | null,
) => `You are a performance marketing expert and creative director for dropshipping ad videos.

${productData
  ? `Analyze this Shopify product:
Title: ${productData.title}
${productData.productType ? `Product Type / Category: ${productData.productType}` : ''}
${productData.tags ? `Tags: ${productData.tags}` : ''}
Price: $${productData.price}
Store: ${productData.storeDomain}
Product URL: ${url}
${productData.description ? `Product Description:\n${productData.description}` : ''}
${productData.image ? `(The product's real image is attached below — look at it to determine what the product physically is and where/how it is applied.)` : ''}`
  : `Analyze this product URL: ${url}`
}

Your job:
1. Identify the exact product name and write the PRIMARY USE CASE — how is this product physically used, by whom, on what/whom. Be precise. A pet brush is used by brushing it ON the animal, not on furniture.
2. Write a 2-3 sentence marketer's perspective focused on that actual use case and its video potential.
3. Assess how "video-friendly" this product is.
4. Generate EXACTLY 3 highly unique marketing angles — NOT generic. Each angle must:
   - Be grounded in the product's REAL primary use case — never invent a use case not in the description
   - Feel emotionally intelligent and tap into real consumer psychology
   - Have a strong hook for Meta/TikTok ads
   - Solve a specific real pain point tied to actual usage
   - Feel native to social media and realistic to scale

CRITICAL GROUNDING RULES — these prevent the #1 failure of this system (describing the wrong application area):
- Determine the application area (body part, surface, target) ONLY from the attached image, Product Type/Category, Tags, and Description. NEVER guess it from the title alone.
- If the product is for the BODY, do not say hair/face; if for hair, do not say skin; etc. Match the exact area stated or clearly visible.
- If the correct application area is genuinely unclear from the provided data, keep the language GENERIC ("apply as directed", "use on the target area") and DO NOT invent a specific body part or surface. Inventing a wrong area is far worse than staying generic.
- Every angle must show the product being used exactly as it is designed to be used. If it is a grooming brush for pets — show it being used ON the pet. If it is a skincare serum — show it applied to skin. Never drift to adjacent pain points that misrepresent how the product works.

For each angle, provide ALL 8 fields listed in the JSON structure below.

Return ONLY a JSON object (no markdown, no explanation):
{
  "productName": "exact product name",
  "primaryUseCase": "one sentence: exactly how this product is used, by whom, on what/whom — e.g. 'Owner brushes this slicker brush through their cat or dog's fur to remove loose hair and undercoat, then presses the self-clean button to eject collected fur from the bristles'",
  "productSummary": "2-3 sentence marketer's perspective on this product's actual use case and video potential",
  "videoFriendliness": "high | medium | low",
  "angles": [
    {
      "angleName": "Unique, memorable name for this angle",
      "emotionalDriver": "e.g. FOMO, aspiration, relief, identity, fear of missing out, belonging",
      "mainPainPoint": "the specific problem this angle addresses — concrete, tied to actual product use",
      "targetPersona": "specific: age range, context, situation, mindset — e.g. 'Cat owners 25-40 who hate dealing with shedding season'",
      "hookVariations": [
        "scroll-stopping hook 1 — bold, specific, NOT generic",
        "scroll-stopping hook 2",
        "scroll-stopping hook 3"
      ],
      "openingVisual": "describe the exact first image or visual moment — must show the product in its actual use context",
      "ugcCreatorType": "who should be on camera: age, look, energy, context — e.g. 'Pet owner 25-35, casual home setting, their cat or dog visible'",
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

// Fetch the product image and return a Claude vision block so the model can
// actually SEE what the product is and where it is applied. Grounding the
// application area in the image is the main defense against the wrong-body-area
// hallucination. Returns null on any failure so analysis still proceeds text-only.
async function imageBlock(imageUrl: string | null | undefined): Promise<Record<string, unknown> | null> {
  if (!imageUrl || !/^https?:\/\//.test(imageUrl)) return null;
  try {
    const res = await fetch(imageUrl, { signal: AbortSignal.timeout(8000) });
    if (!res.ok) return null;
    const contentType = (res.headers.get('content-type') || '').split(';')[0].trim();
    const allowed = ['image/jpeg', 'image/png', 'image/gif', 'image/webp'];
    const mediaType = allowed.includes(contentType) ? contentType : 'image/jpeg';
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length === 0 || buf.length > 4_500_000) return null; // Claude ~5MB base64 limit
    return {
      type: 'image',
      source: { type: 'base64', media_type: mediaType, data: buf.toString('base64') },
    };
  } catch {
    return null;
  }
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { url, productData: rawProductData } = await req.json();
  if (!url?.trim()) return NextResponse.json({ error: 'Product URL required' }, { status: 400 });

  const settings = await getSettings();
  const apiKey = settings['claude_api_key'];
  if (!apiKey) return NextResponse.json({ error: 'Claude API key not set in Settings' }, { status: 400 });

  // For URL mode (no productData): try to fetch public Shopify product JSON to get the real description
  let productData = rawProductData;
  if (!productData && url.includes('.myshopify.com/products/')) {
    try {
      const jsonUrl = url.replace(/\?.*$/, '') + '.json';
      const shopRes = await fetch(jsonUrl, { headers: { 'Accept': 'application/json' }, signal: AbortSignal.timeout(5000) });
      if (shopRes.ok) {
        const shopData = await shopRes.json() as { product?: { title?: string; body_html?: string; product_type?: string; tags?: string; images?: { src: string }[]; variants?: { price: string }[] } };
        if (shopData.product) {
          const p = shopData.product;
          productData = {
            title: p.title ?? '',
            image: p.images?.[0]?.src ?? null,
            price: p.variants?.[0]?.price ?? '0',
            storeDomain: new URL(url).hostname,
            description: p.body_html ?? null,
            productType: p.product_type ?? null,
            tags: p.tags ?? null,
          };
        }
      }
    } catch {
      // silently fall back to URL-only mode if fetch fails
    }
  }

  try {
    // Build a multimodal message: the grounding text plus the product image
    // (when available) so Claude can see the actual product and application area.
    const promptText = ANALYZE_PROMPT(url, productData ?? null);
    const img = await imageBlock(productData?.image ?? null);
    const content: Array<Record<string, unknown>> = img
      ? [{ type: 'text', text: promptText }, img]
      : [{ type: 'text', text: promptText }];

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
        messages: [{ role: 'user', content }],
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

    await logUsage('claude', 'ad-analyze', {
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
