import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { readFile } from 'fs/promises';
import { join } from 'path';
import JSZip from 'jszip';

export const maxDuration = 300;

const THEMES_DIR = join(process.cwd(), 'user-themes');
const TEXT_EXTS = new Set(['.liquid', '.json', '.js', '.css', '.html', '.txt', '.yml', '.yaml', '.svg', '.scss', '.map']);
const VALID_PREFIXES = ['assets/', 'config/', 'layout/', 'locales/', 'sections/', 'snippets/', 'templates/'];

// ── DB helpers ────────────────────────────────────────────────────────────────

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

function getStore(storeId: number) {
  return db.prepare('SELECT * FROM shopify_stores WHERE id = ?').get(storeId) as
    { id: number; name: string; shop_domain: string; access_token: string } | undefined;
}

// ── ZIP helpers ───────────────────────────────────────────────────────────────

function detectRootPrefix(zip: JSZip): string {
  const entries = Object.keys(zip.files);
  const hasDirectRoot = entries.some(p => VALID_PREFIXES.some(vp => p.startsWith(vp)));
  if (hasDirectRoot) return '';
  const topFolders = new Set(entries.map(p => p.split('/')[0]).filter(Boolean));
  if (topFolders.size === 1) return [...topFolders][0] + '/';
  return '';
}

// ── Gemini helper ─────────────────────────────────────────────────────────────

async function callGemini(apiKey: string, prompt: string, maxTokens = 3000): Promise<string> {
  const res = await fetch(
    `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${apiKey}`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        contents: [{ parts: [{ text: prompt }] }],
        generationConfig: { temperature: 0.85, maxOutputTokens: maxTokens },
      }),
    }
  );
  const data = await res.json() as {
    candidates?: { content: { parts: { text: string }[] }; finishReason?: string }[];
    error?: { message: string };
  };
  if (data.error) throw new Error(`Gemini error: ${data.error.message}`);
  if (!data.candidates?.length) throw new Error('Gemini returned no response');
  if (data.candidates[0].finishReason === 'MAX_TOKENS') throw new Error('Gemini response truncated — try a shorter description');
  return data.candidates[0].content.parts[0].text.trim();
}

function extractJson(raw: string): unknown {
  const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/\s*```\s*$/, '').trim();
  const start = cleaned.indexOf('{');
  const end = cleaned.lastIndexOf('}');
  if (start === -1 || end === -1 || end < start) throw new Error(`No JSON object found in: ${cleaned.slice(0, 200)}`);
  return JSON.parse(cleaned.slice(start, end + 1));
}

// ── Phase 1: Brand Strategy ───────────────────────────────────────────────────

interface BrandStrategy {
  storeName: string;
  tagline: string;
  heroHeadline: string;
  heroSubtext: string;
  aboutText: string;
  cta: string;
  colors: {
    primary: string; secondary: string; accent: string;
    text: string; background: string; buttonText: string;
  };
  font: string;
  imageSearchTerms: string[];
  sectionCopy: Record<string, {
    heading?: string; subheading?: string; body?: string; cta?: string; label?: string;
  }>;
}

async function getBrandStrategy(
  apiKey: string, niche: string, description: string, sectionNames: string[]
): Promise<BrandStrategy> {
  const prompt = `You are an expert Shopify store designer and copywriter. Create a complete brand strategy for a "${niche}" dropshipping store.
${description ? `Store description: ${description}` : ''}

Theme sections available: ${sectionNames.slice(0, 20).join(', ')}

Return ONLY raw JSON (no markdown, no backticks):
{
  "storeName": "memorable brand name",
  "tagline": "punchy tagline under 8 words",
  "heroHeadline": "compelling headline",
  "heroSubtext": "1-2 sentence hero subtext",
  "aboutText": "2-3 sentence brand story",
  "cta": "CTA button text",
  "colors": {
    "primary": "#hexcolor",
    "secondary": "#hexcolor",
    "accent": "#hexcolor",
    "text": "#1a1a1a",
    "background": "#f8f8f8",
    "buttonText": "#ffffff"
  },
  "font": "Google Font name",
  "imageSearchTerms": ["specific term 1", "specific term 2", "specific term 3", "specific term 4", "specific term 5"],
  "sectionCopy": {
    "hero": { "heading": "...", "subheading": "...", "cta": "..." },
    "about": { "heading": "...", "body": "..." },
    "features": { "heading": "...", "subheading": "..." },
    "collection": { "heading": "...", "subheading": "..." },
    "featured-collection": { "heading": "...", "subheading": "..." },
    "testimonials": { "heading": "..." },
    "newsletter": { "heading": "...", "subheading": "..." },
    "announcement-bar": { "label": "..." },
    "rich-text": { "heading": "...", "body": "..." },
    "banner": { "heading": "...", "subheading": "...", "cta": "..." },
    "image-banner": { "heading": "...", "subheading": "...", "cta": "..." },
    "collage": { "heading": "..." },
    "multicolumn": { "heading": "...", "subheading": "..." }
  }
}

Rules:
- imageSearchTerms: 5 specific Pexels-friendly lifestyle/product photo search terms for ${niche}
- colors must be cohesive, professional, and appropriate for ${niche}
- background near-white, text near-black, buttonText white or very light
- all copy must be specific to ${niche}, never generic placeholder text
- storeName should be a real-sounding brand, not generic`;

  const raw = await callGemini(apiKey, prompt, 3500);
  return extractJson(raw) as BrandStrategy;
}

// ── Phase 2: Fetch images from Pexels ────────────────────────────────────────

async function fetchPexelsImages(
  pexelsKey: string, searchTerms: string[], maxImages = 8
): Promise<{ filename: string; buffer: Buffer }[]> {
  const results: { filename: string; buffer: Buffer }[] = [];

  for (const term of searchTerms.slice(0, 4)) {
    if (results.length >= maxImages) break;
    try {
      const res = await fetch(
        `https://api.pexels.com/v1/search?query=${encodeURIComponent(term)}&per_page=3&orientation=landscape&size=large`,
        { headers: { Authorization: pexelsKey } }
      );
      if (!res.ok) continue;
      const data = await res.json() as { photos: { id: number; src: { large: string } }[] };

      for (const photo of data.photos.slice(0, 2)) {
        if (results.length >= maxImages) break;
        try {
          const imgRes = await fetch(photo.src.large);
          if (!imgRes.ok) continue;
          const buffer = Buffer.from(await imgRes.arrayBuffer());
          results.push({ filename: `pexels-${photo.id}.jpg`, buffer });
        } catch { /* skip failed downloads */ }
      }
    } catch { /* skip failed searches */ }
  }

  return results;
}

// ── Phase 3: Extract sections from ZIP ───────────────────────────────────────

interface SectionFile {
  zipPath: string;
  shopifyKey: string;
  name: string;
  liquid: string;
  schema: Record<string, unknown> | null;
  schemaBlockStart: number; // index of {% schema %} tag start
  schemaBlockEnd: number;   // index just after {% endschema %} tag
}

async function extractSections(zip: JSZip, rootPrefix: string): Promise<SectionFile[]> {
  const sections: SectionFile[] = [];
  const promises: Promise<void>[] = [];

  zip.forEach((relativePath, file) => {
    if (file.dir) return;
    const shopifyKey = rootPrefix ? relativePath.slice(rootPrefix.length) : relativePath;
    if (!shopifyKey.startsWith('sections/') || !shopifyKey.endsWith('.liquid')) return;

    promises.push(
      file.async('string').then(liquid => {
        // Match {% schema %} ... {% endschema %} (case-insensitive, with optional dashes/spaces)
        const schemaRegex = /(\{%-?\s*schema\s*-?%\})([\s\S]*?)(\{%-?\s*endschema\s*-?%\})/i;
        const match = liquid.match(schemaRegex);

        let schema: Record<string, unknown> | null = null;
        let schemaBlockStart = -1;
        let schemaBlockEnd = -1;

        if (match && match.index !== undefined) {
          try {
            schema = JSON.parse(match[2]);
            schemaBlockStart = match.index;
            schemaBlockEnd = match.index + match[0].length;
          } catch { /* malformed schema — leave as-is */ }
        }

        const name = shopifyKey.split('/').pop()!.replace('.liquid', '');
        sections.push({ zipPath: relativePath, shopifyKey, name, liquid, schema, schemaBlockStart, schemaBlockEnd });
      })
    );
  });

  await Promise.all(promises);
  return sections;
}

// ── Phase 4: Rewrite one section's schema defaults ───────────────────────────

const TEXT_TYPES = new Set(['text', 'textarea', 'richtext', 'inline_richtext', 'html']);
const IMAGE_TYPES = new Set(['image_picker']);

function collectSettingFields(settingsList: Record<string, unknown>[]) {
  const textFields: { id: string; type: string; label?: string }[] = [];
  const imageFieldIds: string[] = [];
  for (const s of settingsList) {
    const type = s.type as string;
    const id = s.id as string;
    if (!id) continue;
    if (TEXT_TYPES.has(type)) textFields.push({ id, type, label: s.label as string | undefined });
    else if (IMAGE_TYPES.has(type)) imageFieldIds.push(id);
  }
  return { textFields, imageFieldIds };
}

async function rewriteSectionSchema(
  apiKey: string,
  section: SectionFile,
  brand: BrandStrategy,
  imageFilenames: string[],
  imageIndex: { current: number }
): Promise<string> {
  if (!section.schema || section.schemaBlockStart === -1) return section.liquid;

  const settings = (section.schema.settings as Record<string, unknown>[] | undefined) || [];
  const blocks = (section.schema.blocks as { settings?: Record<string, unknown>[] }[] | undefined) || [];

  const { textFields: topTextFields, imageFieldIds: topImageIds } = collectSettingFields(settings);
  const blockTextFields: { id: string; type: string; label?: string }[] = [];
  const blockImageIds: string[] = [];
  blocks.forEach(b => {
    if (b.settings) {
      const { textFields, imageFieldIds } = collectSettingFields(b.settings);
      blockTextFields.push(...textFields);
      blockImageIds.push(...imageFieldIds);
    }
  });

  const allTextFields = [...topTextFields, ...blockTextFields];
  const allImageIds = [...topImageIds, ...blockImageIds];

  // Get section-specific copy hints from brand strategy
  const copyHints = brand.sectionCopy?.[section.name]
    || brand.sectionCopy?.[section.name.replace(/-/g, '')]
    || {};

  let newDefaults: Record<string, string> = {};

  if (allTextFields.length > 0) {
    const prompt = `You are filling content for a Shopify section called "${section.name}" for the brand "${brand.storeName}" (${brand.tagline}).

Brand copy hints for this section: ${JSON.stringify(copyHints)}
Hero headline: ${brand.heroHeadline}
About: ${brand.aboutText}
CTA: ${brand.cta}

Fill these fields with niche-appropriate, professional content. Return ONLY raw JSON mapping field IDs to content strings:

Fields:
${JSON.stringify(allTextFields, null, 2)}

Rules:
- Keep headings short and punchy (3-8 words)
- body/richtext/textarea can be 1-3 sentences
- Match the brand's voice and niche
- Never use placeholder text like "Lorem ipsum" or "Your text here"
- Return: { "field_id": "content", ... }`;

    try {
      const raw = await callGemini(apiKey, prompt, 1024);
      newDefaults = extractJson(raw) as Record<string, string>;
    } catch { /* leave defaults as-is if AI call fails */ }
  }

  // Deep clone schema and apply changes
  const newSchema = JSON.parse(JSON.stringify(section.schema)) as Record<string, unknown>;

  const applyToList = (list: Record<string, unknown>[]) => {
    for (const setting of list) {
      const id = setting.id as string;
      if (!id) continue;
      if (TEXT_TYPES.has(setting.type as string) && newDefaults[id] !== undefined) {
        setting.default = newDefaults[id];
      }
      if (IMAGE_TYPES.has(setting.type as string) && imageFilenames.length > 0) {
        setting.default = imageFilenames[imageIndex.current % imageFilenames.length];
        imageIndex.current++;
      }
    }
  };

  applyToList((newSchema.settings as Record<string, unknown>[]) || []);
  ((newSchema.blocks as { settings?: Record<string, unknown>[] }[]) || []).forEach(b => {
    if (b.settings) applyToList(b.settings);
  });

  // Splice new schema back into the liquid — preserve everything outside the schema block
  const newSchemaBlock =
    `{% schema %}\n${JSON.stringify(newSchema, null, 2)}\n{% endschema %}`;

  return (
    section.liquid.slice(0, section.schemaBlockStart) +
    newSchemaBlock +
    section.liquid.slice(section.schemaBlockEnd)
  );
}

// ── Apply colors to settings_data.json ───────────────────────────────────────

function adjustBrightness(hex: string, amount: number): string {
  const clean = hex.replace('#', '');
  const num = parseInt(clean.length === 3
    ? clean.split('').map(c => c + c).join('')
    : clean, 16);
  const r = Math.min(255, Math.max(0, (num >> 16) + amount));
  const g = Math.min(255, Math.max(0, ((num >> 8) & 0xff) + amount));
  const b = Math.min(255, Math.max(0, (num & 0xff) + amount));
  return `#${((r << 16) | (g << 8) | b).toString(16).padStart(6, '0')}`;
}

function applyBrandToSettings(settingsJson: string, brand: BrandStrategy): string {
  try {
    const s = JSON.parse(settingsJson);
    const target = s.current || s;

    // Colors
    const colorMap: Record<string, string> = {
      colors_accent_1: brand.colors.primary,
      colors_accent_2: brand.colors.secondary,
      colors_accent_3: brand.colors.accent,
      colors_background_1: brand.colors.background,
      colors_background_2: adjustBrightness(brand.colors.background, -12),
      colors_text: brand.colors.text,
      colors_solid_button_labels: brand.colors.buttonText,
      colors_outline_button_labels: brand.colors.primary,
      colors_button: brand.colors.primary,
      colors_button_text: brand.colors.buttonText,
      color_button: brand.colors.primary,
      color_button_text: brand.colors.buttonText,
      color_base_background_1: brand.colors.background,
      color_base_background_2: adjustBrightness(brand.colors.background, -12),
      color_base_text: brand.colors.text,
      color_base_accent_1: brand.colors.primary,
      color_base_accent_2: brand.colors.secondary,
    };
    Object.entries(colorMap).forEach(([key, value]) => {
      if (key in target) target[key] = value;
    });

    // Font (if theme has font settings)
    const fontKey = Object.keys(target).find(k => k.includes('font') && k.includes('body'));
    if (fontKey && brand.font) target[fontKey] = brand.font;

    return JSON.stringify(s, null, 2);
  } catch {
    return settingsJson;
  }
}

// ── Shopify upload ────────────────────────────────────────────────────────────

async function uploadAsset(
  shop: string, token: string, themeId: number,
  key: string, content: Buffer, isText: boolean
): Promise<boolean> {
  const body = isText
    ? { asset: { key, value: content.toString('utf-8') } }
    : { asset: { key, attachment: content.toString('base64') } };

  const res = await fetch(`https://${shop}/admin/api/2024-01/themes/${themeId}/assets.json`, {
    method: 'PUT',
    headers: { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const err = await res.text();
    console.error(`Asset upload failed [${key}]:`, err.slice(0, 200));
  }
  return res.ok;
}

async function sleep(ms: number) { return new Promise(r => setTimeout(r, ms)); }

// ── Main route ────────────────────────────────────────────────────────────────

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { themeFile, niche, description, storeId } = await req.json() as {
    themeFile: string; niche: string; description: string; storeId: number;
  };

  if (!themeFile) return NextResponse.json({ error: 'No theme file selected' }, { status: 400 });
  if (!niche && !description) return NextResponse.json({ error: 'Niche or description required' }, { status: 400 });

  const store = getStore(storeId);
  if (!store) return NextResponse.json({ error: 'Store not found' }, { status: 400 });

  const settings = getSettings();
  const geminiKey = settings['gemini_api_key'];
  const pexelsKey = settings['pexels_api_key'];

  if (!geminiKey) return NextResponse.json({ error: 'Gemini API key not configured in Settings.' }, { status: 400 });

  try {
    // 1. Load ZIP and extract sections
    const zipBuffer = await readFile(join(THEMES_DIR, themeFile));
    const zip = await JSZip.loadAsync(zipBuffer);
    const rootPrefix = detectRootPrefix(zip);
    const sections = await extractSections(zip, rootPrefix);
    const sectionNames = sections.map(s => s.name);

    // 2. Brand strategy (single AI call — full brand plan)
    const brand = await getBrandStrategy(geminiKey, niche || 'general', description, sectionNames);

    // 3. Fetch images from Pexels (skip if no key)
    let images: { filename: string; buffer: Buffer }[] = [];
    if (pexelsKey && brand.imageSearchTerms?.length) {
      images = await fetchPexelsImages(pexelsKey, brand.imageSearchTerms, 8);
    }
    const imageFilenames = images.map(i => i.filename);

    // 4. Rewrite section schemas (batches of 4 concurrent)
    const rewrittenSections = new Map<string, string>();
    const imageIndex = { current: 0 };
    const CONCURRENCY = 4;

    for (let i = 0; i < sections.length; i += CONCURRENCY) {
      const batch = sections.slice(i, i + CONCURRENCY);
      const results = await Promise.all(
        batch.map(s => rewriteSectionSchema(geminiKey, s, brand, imageFilenames, imageIndex))
      );
      batch.forEach((s, idx) => rewrittenSections.set(s.zipPath, results[idx]));
    }

    // 5. Read and modify settings_data.json
    let settingsContent = '{}';
    let settingsZipPath = '';
    zip.forEach(path => { if (path.endsWith('config/settings_data.json')) settingsZipPath = path; });
    if (settingsZipPath) settingsContent = await zip.file(settingsZipPath)!.async('string');
    const modifiedSettings = applyBrandToSettings(settingsContent, brand);

    // 6. Create draft theme in Shopify
    const themeName = `${brand.storeName} — AI`;
    const createRes = await fetch(`https://${store.shop_domain}/admin/api/2024-01/themes.json`, {
      method: 'POST',
      headers: { 'X-Shopify-Access-Token': store.access_token, 'Content-Type': 'application/json' },
      body: JSON.stringify({ theme: { name: themeName, role: 'unpublished' } }),
    });
    if (!createRes.ok) {
      const err = await createRes.text();
      return NextResponse.json({ error: `Shopify theme creation failed: ${err.slice(0, 300)}` }, { status: 500 });
    }
    const { theme } = await createRes.json() as { theme: { id: number; name: string } };

    // 7. Collect all files to upload
    const uploads: { key: string; content: Buffer; isText: boolean }[] = [];
    const filePromises: Promise<void>[] = [];

    zip.forEach((relativePath, file) => {
      if (file.dir) return;
      const shopifyKey = rootPrefix ? relativePath.slice(rootPrefix.length) : relativePath;
      if (!shopifyKey || !VALID_PREFIXES.some(p => shopifyKey.startsWith(p))) return;

      const ext = shopifyKey.includes('.') ? '.' + shopifyKey.split('.').pop()!.toLowerCase() : '';
      const isText = TEXT_EXTS.has(ext);

      filePromises.push(
        file.async('nodebuffer').then(buf => {
          let content = buf;
          if (rewrittenSections.has(relativePath)) {
            content = Buffer.from(rewrittenSections.get(relativePath)!, 'utf-8');
          } else if (shopifyKey === 'config/settings_data.json') {
            content = Buffer.from(modifiedSettings, 'utf-8');
          }
          uploads.push({ key: shopifyKey, content, isText });
        })
      );
    });

    await Promise.all(filePromises);

    // Add Pexels images to assets
    for (const img of images) {
      uploads.push({ key: `assets/${img.filename}`, content: img.buffer, isText: false });
    }

    // 8. Upload in batches of 3
    const BATCH = 3;
    for (let i = 0; i < uploads.length; i += BATCH) {
      const batch = uploads.slice(i, i + BATCH);
      await Promise.all(batch.map(f =>
        uploadAsset(store.shop_domain, store.access_token, theme.id, f.key, f.content, f.isText)
      ));
      if (i + BATCH < uploads.length) await sleep(400);
    }

    return NextResponse.json({
      ok: true,
      themeId: theme.id,
      themeName,
      themeEditorUrl: `https://${store.shop_domain}/admin/themes/${theme.id}/editor`,
      filesUploaded: uploads.length,
      sectionsRewritten: rewrittenSections.size,
      imagesAdded: images.length,
      brand,
    });

  } catch (e) {
    return NextResponse.json({ error: e instanceof Error ? e.message : String(e) }, { status: 500 });
  }
}
