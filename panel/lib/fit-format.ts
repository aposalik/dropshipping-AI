import sharp, { type OverlayOptions } from 'sharp';

/*
 * gpt-image only emits 1024x1536 (2:3); the panel targets 3:4 or 9:16, so the
 * render always has to be padded or cropped. Both naive options are wrong:
 *
 *   'cover'  — crops ~11% of the height when going 2:3 → 3:4, centred, which
 *              amputates the closing caption. A concept post is edge-critical.
 *   'contain' with a hardcoded white pad — pads 90px bars down both edges in a
 *              white that does not match the render's own background. Measured
 *              on real output: pad #FFFFFF against a #F4F4F5 backdrop. Eleven
 *              units of difference is barely a number and glaringly obvious as
 *              a hard vertical seam. That is what makes a post read as
 *              "pasted onto a white rectangle".
 *
 * So: contain, but pad with the render's OWN border colour, sampled from the
 * edges that are about to be padded. When the border is flat — which it is for
 * every interface mockup — the seam ceases to exist.
 */

interface Edge { color: { r: number; g: number; b: number }; uniform: boolean }

/*
 * Each padded side is measured on its OWN, never pooled. Pooling both sides
 * fails the common asymmetric case — one flat edge, one edge the payload runs
 * off — by declaring the whole border busy and throwing away a perfectly good
 * colour for the side that was fine.
 */
export async function sampleBorder(img: Buffer, w: number, h: number, axis: 'x' | 'y'): Promise<Edge[]> {
  const strip = 6;
  const regions = axis === 'x'
    ? [{ left: 0, top: 0, width: strip, height: h },
       { left: w - strip, top: 0, width: strip, height: h }]
    : [{ left: 0, top: 0, width: w, height: strip },
       { left: 0, top: h - strip, width: w, height: strip }];

  const stat = (v: number[]) => {
    const sorted = [...v].sort((a, b) => a - b);
    const mean = v.reduce((a, b) => a + b, 0) / v.length;
    return {
      median: sorted[Math.floor(sorted.length / 2)],
      sd: Math.sqrt(v.reduce((a, b) => a + (b - mean) ** 2, 0) / v.length),
    };
  };

  const out: Edge[] = [];
  for (const region of regions) {
    const { data, info } = await sharp(img).extract(region).raw().toBuffer({ resolveWithObject: true });
    const chans: number[][] = [[], [], []];
    for (let i = 0; i < data.length; i += info.channels) {
      chans[0].push(data[i]); chans[1].push(data[i + 1]); chans[2].push(data[i + 2]);
    }
    const [r, g, b] = chans.map(stat);
    out.push({
      color: { r: r.median, g: g.median, b: b.median },
      // A flat mockup backdrop measures ~1-3 per channel. Above ~10 the border
      // carries real content and a solid fill would look like a mistake.
      uniform: Math.max(r.sd, g.sd, b.sd) < 10,
    });
  }
  return out;
}

/*
 * 'pad'   — contain, then fill the bars with the render's own border. Correct
 *           when the design has a deliberate margin the crop would eat: a nested
 *           post, a device mockup, anything whose panel must stay whole.
 * 'cover' — scale to fill and crop the overflow. Correct when the design bleeds
 *           to all four edges, because padding a full-bleed graphic produces two
 *           blurred strips down the sides and the result reads as the artwork
 *           pasted onto a backdrop — the exact defect padding exists to prevent,
 *           reintroduced from the other direction. The render prompt keeps text
 *           and logos inside a safe area so the crop has nothing to amputate.
 */
export type FitStrategy = 'pad' | 'cover';

export async function fitToFormat(
  png: Buffer, width: number, height: number, strategy: FitStrategy = 'pad',
): Promise<Buffer> {
  if (strategy === 'cover') {
    return sharp(png)
      .resize(width, height, { fit: 'cover', position: 'centre' })
      .png().toBuffer();
  }

  const meta = await sharp(png).metadata();
  const sw = meta.width ?? width;
  const sh = meta.height ?? height;

  const scale = Math.min(width / sw, height / sh);
  const rw = Math.round(sw * scale);
  const rh = Math.round(sh * scale);
  const resized = await sharp(png).resize(rw, rh).png().toBuffer();

  const left = Math.floor((width - rw) / 2);
  const top = Math.floor((height - rh) / 2);
  const right = width - rw - left;
  const bottom = height - rh - top;
  if (left === 0 && right === 0 && top === 0 && bottom === 0) return resized;

  const pillarbox = left > 0;
  const [near, far] = await sampleBorder(resized, rw, rh, pillarbox ? 'x' : 'y');

  /*
   * Each side is filled independently, so a render that is clean on one edge
   * and bleeds off the other gets the right treatment on both:
   *
   *   flat edge  → extend it with its own exact median colour. Invisible.
   *   busy edge  → mirror the outermost strip back out, then blur it hard.
   *
   * The mirror is what kills the seam: the boundary column is by construction
   * identical on both sides of the join, which neither a flat fill nor a
   * blurred copy of the whole frame can manage. The blur is what makes the
   * mirror usable — raw, it duplicates whatever is at the edge, and at the edge
   * of an interface mockup that means a second ellipsis menu and a second
   * bookmark icon staring back. Blurred, the same pixels read as a soft
   * colour-matched backdrop with no recognisable content in it.
   */
  const pads: [Edge, number, 'near' | 'far'][] = [[near, pillarbox ? left : top, 'near'],
                                                  [far, pillarbox ? right : bottom, 'far']];
  const layers: OverlayOptions[] = [];

  for (const [edge, pad, side] of pads) {
    if (pad <= 0) continue;
    const box = pillarbox
      ? { left: side === 'near' ? 0 : width - pad, top: 0, width: pad, height }
      : { left: 0, top: side === 'near' ? 0 : height - pad, width, height: pad };

    if (edge.uniform) {
      layers.push({
        input: await sharp({
          create: { width: box.width, height: box.height, channels: 3, background: edge.color },
        }).png().toBuffer(),
        left: box.left, top: box.top,
      });
      continue;
    }

    // Clamped: a pad wider than the render itself cannot be reflected. That
    // only happens at absurd aspect ratios.
    const span = Math.min(pad, pillarbox ? rw : rh);
    const strip = pillarbox
      ? { left: side === 'near' ? 0 : rw - span, top: 0, width: span, height: rh }
      : { left: 0, top: side === 'near' ? 0 : rh - span, width: rw, height: span };

    let mirror = sharp(resized).extract(strip);
    mirror = pillarbox ? mirror.flop() : mirror.flip();
    layers.push({
      input: await mirror.blur(28).png().toBuffer(),
      left: pillarbox && side === 'near' ? box.left + (pad - span) : box.left,
      top: !pillarbox && side === 'near' ? box.top + (pad - span) : box.top,
    });
  }

  return sharp({ create: { width, height, channels: 3, background: near.color } })
    .composite([...layers, { input: resized, left, top }])
    .png()
    .toBuffer();
}
