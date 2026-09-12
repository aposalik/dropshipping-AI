/*
 * CONCEPT POST ENGINE
 * ───────────────────
 * A second, parallel pipeline to the Layer-1/Layer-2 compositor in
 * post-composer.ts. Both are valid; they solve different problems.
 *
 *   BRAND mode (post-composer.ts) — builds the plate and draws Turkish
 *   typography and the real logo file on top with Sharp. Pixel-exact, fully
 *   deterministic layout, text that cannot be misspelled.
 *
 *   CONCEPT mode (this file) — renders the entire post in ONE generative pass,
 *   chrome and typography included.
 *
 * Why concept mode has to exist:
 * A whole class of high-performing social posts are *composited illusions* —
 * a fake nested Instagram post whose photographic content violates the frame
 * of its own container, a product bursting through a border, a
 * screenshot-inside-a-screenshot. In every one of these the design IS the
 * chrome, the nested panels and the text, so no deterministic compositor can
 * express it.
 *
 * WHAT THIS FILE MUST NOT DO — learned the hard way:
 * The first version hardcoded ONE archetype (the nested-Instagram frame-break)
 * into the render prompt, the plan schema AND the verifier. Feeding it a flat
 * brand advertisement produced an Instagram app screenshot every single time,
 * complete with a follow button and engagement counts that were literally
 * pre-filled in the schema. Worse, the verifier failed any render whose payload
 * did not cross a panel edge, so the corrective retry actively converted a
 * correct flat ad BACK into a mockup.
 *
 * So the archetype is now read off the reference (`surface` + `chrome`) and
 * every archetype-specific block below is conditional on it.
 */

import type { FitStrategy } from './fit-format';

/* ─── The concept contract ────────────────────────────────────────
 * mechanic/payload/sections stay deliberately free-form. The moment you
 * constrain those to a fixed vocabulary you rebuild brand mode's archetype
 * problem: the model picks the nearest wrong option instead of describing what
 * it sees. `surface` and `chrome` ARE enums, because they select which prompt
 * blocks are emitted at all — a free-form answer cannot drive a branch.
 */

/** What kind of image this is. Selects the render prompt's opening frame,
 *  the canvas-margin policy, and whether a frame-break is demanded. */
export type Surface =
  | 'flat-graphic'      // flat brand ad: solid/patterned bg, headline, CTA, logo
  | 'nested-post'       // the composited illusion: a post inside a post
  | 'device-mockup'     // content shown on a phone/laptop screen in-scene
  | 'photo-composite';  // one edited photograph with graphic typography over it

/** How much social-interface furniture the reference actually contains. */
export type Chrome =
  | 'none'          // no interface at all — the overwhelmingly common case
  | 'post-header'   // avatar + username row only
  | 'post-full';    // header plus action row and engagement counts

/** Where the REAL logo file is stamped onto the finished render. The image model
 *  is told to leave this area calm and to draw no mark of its own — a generative
 *  reproduction of a logo is always a redraw, never the asset. */
export type LogoSlot =
  | 'top-left' | 'top-center' | 'top-right'
  | 'bottom-left' | 'bottom-center' | 'bottom-right'
  | 'none';

export interface ConceptSpec {
  /** Which archetype the reference belongs to. Read off the reference, never
   *  assumed — this is what stopped every post becoming an Instagram mockup. */
  surface: Surface;
  /** Interface furniture present IN THE REFERENCE. `none` unless the reference
   *  genuinely shows a social post UI. */
  chrome: Chrome;
  /** The reusable trick, topic-independent.
   *  e.g. "a nested social post whose payload breaks out of its own frame",
   *  or for a flat ad "a bold left-aligned claim beside a cut-out subject" */
  mechanic: string;
  /** What the mechanic acts on IN THE REFERENCE. e.g. "sand pouring from a tipper" */
  payload: string;
  /** The same mechanic re-aimed at OUR topic. This is the punchline.
   *  e.g. "lithium products other warehouses refuse to ship" */
  payloadSwap: string;
  /** Why the swap is funny/sharp — one sentence. Forces the model to justify
   *  the substitution rather than swapping nouns at random. */
  payloadRationale: string;
  /** Two-beat copy. For a nested-post the outer beat comments on the
   *  frame-break; for a flat ad it is simply the supporting line or CTA. */
  beats: { inner: string; outer: string };
  /** Every literal string that must appear, pinned. Unspecified text is where
   *  image models hallucinate glyphs. Chrome strings (username, metrics) are
   *  only present when `chrome` calls for them. */
  literalStrings: Record<string, string>;
  /** Spatial walkthrough. Image models follow top→bottom narration far more
   *  reliably than an unordered pile of adjectives. */
  sections: { top: string; middle: string; bottom: string };
  /** The frame-violation phrased as what it DOES to the interface. Empty when
   *  the reference has no frame violation — which is most references. */
  criticalTrick: string;
  /** Photographic or illustrative grade of the hero imagery. */
  treatment: string;
  /** Where the brand mark belongs in the layout. Drives the reserved-space
   *  instruction in the render prompt AND the deterministic stamp afterwards. */
  logoSlot: LogoSlot;
}

export interface ConceptPlan {
  captionText: string;
  conceptSpec: ConceptSpec;
}

/* Turkish is the house language for PrepLarge, but image models garble
 * ı ş ğ ç ö ü İ Ş Ğ Ç Ö Ü far more often than plain ASCII. Naming the glyphs
 * explicitly measurably improves them, and the verify pass re-checks them. */
const TURKISH_GLYPH_RULE = `TYPOGRAPHY — TURKISH:
All visible copy is TURKISH. Render Turkish characters exactly and legibly:
ı (dotless i), İ (dotted capital I), ş, Ş, ğ, Ğ, ç, Ç, ö, Ö, ü, Ü.
Never substitute an ASCII lookalike (never i for ı, never s for ş, never g for ğ).
Every word must be spelled correctly and be fully readable at a glance.`;

/* The output is a file that gets PUBLISHED to Instagram. An image of the
 * Instagram app is therefore never correct, in any mode, under any reference —
 * yet the model reaches for it constantly once any interface furniture is
 * mentioned. Observed: a full app screenshot with a bottom navigation bar from
 * a reference that contained no UI whatsoever. */
/*
 * THE defect this file kept shipping: a correct design rendered as a rounded
 * card with a drop shadow, floating on a flat backdrop, using ~20% of the canvas
 * for nothing. It has two independent causes and both need a global answer.
 *
 *   1. Design references are almost always PRESENTED as a mockup — that is how
 *      designs are shared on Dribbble, Behance and Pinterest. The planner was
 *      asked to classify "what the reference IS", so it faithfully reported the
 *      presentation wrapper, and the renderer faithfully rebuilt the wrapper
 *      instead of the design inside it.
 *   2. Two of the four surfaces (`nested-post`, `device-mockup`) actively
 *      MANDATED an empty border, so "inset floating object" was a legal, fully
 *      specified outcome rather than a bug.
 *
 * The deliverable is a 1080x1350 file that gets published. There is no surface,
 * no reference and no archetype for which an outer mat is correct, so full bleed
 * is stated once, globally, ahead of every per-surface rule.
 */
const FULL_BLEED_LAW = `THE CANVAS IS THE POST — READ THIS BEFORE ANYTHING ELSE:
The image you output IS the finished Instagram post. It is not a picture of a
post, not a presentation of a design, not a mockup, not a preview, not a design
being shown to someone.

So the artwork fills the entire canvas, edge to edge, corner to corner:
- The background colour, pattern or photograph touches all four edges.
- The canvas corners are SQUARE. Never round the corners of the artwork itself.
- No outer margin, mat, border, backdrop, wall, desk, paper stock or any other
  surface is visible around the design.
- The design does not sit on anything and does not float, so it casts NO drop
  shadow — there is nothing behind it for a shadow to fall onto.
- Never enclose the whole composition inside a card, rounded rectangle, panel,
  frame, phone, tablet, laptop, poster, billboard, sheet, sticker, polaroid or
  browser window.

If a strip of some other colour is visible anywhere around the outside of the
design, the render has FAILED. Enlarge the composition until the design itself
occupies 100% of the canvas.`;

/*
 * Emitted per surface, because a blanket ban on device bezels is unwinnable for
 * a device-mockup: its own opening line asks for a laptop or phone as a real
 * object in the scene, and this block then forbids the bezel that object is made
 * of. The model cannot satisfy both, the inspector fails whichever it picks, and
 * the corrective retry cannot help because the contradiction is in the prompt
 * rather than in the render. So for that one surface the rule is narrowed to
 * what it was always actually protecting against: the artwork being framed as a
 * screenshot of an app that is displaying it.
 */
const NO_APP_SHELL: Record<Surface, string> = {
  'flat-graphic': `NEVER RENDER THE HOST APPLICATION:
This image is the creative itself, not a screenshot of an app displaying it.
Do not draw a phone status bar (clock, battery, signal), a bottom navigation bar
(home / search / plus / reels / profile icons), a browser window, an address bar,
a device bezel, a keyboard, or any operating-system chrome. Nothing that frames
the artwork as "being viewed somewhere" may appear.`,
  'photo-composite': `NEVER RENDER THE HOST APPLICATION:
This image is the creative itself, not a screenshot of an app displaying it.
Do not draw a phone status bar (clock, battery, signal), a bottom navigation bar
(home / search / plus / reels / profile icons), a browser window, an address bar,
a device bezel, a keyboard, or any operating-system chrome. Nothing that frames
the artwork as "being viewed somewhere" may appear.`,
  'nested-post': `NEVER RENDER THE HOST APPLICATION:
This image is the creative itself, not a screenshot of an app displaying it.
The inner post panel is a designed element, NOT a phone screen: no status bar
(clock, battery, signal), no bottom navigation bar (home / search / plus / reels
/ profile icons), no browser window, no address bar, no device bezel and no
keyboard around it. Nothing may frame the artwork as "being viewed somewhere".`,
  'device-mockup': `THE DEVICE IS A PROP, NOT THE FRAME:
The phone or laptop is a physical object photographed inside the scene, so its
body and screen edge are expected. What must NOT appear is the software chrome
that would turn this into a screenshot: no operating-system status bar (clock,
battery, signal), no app navigation bar (home / search / plus / reels / profile
icons), no browser window and no address bar on the screen. And the DEVICE never
frames the whole image — the scene around it runs to all four canvas edges, so
the canvas is never itself a screen, a bezel or a browser window.`,
};

/*
 * Small lettering is the single most reliable way to fail inspection. gpt-image
 * renders headline-sized type acceptably and interface-sized type as convincing
 * nonsense, so any surface that puts an interface inside the artwork — a screen,
 * a post panel, a dashboard — will produce garbled words in its fields unless it
 * is told not to letter them at all. Suggesting UI with shape and colour costs
 * nothing visually and removes the failure entirely.
 */
const NO_INTERFACE_TEXT = `NO SMALL LETTERING INSIDE ANY INTERFACE:
Any screen, panel, dashboard, card, table, chart, label or menu that appears
inside the artwork carries NO readable body text. Do not fill its fields, rows,
buttons or captions with words — every attempt produces garbled nonsense.
Suggest that content with plain shapes instead: solid bars, blocks, rules and
flat blocks of colour, with no letterforms in them at all. The ONLY words
anywhere in this image are the exact strings pinned below, set at headline size.`;

const BRAND = `ABOUT PREPLARGE:
- Fulfillment warehouse in New Jersey, USA, serving Turkish e-commerce sellers
- Clients sell on Amazon, Walmart, Etsy and eBay to US customers
- Services: storage, labeling, packaging, fast US domestic shipping (2-5 days
  versus 2-4 weeks shipping from Turkey)
- Brand logo: orange flame icon + wordmark "PrepLarge"`;

/* ─── Step 1 — plan ───────────────────────────────────────────── */
export function buildConceptPlanPrompt(
  description: string,
  format: string,
  hasReference: boolean,
): string {
  const formatLabel = format === '9:16'
    ? 'Instagram Story, vertical 9:16'
    : 'Instagram Post, vertical 3:4';

  return `You are an award-winning art director who reverse-engineers viral social posts.

${BRAND}

TOPIC:
${description}

FORMAT: ${formatLabel}

${hasReference ? `A REFERENCE IMAGE IS ATTACHED.

FIRST, STRIP ITS PRESENTATION WRAPPER. Designs are almost never shared bare —
they are shared PRESENTED: the artwork shown as a rounded card with a soft drop
shadow floating on a flat coloured background, or on a phone screen, or pinned to
a wall, or angled on a desk. That wrapper belongs to whoever exported the
reference. It is NOT part of the design and it must NEVER be reproduced.

Mentally crop the reference down to the artwork alone and classify only that. A
rounded rectangle with a shadow on a plain backdrop is a WRAPPER — it is not a
nested post and not a device mockup. Everything you describe below is the artwork
with the wrapper removed, filling the whole canvas edge to edge.

THEN CLASSIFY IT HONESTLY. This is the most important thing you do, and the
most common mistake is to assume the reference is a social-media mockup when it
is simply an advertisement. Look at what is actually in the frame.

  surface = "flat-graphic"     a flat brand advertisement: solid or simply
                               patterned background, a headline block, maybe a
                               button and a logo. NO interface panel, NO nested
                               post. THIS IS THE MOST COMMON CASE — choose it
                               unless the reference clearly shows something else.
  surface = "nested-post"      a composited illusion: INSIDE the artwork there is
                               a second, smaller social post panel whose content
                               escapes the frame of that inner panel. Choose this
                               ONLY if, after the presentation wrapper is cropped
                               away, the artwork STILL contains a post panel with
                               its own header or its own visible border. A design
                               that is merely SHOWN as a card is not this.
  surface = "device-mockup"    a phone or laptop is a photographed object INSIDE
                               the artwork — held in a hand, standing on a desk —
                               and its screen shows the key content. Not: the
                               design itself displayed on a phone.
  surface = "photo-composite"  a single edited photograph with graphic
                               typography set over it

If you are torn between "flat-graphic" and any of the other three, choose
"flat-graphic". The other three describe things the artwork CONTAINS; if the
artwork does not contain one of them, it is a flat-graphic.

  chrome  = "none"             no social interface furniture visible at all
  chrome  = "post-header"      an avatar and username row is visible
  chrome  = "post-full"        header PLUS an action row and engagement counts

Set chrome to "none" unless you can actually SEE a profile avatar, a username or
a like count in the reference. Do not add interface furniture the reference does
not have. A brand advertisement has chrome "none".

THEN identify its MECHANIC — the structural trick that makes it work as an
image. For a nested-post that is the frame violation. For a flat ad it is the
compositional idea: what is claimed, what is shown, how the eye is led.

Then perform the PAYLOAD SWAP. The reference works because its payload carries
the point — whatever is pouring, bursting, overflowing or being demonstrated is
the message. Re-aim that same mechanic at OUR topic so the payload becomes the
thing our topic is actually about. A swap that is merely on-brand is a failure;
the swap must make the mechanic MEAN something for PrepLarge.

Reproduce the mechanic and the reference's design language faithfully — and
nothing the reference does not contain.

HARD RULE — ORIGINAL WORDS ONLY. Copy the reference's STRUCTURE, never its
sentences. Do not reuse the reference's wording, its brand names or its logo,
and do not lightly paraphrase its captions either. If a phrase you are about to
write also appears in the reference image, discard it and write a new one that
says the same thing about PrepLarge in different words.
` : `No reference image was supplied. Choose the surface that best serves the
topic and invent a strong visual mechanic for it. Default to
surface "flat-graphic" with chrome "none" — a bold, clean brand advertisement —
unless the topic explicitly calls for a frame-break or a nested post.
`}
${TURKISH_GLYPH_RULE}

COPY — TWO BEATS:
- inner beat: the confident flex, stated plainly as the subject of the image
- outer beat: for a nested-post, the meta-payoff commenting on the frame-break;
  for any other surface, the supporting line or call to action
Both in Turkish, short, punchy. No em dashes.

Return ONLY valid JSON, no markdown fence, no commentary:
{
  "captionText": "Full Instagram caption in Turkish: 2-3 engaging sentences plus 5-8 relevant hashtags, mentioning PrepLarge",
  "conceptSpec": {
    "surface": "flat-graphic | nested-post | device-mockup | photo-composite",
    "chrome": "none | post-header | post-full",
    "mechanic": "one sentence, topic-independent, describing the structural idea",
    "payload": "what the mechanic acts on in the reference",
    "payloadSwap": "the same mechanic re-aimed at our topic",
    "payloadRationale": "one sentence on why this swap is sharp",
    "beats": {
      "inner": "Turkish, the flex, max 8 words",
      "outer": "Turkish, the supporting line or meta-payoff, max 10 words"
    },
    "literalStrings": {
      "headline": "the main Turkish headline as it must appear, or omit if the design has none",
      "subline": "supporting Turkish line, or omit",
      "ctaText": "Turkish button/CTA label, ONLY if the reference has a button",
      "wordmark": "PREPLARGE",
      "username": "ONLY if chrome is post-header or post-full, else OMIT THIS KEY ENTIRELY",
      "handleSub": "ONLY if chrome is post-header or post-full, else OMIT THIS KEY ENTIRELY",
      "metricsPrimary": "ONLY if chrome is post-full, else OMIT THIS KEY ENTIRELY",
      "metricsSecondary": "ONLY if chrome is post-full, else OMIT THIS KEY ENTIRELY"
    },
    "sections": {
      "top": "what occupies the top third, in spatial detail",
      "middle": "what occupies the middle band, in spatial detail",
      "bottom": "what occupies the bottom third, in spatial detail"
    },
    "criticalTrick": "ONLY for surface nested-post: the frame violation phrased as what it DOES to the inner panel - what it covers, overlaps, casts shadows onto. For every other surface return an empty string.",
    "treatment": "lighting, colour grade, contrast, depth of field, camera angle",
    "logoSlot": "where the brand mark sits in the layout, matching the reference: top-left | top-center | top-right | bottom-left | bottom-center | bottom-right"
  }
}`;
}

/* ─── Step 2 — render ─────────────────────────────────────────── */
/*
 * Assembled as an explicit top → middle → bottom walkthrough. Rules earned the
 * hard way while building this:
 *
 *   1. State a frame-break as an ACTION ON THE INTERFACE ("covers the white
 *      strip, casts soft contact shadows onto it"), never as an appearance.
 *      Appearance descriptions get rendered as a flat pasted layer.
 *   2. Pin every string. Any text left unspecified comes back as glyph soup.
 *   3. The attached images do OPPOSITE jobs and the model will confuse them if
 *      left to itself: the reference is copied structurally and never
 *      literally, the logo is copied literally and never structurally. Unsaid,
 *      the model invents its own plausible wordmark — observed twice, a
 *      different invented mark each time.
 *   4. Emit NOTHING about interface furniture unless the spec asked for it.
 *      Mentioning it "for realism" is what produced Instagram app screenshots
 *      from a reference that had no interface in it at all.
 */

/*
 * Every opening now describes a FULL-CANVAS creative. `nested-post` and
 * `device-mockup` used to describe an inset object on a backdrop — which is the
 * bug, written down as a specification. Their distinguishing feature is what the
 * artwork CONTAINS, never how the artwork is presented.
 */
const SURFACE_OPENING: Record<Surface, string> = {
  'flat-graphic':
    `A flat, bold, vertical brand advertisement graphic — the finished creative itself,\n` +
    `filling the whole canvas. Solid or simply patterned background colour running edge\n` +
    `to edge. Crisp vector-quality shapes and typography. No panel, no card, no frame\n` +
    `around the artwork.`,
  'nested-post':
    `A full-bleed vertical creative filling the whole canvas. Its background runs edge to\n` +
    `edge, and set INSIDE that background — as one designed element of the layout, not as\n` +
    `a presentation of it — is a social post panel whose content escapes its own frame.\n` +
    `The panel is a component in the composition. The composition is the entire canvas.`,
  'device-mockup':
    `A full-bleed vertical photographic composition filling the whole canvas, in which a\n` +
    `phone or laptop is a real object within the scene — held, propped or resting on a\n` +
    `surface — and its screen displays the key content. The scene, its lighting and its\n` +
    `background run to all four edges; the device is inside the scene, not on a backdrop.`,
  'photo-composite':
    `A photorealistic vertical advertising composition filling the whole canvas: a single\n` +
    `edited photograph with bold graphic typography set over it. No panel, no card, no\n` +
    `frame around the artwork.`,
};

/*
 * The margin policy is now identical in KIND for all four surfaces — background
 * full bleed, content inside a safe area — because the deliverable is the same
 * file in all four cases. Only what is inset differs: for a nested-post the
 * inner PANEL is inset from a full-bleed background; nothing is ever inset from
 * the canvas.
 *
 * The 12% figure is not taste. gpt-image renders 2:3, the post is 3:4, so
 * `cover` crops ~8.3% off the top and ~8.3% off the bottom. Anything nearer an
 * edge than that is amputated.
 */
const SAFE_AREA =
  `Keep ALL text, the CTA and the brand mark inside a safe area at least 12% in\n` +
  `from every canvas edge — but the BACKGROUND itself must never stop short of an\n` +
  `edge. The render is 2:3 and the published post is 3:4, so roughly 8% is cropped\n` +
  `off the top and off the bottom on the way out.`;

const MARGIN_RULES: Record<Surface, string> = {
  'flat-graphic':
    `CANVAS EDGES:\n` +
    `Full bleed. The background colour and any background pattern run all the way to\n` +
    `all four edges of the image, with no white border, no mat, no frame and no\n` +
    `rounded corners.\n${SAFE_AREA}`,
  'nested-post':
    `CANVAS EDGES — read this before composing anything:\n` +
    `Full bleed. The BACKGROUND runs to all four edges with no mat, no border and no\n` +
    `rounded corners on the canvas.\n` +
    `Break the PANEL, never the CANVAS. The inner post panel is inset from that\n` +
    `full-bleed background and is the thing the payload bursts out of. That panel is\n` +
    `the subject of the design, so it spans roughly 80-90% of the canvas width — it\n` +
    `is never a small object adrift on a large empty backdrop. The escaping payload\n` +
    `crosses the PANEL border and comes to rest inside the canvas.\n${SAFE_AREA}`,
  'device-mockup':
    `CANVAS EDGES:\n` +
    `Full bleed. The photographed scene — its surface, its lighting, its background —\n` +
    `runs to all four edges with no border, no mat and no rounded corners. The device\n` +
    `sits within that scene and may itself be cropped by the canvas edge the way any\n` +
    `photographed object can be.\n${SAFE_AREA}`,
  'photo-composite':
    `CANVAS EDGES:\n` +
    `Full bleed. The photograph runs to all four edges with no border, no mat and no\n` +
    `rounded corners.\n${SAFE_AREA}`,
};

/*
 * How the 2:3 render becomes a 3:4 post.
 *
 * This used to be `pad` for nested-post and device-mockup, because those two
 * surfaces were specified as inset objects whose panel had to survive whole.
 * Now that every surface is full bleed, padding is always wrong: it puts
 * colour-matched bars down two edges of artwork that is supposed to RUN OFF
 * those edges, which reads as the design pasted onto a backdrop — the exact
 * defect this rewrite removes, reintroduced at the last step of the pipeline.
 * Cropping is safe because the safe-area rule keeps text and the logo clear of
 * the ~8% that goes. See lib/fit-format.ts.
 */
export function fitStrategyFor(surface: Surface): FitStrategy {
  // The parameter stays so a future surface that genuinely needs padding can opt
  // in without touching every call site.
  void surface;
  return 'cover';
}

const CHROME_RULES: Record<Chrome, string> = {
  none: '',
  'post-header':
    `INTERFACE FURNITURE — EXACTLY THIS MUCH, NO MORE:\n` +
    `A single social post header row: a circular profile photo, a bold username line\n` +
    `and small grey secondary text beside it. Nothing else. No action row, no heart\n` +
    `or comment icons, no engagement counts, no follow button.`,
  'post-full':
    `INTERFACE FURNITURE:\n` +
    `Believable modern social post furniture: a circular profile photo, a bold username\n` +
    `line, small grey secondary text, and an action row of heart / comment / repost /\n` +
    `share icons with a bookmark icon at the right, plus engagement counts. Clean,\n` +
    `crisp, correctly kerned typography. This is a single post card only.\n` +
    `The card ENDS after the engagement counts. Do not continue downward into a\n` +
    `home / search / plus / notifications / profile navigation row: that row belongs\n` +
    `to the app, not to the post, and drawing it turns the creative back into a\n` +
    `screenshot of a phone. Below the card there is empty backdrop and nothing else.`,
};

const SLOT_LABEL: Record<LogoSlot, string> = {
  'top-left': 'the top-left corner',
  'top-center': 'the top centre',
  'top-right': 'the top-right corner',
  'bottom-left': 'the bottom-left corner',
  'bottom-center': 'the bottom centre',
  'bottom-right': 'the bottom-right corner',
  none: 'nowhere',
};

/**
 * `logoMode`:
 *   'composite' — the real logo FILE is stamped onto the finished render with
 *                 Sharp, exactly as brand mode has always done. The model is
 *                 told to draw no mark at all and to keep the slot calm.
 *   'generate'  — the old behaviour: the logo is attached and the model is asked
 *                 to reproduce it. Kept only as an escape hatch; an image model
 *                 re-synthesises a logo, it never pastes one, so the letterforms
 *                 and the icon geometry always drift.
 */
export function buildConceptRenderPrompt(
  spec: ConceptSpec,
  opts: {
    hasReference?: boolean;
    hasLogo?: boolean;
    logoMode?: 'composite' | 'generate';
  } = {},
): string {
  const logoMode = opts.logoMode ?? 'composite';
  const stamping = !!opts.hasLogo && logoMode === 'composite' && spec.logoSlot !== 'none';
  const attachingLogo = !!opts.hasLogo && logoMode === 'generate';

  const s = { ...(spec.literalStrings || {}) };
  // A stamped logo file already carries the wordmark. Leaving "PREPLARGE" pinned
  // as required text makes the model letter it a second time, next to the mark
  // it was told not to draw.
  if (stamping) delete s.wordmark;
  const pinned = Object.entries(s)
    .filter(([, v]) => typeof v === 'string' && v.trim())
    .map(([k, v]) => `- ${k}: "${v}"`)
    .join('\n');

  const roles: string[] = [];
  if (opts.hasReference) {
    roles.push(`- The ${attachingLogo ? 'FIRST' : 'attached'} image is a STRUCTURAL REFERENCE. Copy its
  design language: its layout, its proportions, its compositional idea and the
  kind of surface it is. Do NOT copy its text, its brand, its logo, its colours
  or its subject matter. Do NOT add any element it does not itself contain.
  Above all, do NOT copy how the reference is PRESENTED. If the reference is
  shown as a card with rounded corners and a shadow floating on a coloured
  background, or on a phone, that is a presentation wrapper belonging to whoever
  exported it — reproduce the artwork INSIDE it, full bleed across your whole
  canvas, and discard the wrapper entirely.`);
  }
  if (attachingLogo) {
    roles.push(`- The ${opts.hasReference ? 'SECOND' : 'attached'} image is THE BRAND'S OWN LOGO.
  Reproduce it EXACTLY as supplied: same shapes, same lettering, same
  proportions, same colours. Do not redraw it, restyle it, re-letter it, wrap it
  in a badge or ring, or invent a different mark. Place it where the layout calls
  for the brand mark${spec.chrome === 'none' ? '' : ', and use it as the profile avatar'}.
  If it cannot be placed faithfully at a given size, place it smaller rather than
  approximating it.`);
  }
  const inputBlock = roles.length
    ? `ATTACHED INPUT IMAGES — these have DIFFERENT roles, do not mix them up:\n${roles.join('\n')}\n\n`
    : '';

  /*
   * Reserved space instead of a generated mark. An image model cannot paste a
   * file — it re-synthesises whatever it is shown, so the flame icon and the
   * wordmark come back subtly redrawn every single time, at a different weight
   * and often in a different colour. The only way to get the actual asset is to
   * composite the actual asset, which means the render must leave room for it
   * and must not draw a competing mark of its own.
   */
  const logoBlock = stamping
    ? `\nBRAND MARK — RESERVED SPACE, DRAW NOTHING THERE:
Do NOT draw a logo, an icon, a monogram, a badge, a flame, a box symbol or the
word "PREPLARGE" ANYWHERE in this image. Not in a corner, not as a watermark,
and not on any surface WITHIN the artwork either — no mark on a screen, a post
panel, a box, a carton, a label, a sign, a shirt or a package. The brand's real
logo file is stamped onto the finished render afterwards, at ${SLOT_LABEL[spec.logoSlot]}.
Leave that area clear: no text, no busy detail, no subject overlapping it, just a
calm area of background with enough contrast for a logo to sit on. Reserve a
landscape area roughly 26% of the canvas width and 12% of the canvas height
there, inset about 7% from the canvas edges.
Any mark you draw yourself will collide with the real one. If a section below
mentions a logo or a wordmark, read that as WHERE THE RESERVED SPACE GOES, never
as permission to draw one.\n`
    : '';

  /* Only a nested-post has a frame to violate. Emitting this block for a flat
   * ad is precisely what turned a Navlungo-style reference into a mockup. */
  const trickBlock = spec.surface === 'nested-post' && spec.criticalTrick.trim()
    ? `\nCRITICAL VISUAL TRICK — this is the entire point of the image:
${spec.criticalTrick}
The payload must NOT stop at the edge of its panel. It continues in full colour
and three dimensions THROUGH and OVER the interface strip below it, physically
covering parts of that interface and casting soft contact shadows onto it, as
though the content escaped its own frame. If the payload stops cleanly at the
panel border, the image has failed.
`
    : '';

  const chromeBlock = CHROME_RULES[spec.chrome]
    ? `\n${CHROME_RULES[spec.chrome]}\n`
    : '';

  /* Only these three put an interface inside the artwork. A flat graphic with no
   * chrome has no fields to garble, and the block would just be noise. */
  const interfaceTextBlock =
    spec.surface === 'device-mockup' || spec.surface === 'nested-post' || spec.chrome !== 'none'
      ? `${NO_INTERFACE_TEXT}\n`
      : '';

  return `${SURFACE_OPENING[spec.surface]}

${FULL_BLEED_LAW}

${inputBlock}${MARGIN_RULES[spec.surface]}

${NO_APP_SHELL[spec.surface]}
${interfaceTextBlock}${logoBlock}
MECHANIC: ${spec.mechanic}
SUBJECT: ${spec.payloadSwap}

TOP SECTION:
${spec.sections.top}

MIDDLE SECTION:
${spec.sections.middle}
${trickBlock}
BOTTOM SECTION:
${spec.sections.bottom}

EXACT TEXT — reproduce these strings verbatim, spelled correctly, nothing else invented:
${pinned || '- (no text beyond what the sections describe)'}

${TURKISH_GLYPH_RULE}

TREATMENT:
${spec.treatment}
${chromeBlock}
High detail, sharp focus, 4K, professionally art-directed.`;
}

/* ─── Step 3 — verify ─────────────────────────────────────────── */
/*
 * A single-shot render has two failure modes that are both invisible to any
 * non-vision check and both produce an image that is confidently wrong rather
 * than obviously broken: the mechanic not landing, and garbled Turkish glyphs.
 *
 * The check must follow the mechanic THE PLANNER RECORDED. The first version
 * hardcoded "did the payload cross a panel edge?" — so a correct flat ad was
 * marked failed and the corrective retry pushed it back into being a mockup.
 * The verifier was manufacturing the bug it was supposed to catch.
 */
export function buildVerifyPrompt(
  spec: ConceptSpec,
  opts: { logoStamped?: boolean } = {},
): string {
  const strings = { ...(spec.literalStrings || {}) };
  // The wordmark arrives from the stamp, not the render, so demanding it here
  // would fail every correct image and the retry would then draw a fake one.
  if (opts.logoStamped) delete strings.wordmark;
  const expected = Object.values(strings)
    .filter(v => typeof v === 'string' && v.trim())
    .map(v => `"${v}"`)
    .join(', ');

  const mechanicCheck = spec.surface === 'nested-post' && spec.criticalTrick.trim()
    ? `does the payload visibly continue past its panel edge and overlap the
   interface below it? If it stops cleanly at the border, fail.`
    : `is the composition the one described above — the right kind of surface,
   the right structural idea? A "${spec.surface}" must NOT be rendered as a
   social media post mockup or a screenshot.`;

  /* Mirrors NO_APP_SHELL. A device-mockup is SUPPOSED to contain a device, so
   * failing it for having a bezel made that surface impossible to pass and burnt
   * both render attempts every time the planner chose it. */
  const appShellCheck = spec.surface === 'device-mockup'
    ? `the phone or laptop in the scene is expected and is NOT a failure. Fail
   only if the artwork is framed AS a screenshot: an operating-system status bar,
   an app navigation bar, a browser window or an address bar on the screen, or a
   device bezel / browser window enclosing the WHOLE canvas.`
    : `is there a phone status bar, a bottom navigation bar, a browser window, an
   address bar, a device bezel, a laptop or a keyboard? Any of these is a
   failure.`;

  const chromeCheck = spec.chrome === 'none'
    ? `5. NO INVENTED INTERFACE — the design must contain NO profile avatar row,
   NO username, NO follow button, NO like/comment icons and NO engagement
   counts. Any of these appearing is a failure.`
    : `5. INTERFACE SCOPE — the post furniture must be limited to a single post
   card ending at the engagement counts. A row of home / search / plus /
   notifications / profile icons anywhere below that card is an app navigation
   bar, not post furniture, and is a failure. So is any second post card.`;

  /*
   * The check that was missing entirely, and the reason the defect could ship
   * twice in a row: nothing in the inspector ever looked at whether the design
   * used the canvas. A card floating on a backdrop passed every other check —
   * correct spelling, correct glyphs, no app shell, no invented interface — so
   * `pass` came back true and the render was published.
   */
  const fullBleedCheck = spec.surface === 'nested-post'
    ? `the artwork's own background must reach all four edges of the image. An
   inner post panel is expected and correct, but it must sit INSIDE a full-bleed
   background, not on a plain mat. If the ENTIRE design is one rounded card
   floating on a backdrop with empty colour visible around all four sides, that
   is a failure.`
    : `is the whole design enclosed inside an inner card, rounded rectangle,
   frame, phone screen, poster or sheet, with a different-coloured background
   visible around it? Are the corners of the artwork rounded? Is there a drop
   shadow under the design, or an empty border on any side? Any of these is a
   failure. The artwork must reach all four edges of the image.`;

  return `You are a strict quality inspector for a generated social media image.
Judge only what is actually visible. Do not be generous.

EXPECTED SURFACE: ${spec.surface}
EXPECTED INTERFACE LEVEL: ${spec.chrome}
EXPECTED MECHANIC: ${spec.mechanic}
EXPECTED VISIBLE STRINGS: ${expected || '(none pinned)'}

Check, in order:
0. FULL BLEED — ${fullBleedCheck}
1. MECHANIC — ${mechanicCheck}
2. SPELLING — is every expected string present and correctly spelled?
3. TURKISH GLYPHS — are ı, İ, ş, ğ, ç, ö, ü rendered as real Turkish characters
   rather than ASCII substitutes or malformed shapes? Any word containing a
   broken or substituted Turkish character is a failure.
4. GIBBERISH — is there any invented, garbled or nonsense text anywhere?
${chromeCheck}
6. NO APP SHELL — ${appShellCheck}
${opts.logoStamped
  ? `7. NO DRAWN LOGO — the real brand logo has ALREADY been composited onto this
   image at ${SLOT_LABEL[spec.logoSlot]}. That one mark is correct: it is the
   supplied asset, it is not part of the generated artwork, and it must be
   IGNORED completely — it is never a failure, however prominent it looks.
   Judge only the rest of the image: a SECOND brand mark, or any icon, badge,
   flame, box symbol or "PREPLARGE" lettering drawn elsewhere — including on a
   screen, package, carton, label or sign inside the artwork — is a failure.
   If the only mark you can see is the one at ${SLOT_LABEL[spec.logoSlot]},
   this check PASSES.`
  : `7. LOGO FIDELITY — if a brand logo appears, is it identical to the supplied
   asset in shape, lettering, proportion and colour? A redrawn, restyled,
   re-lettered, recoloured or invented mark is a failure.`}

Return ONLY valid JSON:
{
  "fullBleed": boolean,
  "mechanicOk": boolean,
  "spellingOk": boolean,
  "turkishGlyphsOk": boolean,
  "noGibberish": boolean,
  "chromeOk": boolean,
  "noAppShell": boolean,
  "logoOk": boolean,
  "pass": boolean,
  "problems": ["short specific description of each failure"],
  "correction": "one paragraph of additional instruction that would fix these problems on a re-render, or empty string if it passed"
}`;
}

export interface VerifyResult {
  fullBleed: boolean;
  logoOk: boolean;
  mechanicOk: boolean;
  spellingOk: boolean;
  turkishGlyphsOk: boolean;
  noGibberish: boolean;
  chromeOk: boolean;
  noAppShell: boolean;
  pass: boolean;
  problems: string[];
  correction: string;
}

/* Fills in missing fields so a partial model response can never crash the
 * render route. */
export function normalizeConceptSpec(raw: unknown): ConceptSpec {
  const r = (raw ?? {}) as Record<string, unknown>;
  const str = (v: unknown, fallback: string): string =>
    typeof v === 'string' && v.trim() ? v.trim() : fallback;
  const sections = (r.sections ?? {}) as Record<string, unknown>;
  const beats = (r.beats ?? {}) as Record<string, unknown>;

  const surfaces: Surface[] = ['flat-graphic', 'nested-post', 'device-mockup', 'photo-composite'];
  const chromes: Chrome[] = ['none', 'post-header', 'post-full'];
  // The default is deliberately the PLAIN one. When the planner says nothing,
  // the safe failure is an ordinary brand ad, never an Instagram mockup.
  const rawSurface = surfaces.includes(r.surface as Surface) ? r.surface as Surface : 'flat-graphic';
  const chrome = chromes.includes(r.chrome as Chrome) ? r.chrome as Chrome : 'none';
  const rawTrick = typeof r.criticalTrick === 'string' ? r.criticalTrick.trim() : '';

  /*
   * The fields were validated independently, so an impossible COMBINATION was
   * legal — and one particular impossible combination is the whole bug:
   *
   *   surface "nested-post" + chrome "none" + no criticalTrick
   *
   * A nested post with no interface furniture and no frame violation is not a
   * nested post. It is a rectangle on a background. That is what the planner
   * returns whenever the reference was merely PRESENTED as a card, and the
   * renderer then dutifully built the card. Downgrade it to what it actually
   * describes: a flat brand graphic.
   */
  const surface: Surface =
    rawSurface === 'nested-post' && chrome === 'none' && !rawTrick
      ? 'flat-graphic'
      : rawSurface;

  const slots: LogoSlot[] = [
    'top-left', 'top-center', 'top-right',
    'bottom-left', 'bottom-center', 'bottom-right', 'none',
  ];
  const logoSlot = slots.includes(r.logoSlot as LogoSlot) ? r.logoSlot as LogoSlot : 'top-left';

  const literalStrings: Record<string, string> = {};
  const rawStrings = (r.literalStrings ?? {}) as Record<string, unknown>;
  for (const [k, v] of Object.entries(rawStrings)) {
    if (typeof v === 'string' && v.trim()) literalStrings[k] = v.trim();
  }
  // Chrome strings are meaningless without chrome to put them in, and a model
  // that emits them anyway used to get them rendered — that is where the
  // permanent "674 / 1,5 B" came from.
  if (chrome === 'none') {
    for (const k of ['username', 'handleSub', 'metricsPrimary', 'metricsSecondary']) {
      delete literalStrings[k];
    }
  } else if (chrome === 'post-header') {
    delete literalStrings.metricsPrimary;
    delete literalStrings.metricsSecondary;
    if (!literalStrings.username) literalStrings.username = 'preplarge';
  } else if (!literalStrings.username) {
    literalStrings.username = 'preplarge';
  }
  if (!literalStrings.wordmark) literalStrings.wordmark = 'PREPLARGE';

  return {
    surface,
    chrome,
    mechanic: str(r.mechanic, 'a bold claim set beside a single clear subject'),
    payload: str(r.payload, ''),
    payloadSwap: str(r.payloadSwap, 'PrepLarge shipping products other warehouses refuse'),
    payloadRationale: str(r.payloadRationale, ''),
    beats: {
      inner: str(beats.inner, ''),
      outer: str(beats.outer, ''),
    },
    literalStrings,
    sections: {
      top: str(sections.top, 'the headline block'),
      middle: str(sections.middle, 'the main subject imagery'),
      bottom: str(sections.bottom, 'the supporting line and the brand mark'),
    },
    /*
     * Never auto-filled any more. It used to default to a generic frame-break
     * sentence for every nested-post, which manufactured a demand the concept
     * never made: the render prompt then insisted on a frame violation, the
     * verifier failed the image for not having one, and the corrective retry
     * pushed the design further into mockup territory. If the planner did not
     * record a violation, there is no violation.
     */
    criticalTrick: surface === 'nested-post' ? rawTrick : '',
    treatment: str(r.treatment, 'clean, high contrast, professional colour grade'),
    logoSlot,
  };
}
