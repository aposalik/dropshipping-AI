import type { LayoutSpec } from './post-composer';

/*
 * The BRAND-mode planner prompt.
 *
 * Lifted out of app/api/preplarge/plan-post/route.ts so the offline harness
 * (scripts/test-post.ts) can exercise the EXACT prompt the route uses. When the
 * harness carried its own copy of a prompt it drifted from production within a
 * day, and the drift was invisible until a render came out wrong in the UI only.
 *
 * Route files may not export arbitrary symbols in the App Router — only the HTTP
 * handlers and the recognised config keys — so this cannot live there.
 */

/* The style-spec contract. These keys must stay in lockstep with
 * lib/post-composer.ts → normalizeSpec(). */
export const STYLE_SPEC_SCHEMA = `"styleSpec": {
    "archetype": "photo-hero-minimal" | "text-over-photo" | "split-text-photo" | "stacked-text-top" | "stacked-text-bottom",
    "hasHeadline": boolean,
    "hasSubtext": boolean,
    "hasCtaButton": boolean,
    "hasAccentLine": boolean,
    "logoPosition": "top-left" | "top-center" | "top-right" | "bottom-left" | "bottom-center" | "bottom-right" | "none",
    "logoWidthRatio": number (0.08-0.40, fraction of canvas width the logo occupies),
    "textAlign": "left" | "center",
    "textBlockAnchor": "top" | "center" | "bottom",
    "headlineSizeRatio": number (0.04-0.14, headline cap-height as fraction of canvas width),
    "subtextSizeRatio": number (0.018-0.045),
    "overlayStyle": "none" | "bottom-gradient" | "top-gradient" | "left-gradient" | "full-scrim",
    "overlayStrength": number (0-1, how dark the scrim over the photo is),
    "isLightBackground": boolean (true if the text sits on a light/white area),
    "headlineColor": "#RRGGBB (sampled from the reference's headline text)",
    "subtextColor": "#RRGGBB",
    "accentColor": "#RRGGBB (the accent line / highlight colour)",
    "ctaBgColor": "#RRGGBB (the CTA button fill)",
    "ctaTextColor": "#RRGGBB",
    "heroTreatment": "one English sentence describing the reference photo's lighting, colour grade, contrast, depth of field and camera angle — photography only, ignore any text/logos in it",
    "detailedDescription": "one English sentence on the overall composition and spatial hierarchy",
    "backgroundStyle": "photo" | "flat-colour" | "photo-on-flat",
    "backgroundColor": "#RRGGBB — the flat background colour, sampled. Required unless backgroundStyle is photo",
    "decorStyle": "none" | "concentric-circles" | "corner-blob" | "diagonal-band",
    "decorColor": "#RRGGBB — the colour of those background shapes",
    "subjectPlacement": "full-bleed" | "right-half" | "left-half" | "bottom-right" | "bottom-center",
    "subjectScale": number (0.25-1.0, fraction of canvas width the cut-out subject occupies)
  }`;

/*
 * The single most consequential field in the whole spec. Before it existed the
 * compositor only knew how to make "photograph + gradient scrim", so a flat
 * brand advertisement came back as a stock photo with a dark wash over it —
 * structurally unlike the reference in every way that matters.
 */
export const BACKGROUND_GUIDE = `CLASSIFY THE BACKGROUND FIRST — this decides everything downstream:

  backgroundStyle "photo"          the reference is a photograph filling the
                                   frame, with text laid over it.
  backgroundStyle "flat-colour"    a solid or simply patterned colour field with
                                   text and graphics on it and NO photographic
                                   subject at all.
  backgroundStyle "photo-on-flat"  a solid colour field with a CUT-OUT subject
                                   (a person, a product, a box) placed on it —
                                   the subject has a hard edge against the
                                   colour rather than being a full-frame scene.
                                   Most modern brand ads are this.

If you choose "photo" for a reference that is actually a flat ad, the output
will be a stock photograph with a dark gradient over it and will look nothing
like the reference. Sample the background colour precisely with an eyedropper;
"roughly blue" is not good enough. Set overlayStyle to "none" for both flat
styles — a scrim over a flat colour just muddies it.`;

export function buildPlanPrompt(
  description: string,
  format: string,
  hasReference: boolean,
  libraryUrls: string[]
): string {
  const formatLabel = format === '3:4'
    ? 'Instagram Post (1080x1350px, 3:4 portrait)'
    : 'Instagram Story (1080x1920px, 9:16 portrait)';

  return `You are a professional social media marketing expert specializing in Turkish e-commerce logistics.
Create an Instagram post plan for PrepLarge — a Turkish-owned fulfillment warehouse in New Jersey, USA.

TOPIC / USER DESCRIPTION:
${description}

POST FORMAT: ${formatLabel}

${hasReference ? `A REFERENCE IMAGE IS ATTACHED. Study it like a designer: its layout archetype, where text sits versus the imagery, text alignment and vertical anchor, the exact colours (sample them), whether there is an accent line / CTA button, the logo placement and relative size, and the treatment. Reproduce THIS structure in the styleSpec below. Do NOT copy its literal text or logo — only its design system.

${BACKGROUND_GUIDE}

heroImagePrompt MUST match the background style you chose. For "photo" describe the full scene as usual. For "photo-on-flat" describe ONLY the isolated subject — one person or one product, nothing else, no environment. For "flat-colour" there is no subject at all, so return an empty string.
` : ''}${libraryUrls.length > 0 ? `BRAND LIBRARY: Logo and brand assets available at: ${libraryUrls.join(', ')}
` : ''}

ABOUT PREPLARGE:
- Fulfillment warehouse in New Jersey, USA for Turkish e-commerce sellers
- Clients sell on Amazon, Walmart, Etsy, eBay targeting US customers
- Services: storage, labeling, packaging, fast US domestic shipping (2-5 days vs 2-4 weeks from Turkey)
- Brand logo: orange flame icon + "PrepLarge" ("Prep" in brand color, "Large" in orange)
- Always use TURKISH language for all copy

IMAGE SOURCE RECOMMENDATION:
- Recommend "pexels" (real stock photo) when: human emotion, authentic workplace, real people, lifestyle
- Recommend "ai-generated" when: branded composite, impossible scenario, abstract concept

Return ONLY valid JSON (no markdown, no explanation):
{
  "headline": "ALL CAPS bold Turkish headline (max 7 words, punchy and impactful)",
  "subtext": "Turkish supporting text, 1-2 sentences explaining the value proposition",
  "ctaText": "Turkish CTA button text (3-5 words, action-oriented)",
  "layout": "split-left-text-right-visual" | "top-text-bottom-visual" | "overlay-text-on-visual",
  "heroImageSource": "pexels" | "ai-generated",
  "pexelsQuery": "ALWAYS provide: specific English Pexels search query. Be precise — include person type, action, setting, mood. Example: 'stressed warehouse worker surrounded by cardboard boxes frustrated expression'",
  "heroImagePrompt": "ALWAYS provide: detailed English prompt for AI image generation. Photorealistic, NO text in image. Include: subject, action, setting, lighting, style.",
  "captionText": "Full Instagram caption in Turkish: 2-3 engaging sentences + 5-8 relevant hashtags. Include PrepLarge brand mention.",
  ${hasReference ? STYLE_SPEC_SCHEMA : `"styleSpec": null`}
}`;
}

/* ─── Layer 1 prompt: the hero plate, and NOTHING else ─────────── */
export interface PostPlan {
  headline: string;
  subtext: string;
  ctaText: string;
  heroImagePrompt?: string;
}

/* ─── Layer 1: the hero photograph, and NOTHING else ──────────── */
/*
 * The old pipeline asked one model for background + layout + Turkish
 * typography + logo in a single shot. That is why text came out truncated,
 * the CTA pill was empty, and the logo was a redrawn approximation that also
 * got painted onto the cardboard box. Layer 1 now produces a clean plate.
 */
export function buildHeroPrompt(plan: PostPlan, spec: LayoutSpec, hasStyleRef: boolean): string {
  /*
   * A cut-out subject is a different brief from a scene, not a variation on
   * one. Asking for "an editorial photograph" and then keying it produces a
   * subject standing in a cropped fragment of room; asking for an isolated
   * subject on a chroma seamless produces something the compositor can
   * actually place on a flat plate. The key colour has to be named here
   * because cutoutSubject() in post-composer.ts keys on exactly this value.
   */
  if (spec.backgroundStyle === 'photo-on-flat') {
    return `Produce a single isolated subject cut-out for a flat brand advertisement.

SUBJECT — this and nothing else:
${plan.heroImagePrompt || 'a friendly warehouse courier holding a plain cardboard parcel'}

BACKGROUND — this is a chroma key, follow it exactly:
The entire background is one completely flat, uniform, saturated MAGENTA
(#FF00FF) seamless. Absolutely no gradient, no vignette, no shadow on the
background, no floor, no horizon line, no props, no scenery. The subject must be
fully separated from it with a clean, crisp edge and no motion blur.

FRAMING:
Vertical portrait. The subject is centred with generous magenta margin on all
four sides and is not cropped by any edge. Full figure or three-quarter crop.

LIGHTING:
${spec.heroTreatment}
Even, professional studio lighting on the subject. Any contact shadow must fall
on the subject itself, never onto the magenta.

ABSOLUTE PROHIBITIONS:
- No text, letters, words, numbers, captions or watermarks anywhere
- No logos, brand marks, wordmarks or icons on clothing, packaging or products
- No buttons, badges, frames, borders or user interface elements
- No second subject, no background objects, no environment of any kind

The magenta is removed programmatically afterwards. Any magenta cast, spill or
reflection on the subject ruins the cut-out, and anything other than the subject
left in the frame will be cut out along with it.`;
  }

  return `Produce a single photorealistic editorial photograph for a brand social media post.

SUBJECT:
${plan.heroImagePrompt || 'a modern logistics fulfilment warehouse scene, professional and clean'}

PHOTOGRAPHIC TREATMENT:
${spec.heroTreatment}
${spec.detailedDescription ? `Compositional feel to echo: ${spec.detailedDescription}` : ''}

FRAMING:
Vertical portrait. Keep the ${spec.archetype === 'split-text-photo' ? 'left 45%' : spec.textBlockAnchor === 'bottom' ? 'lower third' : spec.textBlockAnchor === 'top' ? 'upper third' : 'left half'} visually calm and uncluttered — quiet tone, low detail, no important subject matter there. Graphics will be placed over that area later.

${hasStyleRef ? `STYLE REFERENCE:
The attached reference image is provided for PHOTOGRAPHY ONLY — match its lighting, colour grade, contrast, depth of field and camera angle.
Completely ignore any text, logos, buttons, captions or interface elements in the reference. Do not reproduce them.

` : ''}ABSOLUTE PROHIBITIONS — the output must contain NONE of the following:
- No text, letters, words, numbers, captions or watermarks anywhere in the frame
- No logos, brand marks, wordmarks, emblems or icons — not on products, packaging, boxes, vehicles, walls or signage
- No buttons, badges, stickers, banners, frames or user interface elements
- No collage, no split panels, no borders

This is a clean photographic plate. Any text or logo in the output makes it unusable.`;
}

