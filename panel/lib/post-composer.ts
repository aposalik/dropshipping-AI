import fs from 'fs';
import path from 'path';
import sharp from 'sharp';
import { createCanvas, loadImage, GlobalFonts, type SKRSContext2D } from '@napi-rs/canvas';

/* ═══════════════════════════════════════════════════════════════
   Layout spec — the contract between reference analysis and render.
   Every field here is OBEYED by the compositor. Nothing is hardcoded.
   ═══════════════════════════════════════════════════════════════ */

export type Archetype =
  | 'photo-hero-minimal'    // full-bleed photo, wordmark only (Koluman style)
  | 'text-over-photo'       // photo + text overlaid on a scrim
  | 'split-text-photo'      // text left, photo right
  | 'stacked-text-top'      // text top, photo bottom
  | 'stacked-text-bottom';  // photo top, text bottom

export type LogoPosition =
  | 'top-left' | 'top-center' | 'top-right'
  | 'bottom-left' | 'bottom-center' | 'bottom-right'
  | 'none';

/*
 * How the plate behind the copy is built. Until this existed every reference
 * was forced through "photorealistic photograph + gradient scrim", so a flat
 * brand ad — solid background, decorative shapes, a cut-out subject — was
 * literally unrepresentable and came back as a stock photo with a scrim.
 */
export type BackgroundStyle =
  | 'photo'          // full-bleed photograph, cover-cropped (the original path)
  | 'flat-colour'    // solid background + optional decor, no photo at all
  | 'photo-on-flat'; // solid background + decor + a cut-out subject placed on it

export type DecorStyle =
  | 'none'
  | 'concentric-circles'  // rings radiating from one corner
  | 'corner-blob'         // one large soft circle bleeding off a corner
  | 'diagonal-band';      // a wide angled stripe across the plate

export type SubjectPlacement =
  | 'full-bleed' | 'right-half' | 'left-half' | 'bottom-right' | 'bottom-center';

export interface LayoutSpec {
  archetype: Archetype;
  hasHeadline: boolean;
  hasSubtext: boolean;
  hasCtaButton: boolean;
  hasAccentLine: boolean;
  logoPosition: LogoPosition;
  logoWidthRatio: number;      // fraction of canvas width
  textAlign: 'left' | 'center';
  textBlockAnchor: 'top' | 'center' | 'bottom';
  headlineSizeRatio: number;   // fraction of canvas width
  subtextSizeRatio: number;
  overlayStyle: 'none' | 'bottom-gradient' | 'top-gradient' | 'left-gradient' | 'full-scrim';
  overlayStrength: number;     // 0..1
  isLightBackground: boolean;
  headlineColor: string;
  subtextColor: string;
  accentColor: string;
  ctaBgColor: string;
  ctaTextColor: string;
  heroTreatment: string;       // free text, feeds the image prompt only
  detailedDescription: string;

  backgroundStyle: BackgroundStyle;
  backgroundColor: string;     // used by flat-colour / photo-on-flat
  decorStyle: DecorStyle;
  decorColor: string;
  subjectPlacement: SubjectPlacement;
  subjectScale: number;        // fraction of canvas width the subject occupies
}

/** PrepLarge house style — used only when the user gives no reference. */
export const HOUSE_SPEC: LayoutSpec = {
  archetype: 'text-over-photo',
  hasHeadline: true,
  hasSubtext: true,
  hasCtaButton: true,
  hasAccentLine: true,
  logoPosition: 'top-left',
  logoWidthRatio: 0.22,
  textAlign: 'left',
  textBlockAnchor: 'center',
  headlineSizeRatio: 0.095,
  subtextSizeRatio: 0.028,
  overlayStyle: 'left-gradient',
  overlayStrength: 0.72,
  isLightBackground: false,
  headlineColor: '#FFFFFF',
  subtextColor: '#D7DCE5',
  accentColor: '#F97316',
  ctaBgColor: '#F97316',
  ctaTextColor: '#FFFFFF',
  heroTreatment: 'cinematic photorealistic logistics scene, deep contrast, professional lighting',
  detailedDescription: '',
  backgroundStyle: 'photo',
  backgroundColor: '#0B1220',
  decorStyle: 'none',
  decorColor: '#F97316',
  subjectPlacement: 'full-bleed',
  subjectScale: 0.62,
};

const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));
const isHex = (s: unknown): s is string => typeof s === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(s.trim());

/** Coerce whatever the vision model returned into a complete, safe spec. */
export function normalizeSpec(raw: unknown): LayoutSpec {
  const r = (raw ?? {}) as Record<string, unknown>;
  const pick = <T extends string>(v: unknown, allowed: readonly T[], fb: T): T =>
    (typeof v === 'string' && (allowed as readonly string[]).includes(v)) ? v as T : fb;
  const bool = (v: unknown, fb: boolean) => typeof v === 'boolean' ? v : fb;
  const num = (v: unknown, lo: number, hi: number, fb: number) =>
    typeof v === 'number' && Number.isFinite(v) ? clamp(v, lo, hi) : fb;
  const col = (v: unknown, fb: string) => isHex(v) ? v.trim() : fb;

  const archetype = pick(r.archetype, [
    'photo-hero-minimal', 'text-over-photo', 'split-text-photo',
    'stacked-text-top', 'stacked-text-bottom',
  ] as const, 'text-over-photo');

  const bg = pick(r.backgroundStyle, [
    'photo', 'flat-colour', 'photo-on-flat',
  ] as const, 'photo');

  /*
   * On a flat plate the background colour is KNOWN, so guessing at brightness
   * is pointless — measure it. Getting this wrong on a photo merely dulls the
   * scrim; getting it wrong on a flat plate paints white text onto white.
   */
  const bgCol = col(r.backgroundColor, bg === 'photo' ? '#0B1220' : '#0E4C92');
  const measuredLight = bg === 'photo' ? false : luma(...hexToRgb(bgCol)) > 150;
  const light = bool(r.isLightBackground, measuredLight);

  return {
    archetype,
    // A minimal photo poster has no copy blocks — this is what stops the
    // generator forcing a headline/CTA onto a reference that has neither.
    hasHeadline:   bool(r.hasHeadline,   archetype !== 'photo-hero-minimal'),
    hasSubtext:    bool(r.hasSubtext,    archetype !== 'photo-hero-minimal'),
    hasCtaButton:  bool(r.hasCtaButton,  false),
    hasAccentLine: bool(r.hasAccentLine, false),
    logoPosition: pick(r.logoPosition, [
      'top-left', 'top-center', 'top-right',
      'bottom-left', 'bottom-center', 'bottom-right', 'none',
    ] as const, 'top-left'),
    logoWidthRatio: num(r.logoWidthRatio, 0.08, 0.40, 0.22),
    textAlign: pick(r.textAlign, ['left', 'center'] as const, 'left'),
    textBlockAnchor: pick(r.textBlockAnchor, ['top', 'center', 'bottom'] as const, 'center'),
    headlineSizeRatio: num(r.headlineSizeRatio, 0.04, 0.14, 0.095),
    subtextSizeRatio: num(r.subtextSizeRatio, 0.018, 0.045, 0.028),
    overlayStyle: pick(r.overlayStyle, [
      'none', 'bottom-gradient', 'top-gradient', 'left-gradient', 'full-scrim',
    ] as const, 'left-gradient'),
    overlayStrength: num(r.overlayStrength, 0, 1, 0.7),
    isLightBackground: light,
    headlineColor: col(r.headlineColor, light ? '#101828' : '#FFFFFF'),
    subtextColor:  col(r.subtextColor,  light ? '#475467' : '#D7DCE5'),
    accentColor:   col(r.accentColor,   '#F97316'),
    ctaBgColor:    col(r.ctaBgColor,    '#F97316'),
    ctaTextColor:  col(r.ctaTextColor,  '#FFFFFF'),
    heroTreatment: typeof r.heroTreatment === 'string' ? r.heroTreatment : HOUSE_SPEC.heroTreatment,
    detailedDescription: typeof r.detailedDescription === 'string' ? r.detailedDescription : '',

    backgroundStyle: bg,
    backgroundColor: bgCol,
    decorStyle: pick(r.decorStyle, [
      'none', 'concentric-circles', 'corner-blob', 'diagonal-band',
    ] as const, 'none'),
    decorColor: col(r.decorColor, '#FFFFFF'),
    subjectPlacement: pick(r.subjectPlacement, [
      'full-bleed', 'right-half', 'left-half', 'bottom-right', 'bottom-center',
    ] as const, bg === 'photo' ? 'full-bleed' : 'right-half'),
    subjectScale: num(r.subjectScale, 0.25, 1.0, 0.62),
  };
}

/* ═══ Fonts ═══════════════════════════════════════════════════ */

const FONTS = {
  headline: 'PLG-Montserrat-900',
  headlineAlt: 'PLG-Montserrat-700',
  body: 'PLG-Inter-400',
  bodyBold: 'PLG-Inter-600',
} as const;

let fontsReady = false;
export function ensureFonts(): boolean {
  if (fontsReady) return true;
  const dir = path.join(process.cwd(), 'public', 'fonts');
  const files: [string, string][] = [
    [FONTS.headline, 'Montserrat-900.ttf'],
    [FONTS.headlineAlt, 'Montserrat-700.ttf'],
    [FONTS.body, 'Inter-400.ttf'],
    [FONTS.bodyBold, 'Inter-600.ttf'],
  ];
  let ok = true;
  for (const [alias, file] of files) {
    const p = path.join(dir, file);
    if (fs.existsSync(p)) GlobalFonts.registerFromPath(p, alias);
    else ok = false;
  }
  fontsReady = true;
  return ok;
}

/* ═══ Text fitting — no truncation mid-sentence, ever ═════════ */

function wrapLines(ctx: SKRSContext2D, text: string, maxWidth: number): string[] {
  const words = text.split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const w of words) {
    const candidate = cur ? `${cur} ${w}` : w;
    if (!cur || ctx.measureText(candidate).width <= maxWidth) cur = candidate;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

/**
 * Shrink-to-fit: try progressively smaller sizes until the text fits
 * `maxLines`. Only if even the minimum size overflows do we ellipsize —
 * and then on a word boundary, never mid-word like the old pipeline did.
 */
function fitText(
  ctx: SKRSContext2D, text: string, family: string,
  maxWidth: number, maxLines: number, maxSize: number, minSize: number,
): { size: number; lines: string[] } {
  for (let size = Math.round(maxSize); size >= minSize; size -= 2) {
    ctx.font = `${size}px "${family}"`;
    const lines = wrapLines(ctx, text, maxWidth);
    if (lines.length <= maxLines) return { size, lines };
  }
  const size = Math.round(minSize);
  ctx.font = `${size}px "${family}"`;
  let lines = wrapLines(ctx, text, maxWidth);
  if (lines.length > maxLines) {
    lines = lines.slice(0, maxLines);
    let last = lines[maxLines - 1];
    while (last.length > 1 && ctx.measureText(`${last}…`).width > maxWidth) {
      last = last.replace(/\s*\S+$/, '');
      if (!last) break;
    }
    lines[maxLines - 1] = `${last.trimEnd()}…`;
  }
  return { size, lines };
}

/* ═══ Logo preparation ═══════════════════════════════════════ */

const luma = (r: number, g: number, b: number) => 0.299 * r + 0.587 * g + 0.114 * b;

/**
 * Knock out a uniform flat background (typical of white-canvas logo PNGs)
 * so the mark sits cleanly on a photo instead of inside a white box.
 *
 * `bgLuma` is the measured brightness of the plate behind the logo. When
 * supplied, near-neutral ink that would vanish into that plate is flipped
 * (dark navy → white on a dark photo, and the reverse on a light one) while
 * chromatic brand colour — the orange flame — is left untouched.
 */
export async function prepareLogo(
  input: Buffer, targetWidth: number, bgLuma: number | null = null,
): Promise<Buffer> {
  const { data, info } = await sharp(input).ensureAlpha().raw().toBuffer({ resolveWithObject: true });
  const { width: w, height: h, channels } = info;
  const px = (x: number, y: number) => {
    const i = (y * w + x) * channels;
    return [data[i], data[i + 1], data[i + 2], data[i + 3]] as const;
  };
  const corners = [px(0, 0), px(w - 1, 0), px(0, h - 1), px(w - 1, h - 1)];
  const opaque = corners.every(c => c[3] > 250);
  const dist = (a: readonly number[], b: readonly number[]) =>
    Math.abs(a[0] - b[0]) + Math.abs(a[1] - b[1]) + Math.abs(a[2] - b[2]);
  const uniform = corners.every(c => dist(c, corners[0]) < 24);

  let touched = false;

  if (opaque && uniform) {
    const bg = corners[0];
    const SOFT = 40, HARD = 14;   // soft band avoids jagged edges
    for (let i = 0; i < data.length; i += channels) {
      const d = Math.abs(data[i] - bg[0]) + Math.abs(data[i + 1] - bg[1]) + Math.abs(data[i + 2] - bg[2]);
      if (d <= HARD) data[i + 3] = 0;
      else if (d < SOFT) data[i + 3] = Math.round(data[i + 3] * ((d - HARD) / (SOFT - HARD)));
    }
    touched = true;
  }

  if (bgLuma !== null) {
    const onDark = bgLuma < 115;
    const onLight = bgLuma > 170;
    if (onDark || onLight) {
      for (let i = 0; i < data.length; i += channels) {
        if (data[i + 3] < 8) continue;
        const l = luma(data[i], data[i + 1], data[i + 2]);
        const chroma = Math.max(data[i], data[i + 1], data[i + 2]) - Math.min(data[i], data[i + 1], data[i + 2]);
        if (chroma > 55) continue;                 // keep saturated brand colour as-is
        if (onDark && l < 95)  { data[i] = 255; data[i + 1] = 255; data[i + 2] = 255; touched = true; }
        if (onLight && l > 185) { data[i] = 16; data[i + 1] = 24; data[i + 2] = 40; touched = true; }
      }
    }
  }

  const src = touched
    ? sharp(data, { raw: { width: w, height: h, channels: 4 } }).png().trim({ threshold: 1 })
    : sharp(input).ensureAlpha();

  return src
    .resize({ width: Math.round(targetWidth), withoutEnlargement: false })
    .png().toBuffer();
}

/* ═══ Drawing helpers ════════════════════════════════════════ */

function hexToRgb(hex: string): [number, number, number] {
  let h = hex.replace('#', '');
  if (h.length === 3) h = h.split('').map(c => c + c).join('');
  return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
}

function drawOverlay(ctx: SKRSContext2D, spec: LayoutSpec, w: number, h: number) {
  if (spec.overlayStyle === 'none' || spec.overlayStrength <= 0) return;
  const [r, g, b] = spec.isLightBackground ? [255, 255, 255] : [8, 12, 24];
  const s = spec.overlayStrength;
  const rgba = (a: number) => `rgba(${r},${g},${b},${a})`;
  let grad;

  switch (spec.overlayStyle) {
    case 'full-scrim':
      ctx.fillStyle = rgba(s * 0.62); ctx.fillRect(0, 0, w, h); return;
    case 'left-gradient':
      grad = ctx.createLinearGradient(0, 0, w * 0.92, 0);
      grad.addColorStop(0, rgba(s)); grad.addColorStop(0.45, rgba(s * 0.75));
      grad.addColorStop(0.8, rgba(s * 0.12)); grad.addColorStop(1, rgba(0));
      break;
    case 'top-gradient':
      grad = ctx.createLinearGradient(0, 0, 0, h * 0.75);
      grad.addColorStop(0, rgba(s)); grad.addColorStop(0.5, rgba(s * 0.5)); grad.addColorStop(1, rgba(0));
      break;
    default: // bottom-gradient
      grad = ctx.createLinearGradient(0, h, 0, h * 0.25);
      grad.addColorStop(0, rgba(s)); grad.addColorStop(0.5, rgba(s * 0.5)); grad.addColorStop(1, rgba(0));
  }
  ctx.fillStyle = grad; ctx.fillRect(0, 0, w, h);
}

/*
 * Background decoration for flat plates. Deliberately three simple, generic
 * families rather than an attempt to reproduce any particular brand's system:
 * the point is that a flat ad reads as *designed* rather than as a bare colour
 * field, and a wrong-but-tasteful shape costs far less than a photo-with-scrim
 * where the reference had no photo at all.
 */
function drawDecor(ctx: SKRSContext2D, spec: LayoutSpec, w: number, h: number) {
  if (spec.decorStyle === 'none') return;
  const [r, g, b] = hexToRgb(spec.decorColor);
  ctx.save();

  switch (spec.decorStyle) {
    case 'concentric-circles': {
      // Anchored off-canvas so the rings read as an infinite field rather than
      // as a bullseye someone centred badly.
      const cx = w * 1.02, cy = h * 0.16;
      ctx.lineWidth = Math.max(2, w * 0.004);
      for (let i = 1; i <= 7; i++) {
        ctx.strokeStyle = `rgba(${r},${g},${b},${0.20 - i * 0.02})`;
        ctx.beginPath();
        ctx.arc(cx, cy, w * 0.16 * i, 0, Math.PI * 2);
        ctx.stroke();
      }
      break;
    }
    case 'corner-blob':
      ctx.fillStyle = `rgba(${r},${g},${b},0.14)`;
      ctx.beginPath();
      ctx.arc(w * -0.05, h * 1.02, w * 0.62, 0, Math.PI * 2);
      ctx.fill();
      break;
    case 'diagonal-band':
      ctx.fillStyle = `rgba(${r},${g},${b},0.12)`;
      ctx.translate(w * 0.5, h * 0.5);
      ctx.rotate(-Math.PI / 9);
      ctx.fillRect(-w, -h * 0.10, w * 2, h * 0.20);
      break;
  }
  ctx.restore();
}

/*
 * Knock the subject out of its plate so it can sit on the flat background.
 *
 * The hero prompt asks for the subject on a saturated magenta seamless, which
 * makes this a chroma key rather than a guess: no logistics subject — person,
 * carton, pallet, van — contains that colour, whereas white and grey studio
 * backdrops collide with white packaging constantly. The despill step matters
 * as much as the key: without it every edge pixel keeps a magenta rim that is
 * glaring once the subject lands on a blue plate.
 */
const KEY: [number, number, number] = [255, 0, 255];

export async function cutoutSubject(input: Buffer, targetWidth: number): Promise<Buffer> {
  const { data, info } = await sharp(input).ensureAlpha().raw()
    .toBuffer({ resolveWithObject: true });
  const { width: w, height: h, channels } = info;

  const HARD = 150, SOFT = 260;   // Manhattan distance to the key colour
  for (let i = 0; i < data.length; i += channels) {
    const d = Math.abs(data[i] - KEY[0]) + Math.abs(data[i + 1] - KEY[1]) + Math.abs(data[i + 2] - KEY[2]);
    if (d <= HARD) { data[i + 3] = 0; continue; }
    if (d < SOFT) data[i + 3] = Math.round(data[i + 3] * ((d - HARD) / (SOFT - HARD)));
    // Despill: magenta is R and B high with G low, so clamping R and B toward
    // green removes the fringe without touching legitimate warm or cool colour.
    const [R, G, B] = [data[i], data[i + 1], data[i + 2]];
    if (R > G && B > G) {
      const cap = G + (Math.max(R, B) - G) * 0.5;
      data[i] = Math.min(R, cap);
      data[i + 2] = Math.min(B, cap);
    }
  }

  return sharp(data, { raw: { width: w, height: h, channels: 4 } })
    .png()
    .trim({ threshold: 1 })   // drop the empty margin the key leaves behind
    .resize({ width: Math.round(targetWidth), withoutEnlargement: false })
    .png().toBuffer();
}

function roundRect(ctx: SKRSContext2D, x: number, y: number, w: number, h: number, r: number) {
  const rr = Math.min(r, h / 2, w / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/** Text region for each archetype, as a fraction of the canvas. */
function textRegion(spec: LayoutSpec, w: number, h: number) {
  const m = w * 0.075;

  /*
   * On a flat plate the copy has to dodge the cut-out subject, and the subject
   * position is known exactly — so derive the region from it rather than from
   * the archetype, which only describes how a PHOTO is laid out.
   */
  if (spec.backgroundStyle !== 'photo') {
    switch (spec.subjectPlacement) {
      case 'right-half':    return { x: m, y: m, w: w * 0.54 - m, h: h - m * 2 };
      case 'left-half':     return { x: w * 0.46, y: m, w: w * 0.54 - m, h: h - m * 2 };
      case 'bottom-right':
      case 'bottom-center': return { x: m, y: m, w: w - m * 2, h: h * 0.52 - m };
      default:              return { x: m, y: m * 1.6, w: w - m * 2, h: h - m * 3.2 };
    }
  }

  switch (spec.archetype) {
    case 'split-text-photo':   return { x: m, y: m, w: w * 0.50 - m, h: h - m * 2 };
    case 'stacked-text-top':   return { x: m, y: m, w: w - m * 2, h: h * 0.40 - m };
    case 'stacked-text-bottom':return { x: m, y: h * 0.56, w: w - m * 2, h: h * 0.44 - m };
    default:                   return { x: m, y: m * 1.6, w: w - m * 2, h: h - m * 3.2 };
  }
}

/* ═══ Main compositor ════════════════════════════════════════ */

export interface ComposeInput {
  heroBuffer: Buffer;
  spec: LayoutSpec;
  headline?: string;
  subtext?: string;
  ctaText?: string;
  logoBuffer?: Buffer | null;
  width: number;
  height: number;
}

export async function composePost(input: ComposeInput): Promise<Buffer> {
  const { heroBuffer, spec, width: W, height: H } = input;
  ensureFonts();

  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');

  // 1 — the plate
  if (spec.backgroundStyle === 'photo') {
    // Cover-crop is right for a photograph and wrong for anything composed:
    // it silently discards ~11% going 2:3 → 3:4, which a photo survives and a
    // laid-out graphic does not.
    const heroPng = await sharp(heroBuffer)
      .resize(W, H, { fit: 'cover', position: 'attention' })
      .png().toBuffer();
    ctx.drawImage(await loadImage(heroPng), 0, 0, W, H);
    // 2 — legibility scrim
    drawOverlay(ctx, spec, W, H);
  } else {
    ctx.fillStyle = spec.backgroundColor;
    ctx.fillRect(0, 0, W, H);
    drawDecor(ctx, spec, W, H);

    if (spec.backgroundStyle === 'photo-on-flat') {
      try {
        const cut = await loadImage(await cutoutSubject(heroBuffer, spec.subjectScale * W));
        const ratio = cut.height / cut.width;
        /*
         * subjectScale is a WIDTH fraction, so a tall trimmed cut-out overflows
         * the canvas vertically and the crop lands on the head — the figure's
         * face is the one part that must never be cut. Clamp on height first and
         * let the width follow; a subject narrower than requested still reads,
         * a decapitated one does not.
         */
        const sh = Math.min(spec.subjectScale * W * ratio, H);
        const sw = sh / ratio;
        const [sx, sy] = (() => {
          switch (spec.subjectPlacement) {
            // Bottom-anchored, not centred: a cut-out figure floating clear of
            // the bottom edge reads as a sticker, standing on it reads as a set.
            case 'right-half':    return [W - sw * 0.98, H - sh];
            case 'left-half':     return [W * 0.02, H - sh];
            case 'bottom-right':  return [W - sw * 0.96, H - sh];
            case 'bottom-center': return [(W - sw) / 2, H - sh];
            default:              return [(W - sw) / 2, H - sh];
          }
        })();
        ctx.drawImage(cut, sx, sy, sw, sh);
      } catch {
        // A failed key must not cost the whole post — the flat plate with its
        // decor and copy still stands on its own.
      }
    }
  }

  // 3 — copy blocks (only the ones the reference actually has)
  const region = textRegion(spec, W, H);
  const centered = spec.textAlign === 'center';
  const textX = centered ? region.x + region.w / 2 : region.x;
  ctx.textAlign = centered ? 'center' : 'left';
  ctx.textBaseline = 'alphabetic';

  const headline = spec.hasHeadline ? (input.headline || '').trim() : '';
  const subtext  = spec.hasSubtext  ? (input.subtext  || '').trim() : '';
  const ctaText  = spec.hasCtaButton ? (input.ctaText || '').trim() : '';

  const hlSize = spec.headlineSizeRatio * W;
  const stSize = spec.subtextSizeRatio * W;

  const hl = headline
    ? fitText(ctx, headline, FONTS.headline, region.w, 4, hlSize, hlSize * 0.5)
    : null;
  const st = subtext
    ? fitText(ctx, subtext, FONTS.body, region.w, 3, stSize, stSize * 0.72)
    : null;

  const hlLead = hl ? hl.size * 1.06 : 0;
  const stLead = st ? st.size * 1.45 : 0;
  const accentH = spec.hasAccentLine && (hl || st) ? Math.max(4, W * 0.005) : 0;
  const ctaSize = Math.max(stSize * 0.95, W * 0.024);
  const ctaH = ctaText ? ctaSize * 2.7 : 0;

  const gapA = hl && (accentH || st || ctaText) ? W * 0.035 : 0;
  const gapB = accentH && (st || ctaText) ? W * 0.03 : 0;
  const gapC = st && ctaText ? W * 0.045 : 0;

  const blockH =
    (hl ? hl.lines.length * hlLead : 0) + gapA + accentH + gapB +
    (st ? st.lines.length * stLead : 0) + gapC + ctaH;

  let y = region.y;
  if (blockH > 0) {
    if (spec.textBlockAnchor === 'center') y = region.y + (region.h - blockH) / 2;
    else if (spec.textBlockAnchor === 'bottom') y = region.y + region.h - blockH;
  }

  if (hl) {
    ctx.fillStyle = spec.headlineColor;
    ctx.font = `${hl.size}px "${FONTS.headline}"`;
    for (const line of hl.lines) { y += hlLead; ctx.fillText(line, textX, y - hlLead * 0.2); }
    y += gapA;
  }
  if (accentH) {
    ctx.fillStyle = spec.accentColor;
    const aw = W * 0.13;
    ctx.fillRect(centered ? textX - aw / 2 : textX, y, aw, accentH);
    y += accentH + gapB;
  }
  if (st) {
    ctx.fillStyle = spec.subtextColor;
    ctx.font = `${st.size}px "${FONTS.body}"`;
    for (const line of st.lines) { y += stLead; ctx.fillText(line, textX, y - stLead * 0.3); }
    y += gapC;
  }
  if (ctaText) {
    // Real text, measured and drawn in code — never left as an empty pill.
    const label = `${ctaText}  →`;
    ctx.font = `${ctaSize}px "${FONTS.bodyBold}"`;
    const tw = ctx.measureText(label).width;
    const bw = tw + ctaH * 1.15;
    const bx = centered ? textX - bw / 2 : textX;
    ctx.fillStyle = spec.ctaBgColor;
    roundRect(ctx, bx, y, bw, ctaH, ctaH / 2);
    ctx.fill();
    ctx.fillStyle = spec.ctaTextColor;
    ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(label, bx + bw / 2, y + ctaH / 2 + ctaSize * 0.04);
    ctx.textAlign = centered ? 'center' : 'left'; ctx.textBaseline = 'alphabetic';
  }

  // 4 — the real logo file, pasted. Never drawn by a model.
  if (input.logoBuffer && spec.logoPosition !== 'none') {
    try {
      const lw = spec.logoWidthRatio * W;
      const meta = await sharp(input.logoBuffer).metadata();
      const aspect = (meta.height ?? 1) / (meta.width ?? 1);
      const lh = lw * aspect;
      const m = W * 0.06;
      const [vpos, hpos] = spec.logoPosition.split('-');
      const lx = hpos === 'left' ? m : hpos === 'right' ? W - m - lw : (W - lw) / 2;
      const ly = vpos === 'top' ? m : H - m - lh;

      // Measure the plate the logo will sit on, so its ink can adapt to it.
      let bgLuma: number | null = null;
      try {
        const sx = Math.max(0, Math.round(lx)), sy = Math.max(0, Math.round(ly));
        const sw = Math.min(W - sx, Math.round(lw)), sh = Math.min(H - sy, Math.round(lh));
        if (sw > 0 && sh > 0) {
          const { data: px } = ctx.getImageData(sx, sy, sw, sh);
          let sum = 0;
          for (let i = 0; i < px.length; i += 4) sum += luma(px[i], px[i + 1], px[i + 2]);
          bgLuma = sum / (px.length / 4);
        }
      } catch { /* sampling is an optimisation, not a requirement */ }

      const logo = await loadImage(await prepareLogo(input.logoBuffer, lw, bgLuma));
      // Re-derive height from the prepared file — trimming may change the ratio.
      ctx.drawImage(logo, lx, ly, lw, (logo.height / logo.width) * lw);
    } catch { /* a bad logo file must not fail the whole render */ }
  }

  return canvas.toBuffer('image/png');
}

/* ═══ Verification ═══════════════════════════════════════════ */
/*
 * Brand mode used to ship whatever came back, unchecked, on the reasoning that
 * text drawn in code cannot be misspelled. True — and beside the point. The
 * failures that actually occur here are all PLATE failures, and every one of
 * them is invisible without vision: a subject keyed with a magenta fringe, a
 * subject sitting on top of the headline, a logo landing on a busy patch, a
 * background colour so close to the text colour that the copy disappears.
 *
 * All of them are fixed by regenerating the plate, which is why the corrective
 * retry re-runs Layer 1 only and leaves the typography untouched.
 */
export interface BrandVerifyResult {
  textLegible: boolean;
  textComplete: boolean;
  subjectClean: boolean;
  logoClean: boolean;
  matchesStyle: boolean;
  pass: boolean;
  problems: string[];
  correction: string;
}

export function buildBrandVerifyPrompt(
  spec: LayoutSpec,
  copy: { headline?: string; subtext?: string; ctaText?: string },
): string {
  const expect = [
    spec.hasHeadline && copy.headline ? `headline "${copy.headline}"` : '',
    spec.hasSubtext && copy.subtext ? `subtext "${copy.subtext}"` : '',
    spec.hasCtaButton && copy.ctaText ? `CTA button "${copy.ctaText}"` : '',
  ].filter(Boolean).join('; ') || '(no copy blocks)';

  const styleLine = spec.backgroundStyle === 'photo'
    ? 'a full-bleed photograph with the copy laid over it'
    : spec.backgroundStyle === 'flat-colour'
      ? `a flat ${spec.backgroundColor} background with no photographic subject at all`
      : `a flat ${spec.backgroundColor} background with a single cut-out subject placed on it`;

  return `You are a strict quality inspector for a finished brand advertisement.
Judge only what is actually visible. Do not be generous.

EXPECTED STYLE: ${styleLine}
EXPECTED COPY: ${expect}

Check, in order:
1. LEGIBILITY — is every line of copy clearly readable against what sits behind
   it? Text that is low-contrast, or overlapped by the subject or by a
   background shape, is a failure.
2. COMPLETENESS — is any line cut off, clipped by the canvas edge, or running
   off the side of the image?
3. SUBJECT — if there is a cut-out subject: does it have a clean edge, or is
   there a magenta/pink fringe, a leftover rectangle of background, a hard
   straight cut through the body, or a visible halo? Any of these is a failure.
   If there is no cut-out subject, answer true.
4. LOGO — is the brand mark clearly visible and sitting on a clean enough area
   to read? If no logo is present, answer true.
5. STYLE MATCH — does the image actually match the expected style above? A
   photograph where a flat background was expected is a failure.

Return ONLY valid JSON:
{
  "textLegible": boolean,
  "textComplete": boolean,
  "subjectClean": boolean,
  "logoClean": boolean,
  "matchesStyle": boolean,
  "pass": boolean,
  "problems": ["short specific description of each failure"],
  "correction": "one paragraph of extra instruction for regenerating the background plate that would fix these problems, or empty string if it passed"
}`;
}

/** Output dimensions per Instagram format. */
export function outputSize(format: string): { width: number; height: number } {
  return format === '9:16'
    ? { width: 1080, height: 1920 }
    : { width: 1080, height: 1350 };
}
