// ── Palette role definitions ──────────────────────────────────────────────────

export interface PaletteRoles {
  // Surfaces
  surface:          string;   // main page / section background (replaces pageBackground)
  surfaceAlt:       string;   // alternate section background
  cardBackground:   string;   // card / inset background
  // Typography
  heading:          string;
  body:             string;
  muted:            string;
  // Structure
  border:           string;
  // Accent family
  accent:           string;   // CTA / highlight / interactive colour
  // accentText is NOT a stored role — text on accent/accentDark is resolved by textOn() at build time
  accentDark:       string;   // footer BG, quality-showcase band — must be dark (lum ≤ 0.18)
  accentPale:       string;   // wave-divider back layer, hover tint
  accentMid:        string;   // wave-divider mid layer, input BG in dark sections
  accentBorder:     string;   // borders/dividers in dark sections
  // accentTextSoft removed — all foreground text on accentDark is resolved by textOn() at build time
  // Utility
  star:             string;   // star rating fill (semantically amber; palette may override)
}

// ── Colour presets ────────────────────────────────────────────────────────────

export interface Palette {
  id: string;
  name: string;
  roles: PaletteRoles;
  isCustom?: boolean;
}

export const PRESETS: Palette[] = [
  {
    id: 'warm-sand',
    name: 'TheSleepDeep (Cream / Red)',
    roles: {
      surface:          '#fdfbf7',
      surfaceAlt:       '#f8f5ef',
      cardBackground:   '#ffffff',
      heading:          '#121212',
      body:             '#3d3730',
      muted:            '#8a7f76',
      border:           '#e8e0d4',
      accent:           '#dd1d1d',
      accentDark:       '#a81515',
      accentPale:       '#ffe8e8',
      accentMid:        '#ee7777',
      accentBorder:     '#cc5555',
      star:             '#f5a623',
    },
  },
  {
    id: 'clean-white',
    name: 'Clean White / Blue',
    roles: {
      surface:          '#ffffff',
      surfaceAlt:       '#f5f7fa',
      cardBackground:   '#ffffff',
      heading:          '#111111',
      body:             '#374151',
      muted:            '#9ca3af',
      border:           '#e5e7eb',
      accent:           '#2563eb',
      accentDark:       '#1a4ab8',
      accentPale:       '#dbeafe',
      accentMid:        '#93c5fd',
      accentBorder:     '#3b82f6',
      star:             '#f59e0b',
    },
  },
  {
    id: 'luxe-black',
    name: 'Luxe Black / Gold',
    roles: {
      surface:          '#0a0a0a',
      surfaceAlt:       '#141414',
      cardBackground:   '#1a1a1a',
      heading:          '#f5f5f5',
      body:             '#c8c8c8',
      muted:            '#6b6b6b',
      border:           '#2a2a2a',
      accent:           '#c9a84c',
      accentDark:       '#786028',
      accentPale:       '#2c2210',
      accentMid:        '#9e7a34',
      accentBorder:     '#504418',
      star:             '#c9a84c',
    },
  },
  {
    id: 'soft-rose',
    name: 'Soft Rose / Pink',
    roles: {
      surface:          '#fff8f8',
      surfaceAlt:       '#fff0f2',
      cardBackground:   '#ffffff',
      heading:          '#1a1a1a',
      body:             '#4a3f42',
      muted:            '#9e8a8e',
      border:           '#f0d8dc',
      accent:           '#e05c8a',
      accentDark:       '#993060',
      accentPale:       '#ffe0ee',
      accentMid:        '#f0a0c0',
      accentBorder:     '#c05070',
      star:             '#f5a623',
    },
  },
  {
    id: 'forest',
    name: 'Forest Green',
    roles: {
      surface:          '#f7faf7',
      surfaceAlt:       '#eef4ee',
      cardBackground:   '#ffffff',
      heading:          '#1a2a1a',
      body:             '#3a4a3a',
      muted:            '#7a8a7a',
      border:           '#cddccd',
      accent:           '#2d7a4f',
      accentDark:       '#1a4f30',
      accentPale:       '#c8e8d4',
      accentMid:        '#78be98',
      accentBorder:     '#3a7558',
      star:             '#f5a623',
    },
  },
];

export function getPalette(id: string): Palette | undefined {
  return PRESETS.find(p => p.id === id);
}

// ── WCAG AA contrast check ────────────────────────────────────────────────────

function relativeLuminance(hex: string): number {
  const clean = hex.replace('#', '');
  const r = parseInt(clean.slice(0, 2), 16) / 255;
  const g = parseInt(clean.slice(2, 4), 16) / 255;
  const b = parseInt(clean.slice(4, 6), 16) / 255;
  const srgb = (c: number) => c <= 0.04045 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  return 0.2126 * srgb(r) + 0.7152 * srgb(g) + 0.0722 * srgb(b);
}

function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const [light, dark] = la > lb ? [la, lb] : [lb, la];
  return (light + 0.05) / (dark + 0.05);
}

// Pick whichever of #ffffff / #111111 gives the better contrast against bg.
// Throws if neither clears WCAG AA 4.5:1 — the background itself is the problem.
function textOn(bg: string): string {
  const whiteRatio = contrastRatio(bg, '#ffffff');
  const darkRatio  = contrastRatio(bg, '#111111');
  if (Math.max(whiteRatio, darkRatio) < 4.5) {
    const best = Math.max(whiteRatio, darkRatio);
    throw new Error(
      `Background ${bg} cannot carry WCAG AA text — best ratio is ${best.toFixed(2)}:1. ` +
      `Fix the palette colour, not the text.`
    );
  }
  return whiteRatio >= darkRatio ? '#ffffff' : '#111111';
}

export interface ContrastError { pair: string; ratio: number; required: number }

export function checkPaletteContrast(roles: PaletteRoles): ContrastError[] {
  const errors: ContrastError[] = [];
  const AA = 4.5;

  // Static pairs — both values are fixed palette roles.
  // AUTO_TEXT_ON pairs are self-satisfying: textOn() throws at resolve time if a background fails.
  const checks: [string, string, string][] = [
    // Base surfaces
    [roles.heading,        roles.surface,        'heading on surface'],
    [roles.heading,        roles.surfaceAlt,      'heading on surfaceAlt'],
    [roles.heading,        roles.cardBackground,  'heading on cardBackground'],
    [roles.body,           roles.surface,         'body on surface'],
    [roles.body,           roles.surfaceAlt,      'body on surfaceAlt'],
    [roles.body,           roles.cardBackground,  'body on cardBackground'],
    // Footer input is surface/heading — heading on surface already covered above
    // Light button on dark heading (COD button, badge, footer button)
    [roles.surface,        roles.heading,         'surface on heading (badge/COD text)'],
  ];

  for (const [fg, bg, label] of checks) {
    const ratio = contrastRatio(fg, bg);
    if (ratio < AA) errors.push({ pair: label, ratio: Math.round(ratio * 100) / 100, required: AA });
  }

  // Validate every unique AUTO_TEXT_ON background used in COLOR_ROLE_MAP.
  // textOn() is the resolver — if neither #ffffff nor #111111 clears 4.5:1 it throws.
  const autoBgs = new Set<string>();
  for (const sectionMap of Object.values(COLOR_ROLE_MAP)) {
    for (const mapping of Object.values(sectionMap)) {
      if (mapping.startsWith('AUTO_TEXT_ON:')) autoBgs.add(mapping.slice('AUTO_TEXT_ON:'.length));
    }
  }
  for (const bgRole of autoBgs) {
    const bg = roles[bgRole as keyof PaletteRoles];
    if (!bg) continue;
    try {
      textOn(bg);
    } catch {
      const best = Math.max(contrastRatio(bg, '#ffffff'), contrastRatio(bg, '#111111'));
      errors.push({ pair: `AUTO_TEXT_ON:${bgRole} (${bg})`, ratio: Math.round(best * 100) / 100, required: AA });
    }
  }

  // accentDark luminance assertion: must be dark enough that white text passes WCAG AA.
  // If it isn't, textOn() would pick near-black text — visually wrong even though technically passing.
  const accentDarkLum = relativeLuminance(roles.accentDark);
  const whiteOnDark = contrastRatio(roles.accentDark, '#ffffff');
  if (accentDarkLum > 0.18) {
    errors.push({
      pair: `accentDark too light — white text gets ${whiteOnDark.toFixed(2)}:1 (need 4.5:1 for footer/band)`,
      ratio: Math.round(whiteOnDark * 100) / 100,
      required: AA,
    });
  }

  // accent luminance assertion: must be visually strong (lum < 0.5) to serve as
  // highlight_background. A pale pastel washes out the comparison table highlight column.
  const accentLum = relativeLuminance(roles.accent);
  if (accentLum > 0.5) {
    errors.push({
      pair: `accent too pale (relative luminance ${accentLum.toFixed(3)}) — use a more saturated colour for highlight_background`,
      ratio: Math.round(accentLum * 100) / 100,
      required: 0.5,
    });
  }

  return errors;
}

// ── Per-section colour role map ───────────────────────────────────────────────
// Nested by sectionType so two sections can use the same field name for
// semantically different roles without collision.
//
// Values are either a keyof PaletteRoles OR "FIXED:#rrggbb".
// FIXED colours are never palette-driven — stars are amber by web convention,
// yes-tick uses semantic green — and the unmapped-colour gate accepts them.
//
// Every // pair comment marks a foreground/background pair that is validated
// by the WCAG contrast gate in checkPaletteContrast().

// "AUTO_TEXT_ON:<role>" resolves to the text color (#ffffff or #111111) that achieves
// WCAG AA on that background role. Throws at build time if neither passes.
type ColorMapping = keyof PaletteRoles | `FIXED:${string}` | `AUTO_TEXT_ON:${string}`;

export const COLOR_ROLE_MAP: Record<string, Record<string, ColorMapping>> = {
  'custom-header': {
    background_color:       'surfaceAlt',
    text_color:             'heading',
    link_hover_color:       'muted',
    active_background:      'accent',
    active_text_color:      'AUTO_TEXT_ON:accent',
    icon_color:             'heading',
    border_color:           'border',
    cart_count_background:  'heading',
    cart_count_text_color:  'surface',       // pair with cart_count_background
  },

  'announcement-drop': {
    background_color:       'accent',
    text_color:             'AUTO_TEXT_ON:accent',
    border_color:           'border',
  },

  'custom-hero-banner': {
    background_color:       'surfaceAlt',
    shape_color:            'surface',
    heading_color:          'heading',
    text_color:             'body',
    star_color:             'FIXED:#f5a623',
    rating_text_color:      'body',
    button_background:      'accent',
    button_text_color:      'AUTO_TEXT_ON:accent',
    button_hover_background:'accentDark',
    media_background:       'surfaceAlt',
  },

  'custom-benefits-columns': {
    background_color:       'surfaceAlt',
    heading_color:          'heading',
    item_title_color:       'heading',
    text_color:             'body',
  },

  'custom-feature-split': {
    background_color:       'surface',
    heading_color:          'heading',
    item_title_color:       'heading',
    text_color:             'body',
    icon_color:             'accent',
  },

  'custom-quality-showcase': {
    background_color:       'surface',
    outer_background:       'surface',
    band_background:        'accentDark',
    wave_color:             'surface',       // MUST equal outer section above
    heading_color:          'AUTO_TEXT_ON:accentDark',
    feature_title_color:    'AUTO_TEXT_ON:accentDark',
    feature_text_color:     'AUTO_TEXT_ON:accentDark',
    media_background:       'surfaceAlt',
  },

  'custom-comparison-table': {
    background_color:       'surface',
    heading_color:          'heading',
    text_color:             'body',
    card_background:        'surface',
    border_color:           'border',
    row_label_color:        'heading',
    highlight_background:   'accent',
    highlight_text_color:   'AUTO_TEXT_ON:accent',
    them_header_color:      'heading',
    yes_color:              'AUTO_TEXT_ON:accent', // icon glyph inside highlighted column
    no_color:               'AUTO_TEXT_ON:accent',
    yes_plain_color:        'FIXED:#7fae7f', // semantic green — not palette-driven
    no_plain_color:         'muted',
    no_plain_background:    'border',
  },

  'custom-video-testimonials': {
    background_color:       'surface',
    heading_color:          'heading',
    heading_accent_color:   'accent',
    card_background:        'surfaceAlt',
    arrow_background:       'surface',
    arrow_color:            'muted',
    arrow_border_color:     'border',
    dot_color:              'border',
    dot_active_color:       'accent',
  },

  'custom-customer-reviews': {
    background_color:       'surface',
    heading_color:          'heading',
    text_color:             'body',
    muted_color:            'muted',
    border_color:           'border',
    card_background:        'surface',
    star_color:             'FIXED:#f5a623',
    star_empty_color:       'border',
    verified_color:         'heading',
    button_background:      'surface',
    button_text_color:      'heading',       // pair with button_background
    button_border_color:    'border',
  },

  'custom-product-hero': {
    background_color:       'surface',
    heading_color:          'heading',
    text_color:             'body',
    muted_color:            'muted',
    border_color:           'border',
    card_background:        'surface',
    active_border_color:    'accent',
    badge_background:       'heading',
    badge_text_color:       'surface',       // pair with badge_background
    star_color:             'FIXED:#f5a623',
    timer_background:       'accent',
    timer_text_color:       'AUTO_TEXT_ON:accent',
    atc_background:         'accent',
    atc_text_color:         'AUTO_TEXT_ON:accent',
    cod_background:         'heading',
    cod_text_color:         'surface',       // pair with cod_background
    gift_background:        'surfaceAlt',
    gift_text_color:        'heading',       // pair with gift_background
    step_icon_background:   'surfaceAlt',
    step_icon_color:        'accent',
    step_line_color:        'border',
    dot_color:              'border',
    dot_active_color:       'accent',
  },

  'custom-wave-divider': {
    // background_color and wave_front_color are overridden by applyWaveCouplings
    // to match the section above. These defaults are a safe fallback only.
    background_color:       'surface',
    wave_back_color:        'accentPale',
    wave_mid_color:         'accentMid',
    wave_front_color:       'accent',
  },

  'custom-footer': {
    background_color:       'accentDark',
    wave_color:             'surface',       // MUST equal section above footer
    heading_color:          'AUTO_TEXT_ON:accentDark',
    text_color:             'AUTO_TEXT_ON:accentDark',
    link_color:             'AUTO_TEXT_ON:accentDark',
    link_hover_color:       'AUTO_TEXT_ON:accentDark',
    divider_color:          'accentBorder',
    input_background:       'surface',       // white field on dark footer — ~16:1 with heading text
    input_text_color:       'heading',       // pair with input_background
    input_border_color:     'border',
    button_background:      'surface',
    button_text_color:      'heading',       // pair with button_background
    legal_color:            'AUTO_TEXT_ON:accentDark',
  },
};

// ── Colour application helpers ────────────────────────────────────────────────

// Exported so copy-agent can reuse the same logic without duplicating it.
export function resolveMapping(mapping: ColorMapping, roles: PaletteRoles): string | null {
  if (mapping.startsWith('FIXED:')) return mapping.slice(6);
  if (mapping.startsWith('AUTO_TEXT_ON:')) {
    const bgRole = mapping.slice('AUTO_TEXT_ON:'.length) as keyof PaletteRoles;
    const bg = roles[bgRole];
    return bg ? textOn(bg) : null; // textOn throws if background itself fails WCAG
  }
  const role = mapping as keyof PaletteRoles;
  return roles[role] ?? null;
}

// Apply palette to a section's Liquid {% schema %} defaults.
// sectionType: the spec key (e.g. "custom-footer") used to look up COLOR_ROLE_MAP.
// When sectionType is absent or not in the map, no colour fields are touched.
export function applyPaletteToSchema(
  schema: Record<string, unknown>,
  roles: PaletteRoles,
  sectionType?: string,
): Record<string, unknown> {
  const updated = JSON.parse(JSON.stringify(schema)) as Record<string, unknown>;
  const sectionMap = sectionType ? COLOR_ROLE_MAP[sectionType] : undefined;
  if (!sectionMap) return updated; // stock Dawn section — leave untouched
  const map = sectionMap; // local const so TS retains non-null narrowing inside closures

  function processSettings(settings: Record<string, unknown>[]) {
    for (const setting of settings) {
      if (setting.type !== 'color') continue;
      const id = setting.id as string;
      const mapping = map[id];
      if (!mapping) continue;
      const value = resolveMapping(mapping, roles);
      if (value) setting.default = value;
    }
  }

  if (Array.isArray(updated.settings)) processSettings(updated.settings as Record<string, unknown>[]);
  if (Array.isArray(updated.blocks)) {
    for (const block of updated.blocks as { settings?: Record<string, unknown>[] }[]) {
      if (block.settings) processSettings(block.settings);
    }
  }

  return updated;
}

// Returns colour field IDs in a section's schema that have no entry in COLOR_ROLE_MAP.
// FIXED: entries count as mapped. Any unmapped field will keep the master's hardcoded colour.
export function findUnmappedColorFields(
  schema: Record<string, unknown>,
  sectionType: string,
): string[] {
  const sectionMap = COLOR_ROLE_MAP[sectionType] ?? {};
  const unmapped: string[] = [];
  function check(settings: Record<string, unknown>[]) {
    for (const s of settings) {
      if (s.type === 'color' && s.id && !sectionMap[s.id as string]) {
        unmapped.push(s.id as string);
      }
    }
  }
  if (Array.isArray(schema.settings)) check(schema.settings as Record<string, unknown>[]);
  if (Array.isArray(schema.blocks)) {
    for (const b of schema.blocks as { settings?: Record<string, unknown>[] }[]) {
      if (b.settings) check(b.settings);
    }
  }
  return unmapped;
}

// Wave coupling: wave-divider front colour must equal the background of the section above.
// Call AFTER applyPaletteToSchema so we can read the updated defaults.
export function applyWaveCouplings(
  sectionSchemas: Map<string, Record<string, unknown>>, // sectionId → schema
  sectionOrder: string[],                               // ordered IDs
  roles: PaletteRoles,
): void {
  let prevBackground = roles.surface;

  for (const sectionId of sectionOrder) {
    const schema = sectionSchemas.get(sectionId);
    if (!schema) continue;

    if (sectionId.includes('wave-divider')) {
      const settings = (schema.settings as Record<string, unknown>[] | undefined) ?? [];
      for (const s of settings) {
        if (s.id === 'background_color' || s.id === 'wave_color' || s.id === 'wave_front_color') {
          s.default = prevBackground;
        }
      }
    }

    // Track this section's background for the next wave divider
    const settings = (schema.settings as Record<string, unknown>[] | undefined) ?? [];
    const bgSetting = settings.find(s =>
      s.id === 'background_color' || s.id === 'outer_background' || s.id === 'section_background'
    );
    if (bgSetting?.default) prevBackground = bgSetting.default as string;
  }
}
