import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'crypto';
import sharp from 'sharp';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { logUsage } from '@/lib/usage';
import {
  composePost, normalizeSpec, outputSize, ensureFonts, prepareLogo,
  buildBrandVerifyPrompt, HOUSE_SPEC,
  type LayoutSpec, type BrandVerifyResult,
} from '@/lib/post-composer';
import {
  buildConceptRenderPrompt, buildVerifyPrompt, normalizeConceptSpec,
  fitStrategyFor,
  type ConceptSpec, type VerifyResult, type LogoSlot,
} from '@/lib/concept-post';
import { fitToFormat } from '@/lib/fit-format';
import { buildHeroPrompt, type PostPlan } from '@/lib/brand-plan';

export const maxDuration = 300;

/* ─── Cloudinary ──────────────────────────────────────────────── */
async function uploadToCloudinary(buffer: Buffer, settings: Record<string, string>): Promise<string | null> {
  const cloudName = settings['cloudinary_cloud_name'];
  const cloudKey = settings['cloudinary_api_key'];
  const cloudSecret = settings['cloudinary_api_secret'];
  if (!cloudName || !cloudKey || !cloudSecret) return null;

  const timestamp = Math.round(Date.now() / 1000);
  const folder = 'preplarge/posts';
  const signature = createHash('sha1')
    .update(`folder=${folder}&timestamp=${timestamp}${cloudSecret}`).digest('hex');

  const fd = new FormData();
  fd.append('file', new Blob([new Uint8Array(buffer)], { type: 'image/png' }), 'post.png');
  fd.append('timestamp', String(timestamp));
  fd.append('signature', signature);
  fd.append('api_key', cloudKey);
  fd.append('folder', folder);

  const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
    method: 'POST', body: fd,
  });
  const data = await res.json() as { secure_url?: string };
  return data.secure_url || null;
}

/* ─── Types ───────────────────────────────────────────────────── */

async function fetchBuffer(url: string): Promise<Buffer> {
  const res = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0' } });
  if (!res.ok) throw new Error(`Fetch failed ${res.status} for ${url.slice(0, 80)}`);
  return Buffer.from(await res.arrayBuffer());
}

async function generateHero(
  prompt: string, styleRefUrl: string | null, openaiKey: string, model: string,
): Promise<{ buffer: Buffer; tokens: number }> {
  const size = '1024x1536'; // gpt-image only supports 1024x1024 / 1024x1536 / 1536x1024
  let res: Response;

  if (styleRefUrl) {
    const fd = new FormData();
    fd.append('model', model);
    fd.append('prompt', prompt);
    fd.append('size', size);
    fd.append('quality', 'high');
    fd.append('n', '1');
    fd.append('input_fidelity', 'high'); // without this, input detail is largely discarded
    const buf = await fetchBuffer(styleRefUrl);
    fd.append('image[]', new Blob([new Uint8Array(buf)], { type: 'image/png' }), 'style_ref.png');
    res = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST', headers: { Authorization: `Bearer ${openaiKey}` }, body: fd,
    });
  } else {
    res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
      // NOTE: no response_format — gpt-image rejects it and always returns b64_json.
      body: JSON.stringify({ model, prompt, size, quality: 'high', n: 1 }),
    });
  }

  const data = await res.json() as {
    data?: { b64_json?: string }[];
    usage?: { total_tokens?: number };
    error?: { message: string };
  };
  if (!res.ok || data.error) throw new Error(data.error?.message || `OpenAI image error ${res.status}`);
  const b64 = data.data?.[0]?.b64_json;
  if (!b64) throw new Error('OpenAI returned no image');
  return { buffer: Buffer.from(b64, 'base64'), tokens: data.usage?.total_tokens ?? 0 };
}

/* ─── Concept mode: single-shot render ────────────────────────── */
/*
 * Brand mode deliberately separates plate from typography. Concept mode
 * deliberately does NOT: the frame violation only reads correctly when the
 * payload, its shadows and the interface it covers are all resolved in the same
 * generative pass. Split them and the payload becomes a flat pasted layer that
 * stops dead at the panel border, which is the exact failure this mode exists
 * to avoid.
 */
async function renderConcept(
  prompt: string, styleRefUrl: string | null, logoRefUrl: string | null,
  openaiKey: string, model: string, fidelity: string,
): Promise<{ buffer: Buffer; tokens: number }> {
  // gpt-image only accepts these three sizes; 1024x1536 is the tallest and gets
  // cropped to the requested Instagram format afterwards.
  const size = '1024x1536';
  let res: Response;

  // Attachment ORDER is the only thing tying each image to the role the prompt
  // assigns it, so reference must always precede logo.
  const attachments: { url: string; name: string }[] = [];
  if (styleRefUrl) attachments.push({ url: styleRefUrl, name: 'reference.png' });
  if (logoRefUrl) attachments.push({ url: logoRefUrl, name: 'logo.png' });

  if (attachments.length) {
    const fd = new FormData();
    fd.append('model', model);
    fd.append('prompt', prompt);
    fd.append('size', size);
    fd.append('quality', 'high');
    fd.append('n', '1');
    /*
     * `input_fidelity` is a single global knob, and the two attachment roles
     * want opposite values: the reference wants LOW (copy the structure, not the
     * pixels) while a logo attachment wants HIGH (copy the pixels exactly).
     * Pinned high, /v1/images/edits behaves as a preservation endpoint and
     * carries the reference's own presentation wrapper — its rounded card, its
     * shadow, its backdrop — straight into the output, which no amount of prompt
     * wording reliably overrides.
     *
     * Now that the logo is stamped on afterwards there is only one attachment
     * left and only one right answer for it, so this defaults to 'low'. The
     * setting is the escape hatch for references whose layout stops surviving.
     */
    fd.append('input_fidelity', fidelity);
    for (const a of attachments) {
      const buf = await fetchBuffer(a.url);
      fd.append('image[]', new Blob([new Uint8Array(buf)], { type: 'image/png' }), a.name);
    }
    res = await fetch('https://api.openai.com/v1/images/edits', {
      method: 'POST', headers: { Authorization: `Bearer ${openaiKey}` }, body: fd,
    });
  } else {
    res = await fetch('https://api.openai.com/v1/images/generations', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ model, prompt, size, quality: 'high', n: 1 }),
    });
  }

  const data = await res.json() as {
    data?: { b64_json?: string }[];
    usage?: { total_tokens?: number };
    error?: { message: string };
  };
  if (!res.ok || data.error) throw new Error(data.error?.message || `OpenAI image error ${res.status}`);
  const b64 = data.data?.[0]?.b64_json;
  if (!b64) throw new Error('OpenAI returned no image');
  return { buffer: Buffer.from(b64, 'base64'), tokens: data.usage?.total_tokens ?? 0 };
}

/* ─── Concept mode: deterministic logo stamp ──────────────────── */
/*
 * An image model cannot paste a file. Shown a logo it re-synthesises one, so the
 * icon geometry, the letterform weights and often the colour drift on every
 * render — observed: the orange flame lockup coming back as a flat white
 * monochrome mark with different vector shapes. No prompt wording fixes that,
 * because the model is not failing to follow an instruction, it is doing the
 * only thing it can do.
 *
 * Brand mode has always pasted the real file with Sharp. Concept mode skipped it
 * on the reasoning that a single generative pass is what makes the frame
 * violation read — which is true of the PAYLOAD and has nothing to do with the
 * brand mark. So the mark is stamped here, after fitToFormat, onto the final
 * 1080x1350 canvas: pasting before the crop would move it.
 */
const LOGO_WIDTH_RATIO = 0.24;   // matches the reserved space named in the prompt
const LOGO_MARGIN_RATIO = 0.07;

async function regionLuma(
  png: Buffer, box: { left: number; top: number; width: number; height: number },
): Promise<number | null> {
  try {
    const { data, info } = await sharp(png).extract(box).raw().toBuffer({ resolveWithObject: true });
    let sum = 0, n = 0;
    for (let i = 0; i < data.length; i += info.channels) {
      sum += 0.299 * data[i] + 0.587 * data[i + 1] + 0.114 * data[i + 2];
      n++;
    }
    return n ? sum / n : null;
  } catch {
    return null;
  }
}

async function stampLogo(
  png: Buffer, logoUrl: string, slot: LogoSlot, width: number, height: number,
): Promise<Buffer> {
  if (slot === 'none') return png;
  const raw = await fetchBuffer(logoUrl);
  const lw = Math.round(width * LOGO_WIDTH_RATIO);
  const margin = Math.round(width * LOGO_MARGIN_RATIO);

  // Prepared once flat to learn the trimmed aspect ratio, because the placement
  // box has to be known before the plate underneath it can be measured, and the
  // measurement is what decides whether near-neutral ink gets flipped.
  const probe = await prepareLogo(raw, lw, null);
  const probeMeta = await sharp(probe).metadata();
  const lh = Math.round(((probeMeta.height ?? lw) / (probeMeta.width ?? lw)) * lw);

  const [vpos, hpos] = slot.split('-');
  const left = hpos === 'left' ? margin
    : hpos === 'right' ? width - margin - lw
    : Math.round((width - lw) / 2);
  const top = vpos === 'top' ? margin : height - margin - lh;

  const clampedLeft = Math.max(0, Math.min(left, Math.max(0, width - lw)));
  const clampedTop = Math.max(0, Math.min(top, Math.max(0, height - lh)));

  const bgLuma = await regionLuma(png, {
    left: clampedLeft, top: clampedTop,
    width: Math.min(lw, width - clampedLeft),
    height: Math.min(lh, height - clampedTop),
  });

  const logo = bgLuma === null ? probe : await prepareLogo(raw, lw, bgLuma);
  return sharp(png)
    .composite([{ input: logo, left: clampedLeft, top: clampedTop }])
    .png().toBuffer();
}

/*
 * The two failure modes of a single-shot render — the trick not landing, and
 * garbled Turkish glyphs — are both invisible without vision, and both produce
 * a confidently wrong image rather than an obviously broken one. So the render
 * is inspected before it is ever returned.
 */
async function inspect(
  png: Buffer, prompt: string, openaiKey: string, model: string, label: string,
): Promise<Record<string, unknown> | null> {
  try {
    const dataUrl = `data:image/png;base64,${png.toString('base64')}`;
    const res = await fetch('https://api.openai.com/v1/chat/completions', {
      method: 'POST',
      headers: { Authorization: `Bearer ${openaiKey}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model,
        max_tokens: 900,
        temperature: 0,
        response_format: { type: 'json_object' },
        messages: [{
          role: 'user',
          content: [
            { type: 'image_url', image_url: { url: dataUrl, detail: 'high' } },
            { type: 'text', text: prompt },
          ],
        }],
      }),
    });
    const data = await res.json() as {
      choices?: { message: { content: string } }[];
      usage?: { prompt_tokens: number; completion_tokens: number };
      error?: { message: string };
    };
    if (!res.ok || data.error) return null;
    await logUsage('openai', label, {
      tokensIn: data.usage?.prompt_tokens ?? 0,
      tokensOut: data.usage?.completion_tokens ?? 0,
    });
    const match = (data.choices?.[0]?.message?.content ?? '').match(/\{[\s\S]*\}/);
    return match ? JSON.parse(match[0]) as Record<string, unknown> : null;
  } catch {
    // An unreachable or unparseable inspector must never destroy a render that
    // may well be fine. Treat it as unverified, not as failed.
    return null;
  }
}

/* Every flag defaults to true: an inspector that omits a field has not found a
 * problem with it, and `pass` alone decides whether the retry fires. */
const flag = (o: Record<string, unknown>, k: string) => o[k] !== false;
const problems = (o: Record<string, unknown>) =>
  Array.isArray(o.problems) ? o.problems.map(String) : [];
const correction = (o: Record<string, unknown>) =>
  typeof o.correction === 'string' ? o.correction : '';

async function verifyConcept(
  png: Buffer, spec: ConceptSpec, openaiKey: string, model: string, logoStamped: boolean,
): Promise<VerifyResult | null> {
  const v = await inspect(
    png, buildVerifyPrompt(spec, { logoStamped }), openaiKey, model, 'preplarge-post-verify',
  );
  if (!v) return null;
  return {
    fullBleed: flag(v, 'fullBleed'),
    logoOk: flag(v, 'logoOk'),
    mechanicOk: flag(v, 'mechanicOk'),
    spellingOk: flag(v, 'spellingOk'),
    turkishGlyphsOk: flag(v, 'turkishGlyphsOk'),
    noGibberish: flag(v, 'noGibberish'),
    chromeOk: flag(v, 'chromeOk'),
    noAppShell: flag(v, 'noAppShell'),
    pass: v.pass === true,
    problems: problems(v),
    correction: correction(v),
  };
}

async function verifyBrand(
  png: Buffer, spec: LayoutSpec, copy: { headline?: string; subtext?: string; ctaText?: string },
  openaiKey: string, model: string,
): Promise<BrandVerifyResult | null> {
  const v = await inspect(
    png, buildBrandVerifyPrompt(spec, copy), openaiKey, model, 'preplarge-brand-verify',
  );
  if (!v) return null;
  return {
    textLegible: flag(v, 'textLegible'),
    textComplete: flag(v, 'textComplete'),
    subjectClean: flag(v, 'subjectClean'),
    logoClean: flag(v, 'logoClean'),
    matchesStyle: flag(v, 'matchesStyle'),
    pass: v.pass === true,
    problems: problems(v),
    correction: correction(v),
  };
}


/* ─── Handler ─────────────────────────────────────────────────── */
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const {
    postPlan, heroSource, heroImageUrl, referenceImageUrl,
    referenceAnalysis, libraryUrls, logoUrl, format, conceptSpec,
  } = await req.json() as {
    postPlan: PostPlan;
    heroSource?: 'pexels' | 'ai';
    heroImageUrl?: string | null;
    referenceImageUrl?: string | null;
    referenceAnalysis?: unknown;
    libraryUrls?: string[];
    logoUrl?: string | null;
    format?: string;
    conceptSpec?: unknown;
  };

  if (!postPlan && !conceptSpec) {
    return NextResponse.json({ error: 'postPlan required' }, { status: 400 });
  }

  const settings = await getSettings();
  const openaiKey = settings['openai_api_key'];

  /* ── Concept mode ─────────────────────────────────────────── */
  if (conceptSpec) {
    if (!openaiKey) {
      return NextResponse.json({ error: 'OpenAI API key not configured in Settings' }, { status: 400 });
    }
    const spec = normalizeConceptSpec(conceptSpec);
    const { width, height } = outputSize(format || '3:4');
    const imageModel = settings['preplarge_concept_model']
      || settings['preplarge_image_model']
      || 'gpt-image-1.5';
    const visionModel = settings['openai_post_model'] || 'gpt-4o';

    // Same resolution order brand mode uses, so a logo picked in the brand
    // library reaches both modes identically.
    const conceptLogo = logoUrl
      || (libraryUrls || []).find(u => /\.(jpg|jpeg|png|gif|webp)(\?|$)/i.test(u))
      || null;

    // 'composite' stamps the real file; 'generate' is the old behaviour, kept as
    // an escape hatch for layouts where the mark has to be integrated into the
    // artwork rather than sat on top of it.
    const logoMode = settings['preplarge_concept_logo_mode'] === 'generate'
      ? 'generate' as const
      : 'composite' as const;
    const stamping = !!conceptLogo && logoMode === 'composite' && spec.logoSlot !== 'none';
    // See renderConcept: 'high' makes /images/edits preserve the reference's own
    // presentation wrapper. 'low' is correct for a structural reference.
    const fidelity = settings['preplarge_concept_fidelity'] === 'high' ? 'high' : 'low';

    try {
      const basePrompt = buildConceptRenderPrompt(spec, {
        hasReference: !!referenceImageUrl,
        hasLogo: !!conceptLogo,
        logoMode,
      });
      let png: Buffer | null = null;
      let verdict: VerifyResult | null = null;
      let attempts = 0;

      // One corrective retry. A second failure returns the image anyway, with
      // the problems attached, so the operator decides instead of the route
      // silently shipping a broken post or silently burning another render.
      for (let attempt = 0; attempt < 2; attempt++) {
        attempts = attempt + 1;
        const prompt = attempt === 0 || !verdict?.correction
          ? basePrompt
          : `${basePrompt}\n\nCORRECTIONS — the previous attempt failed inspection. Fix these specifically:\n${verdict.correction}`;

        const r = await renderConcept(
          prompt, referenceImageUrl || null,
          // Attaching the logo is what invites the model to redraw it, so when
          // it is going to be stamped on it is not sent to the renderer at all.
          stamping ? null : conceptLogo,
          openaiKey, imageModel, fidelity,
        );
        await logUsage('openai', 'preplarge-concept-render', { tokensIn: 0, tokensOut: r.tokens });
        png = await fitToFormat(r.buffer, width, height, fitStrategyFor(spec.surface));

        // Stamped before verification so the inspector judges the image that
        // actually ships, not an intermediate without the brand mark on it.
        if (stamping) {
          try {
            png = await stampLogo(png, conceptLogo!, spec.logoSlot, width, height);
          } catch {
            // A bad or unreachable logo file must not destroy a good render.
          }
        }

        verdict = await verifyConcept(png, spec, openaiKey, visionModel, stamping);
        if (!verdict || verdict.pass) break;
      }

      const url = await uploadToCloudinary(png!, settings);
      return NextResponse.json({
        imageUrl: url || `data:image/png;base64,${png!.toString('base64')}`,
        meta: {
          mode: 'concept',
          heroOrigin: imageModel,
          mechanic: spec.mechanic,
          payloadSwap: spec.payloadSwap,
          // Surfaced so "why does this look like an Instagram screenshot?" can
          // be answered from the response instead of by re-reading the prompt.
          surface: spec.surface,
          chrome: spec.chrome,
          attempts,
          // Surfaced so "the logo is wrong" can be told apart from "no logo was
          // ever sent" without reading the server log.
          logoUsed: !!conceptLogo,
          logoMode: stamping ? 'composited' : logoMode,
          logoSlot: spec.logoSlot,
          inputFidelity: fidelity,
          size: `${width}x${height}`,
          verification: verdict
            ? {
                pass: verdict.pass,
                problems: verdict.problems,
                fullBleed: verdict.fullBleed,
                logoOk: verdict.logoOk,
                mechanicOk: verdict.mechanicOk,
                chromeOk: verdict.chromeOk,
                noAppShell: verdict.noAppShell,
                turkishGlyphsOk: verdict.turkishGlyphsOk,
              }
            : { pass: null, problems: ['Doğrulama yapılamadı — görsel kontrol edilmedi.'] },
        },
      });
    } catch (e: unknown) {
      return NextResponse.json(
        { error: e instanceof Error ? e.message : 'Concept post generation failed' },
        { status: 500 },
      );
    }
  }

  /* ── Brand mode (Layer 1 plate + Layer 2 compositor) ──────── */

  // The reference now drives the layout literally, instead of being reduced
  // to a light/dark boolean and two hex colours.
  const spec: LayoutSpec = referenceAnalysis ? normalizeSpec(referenceAnalysis) : HOUSE_SPEC;
  const { width, height } = outputSize(format || '3:4');
  const fontsOk = ensureFonts();

  const libImages = (libraryUrls || []).filter(u => /\.(jpg|jpeg|png|gif|webp)(\?|$)/i.test(u));
  const logoSrc = logoUrl || libImages[0] || null;
  const usePexels = heroSource === 'pexels' && !!heroImageUrl;

  try {
    // ── Layer 1 — hero plate ──────────────────────────────────
    let heroBuffer: Buffer;
    let heroOrigin: string;

    if (spec.backgroundStyle === 'flat-colour') {
      // Nothing photographic is composited in this style, so generating a hero
      // would burn an image call on a buffer composePost never reads.
      heroBuffer = Buffer.alloc(0);
      heroOrigin = 'none (flat-colour)';
    } else if (usePexels) {
      // A Pexels photo is a scene on its own background; keying it would
      // produce a subject standing in a fragment of room. Composite it as a
      // photo plate instead of pretending it is a cut-out.
      heroBuffer = await fetchBuffer(heroImageUrl!);
      heroOrigin = 'pexels';
      if (spec.backgroundStyle === 'photo-on-flat') spec.backgroundStyle = 'photo';
    } else {
      if (!openaiKey) {
        return NextResponse.json({ error: 'OpenAI API key not configured in Settings' }, { status: 400 });
      }
      const prompt = buildHeroPrompt(postPlan, spec, !!referenceImageUrl);
      const preferred = settings['preplarge_image_model'] || 'gpt-image-2';
      try {
        const r = await generateHero(prompt, referenceImageUrl || null, openaiKey, preferred);
        heroBuffer = r.buffer; heroOrigin = preferred;
        await logUsage('openai', 'preplarge-post-hero', { tokensIn: 0, tokensOut: r.tokens });
      } catch (e) {
        if (preferred === 'gpt-image-1') throw e;
        const r = await generateHero(prompt, referenceImageUrl || null, openaiKey, 'gpt-image-1');
        heroBuffer = r.buffer; heroOrigin = 'gpt-image-1 (fallback)';
        await logUsage('openai', 'preplarge-post-hero', { tokensIn: 0, tokensOut: r.tokens });
      }
    }

    // ── Layer 2 — deterministic composite ─────────────────────
    let logoBuffer: Buffer | null = null;
    if (logoSrc && spec.logoPosition !== 'none') {
      try { logoBuffer = await fetchBuffer(logoSrc); } catch { logoBuffer = null; }
    }

    const copy = {
      headline: postPlan.headline,
      subtext: postPlan.subtext,
      ctaText: postPlan.ctaText,
    };
    let png = await composePost({ heroBuffer, spec, ...copy, logoBuffer, width, height });

    /*
     * Inspect and, if the plate is at fault, rebuild the plate only. The
     * typography and the logo are deterministic, so a second pass over them
     * would return byte-identical output — the plate is the sole variable.
     * Skipped for flat-colour, which has no plate to regenerate.
     */
    let verify: BrandVerifyResult | null = null;
    const visionModel = settings['openai_post_model'] || 'gpt-4o';
    if (openaiKey) {
      verify = await verifyBrand(png, spec, copy, openaiKey, visionModel);
      const retriable = verify && !verify.pass
        && spec.backgroundStyle !== 'flat-colour' && !usePexels;
      if (retriable) {
        try {
          const retryPrompt = `${buildHeroPrompt(postPlan, spec, !!referenceImageUrl)}

CORRECTION — the previous attempt was rejected for these reasons. Fix them:
${verify!.problems.map(p => `- ${p}`).join('\n')}
${verify!.correction}`;
          const r = await generateHero(
            retryPrompt, referenceImageUrl || null, openaiKey,
            settings['preplarge_image_model'] || 'gpt-image-2',
          );
          await logUsage('openai', 'preplarge-post-hero-retry', { tokensIn: 0, tokensOut: r.tokens });
          const retryPng = await composePost({
            heroBuffer: r.buffer, spec, ...copy, logoBuffer, width, height,
          });
          const retryVerify = await verifyBrand(retryPng, spec, copy, openaiKey, visionModel);
          // Keep the retry only if it is genuinely better. A retry that fails
          // differently is not an improvement, and silently swapping it in
          // makes the failure look random across runs.
          if (!retryVerify || retryVerify.pass) {
            png = retryPng; heroOrigin += ' (corrected)'; verify = retryVerify;
          }
        } catch {
          // Keep the first render; a failed retry is not worse than no retry.
        }
      }
    }

    const url = await uploadToCloudinary(png, settings);
    return NextResponse.json({
      imageUrl: url || `data:image/png;base64,${png.toString('base64')}`,
      meta: {
        heroOrigin,
        archetype: spec.archetype,
        backgroundStyle: spec.backgroundStyle,
        rendered: {
          headline: spec.hasHeadline,
          subtext: spec.hasSubtext,
          cta: spec.hasCtaButton,
          accentLine: spec.hasAccentLine,
          logo: !!logoBuffer,
        },
        size: `${width}x${height}`,
        fontsOk,
        verify,
      },
    });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Post generation failed' },
      { status: 500 },
    );
  }
}
