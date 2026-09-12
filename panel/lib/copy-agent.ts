import Anthropic from '@anthropic-ai/sdk';
import type { TemplateSpec, SchemaFieldMeta } from './theme-analyzer';
import { COLOR_ROLE_MAP, resolveMapping, type PaletteRoles } from './palette';
import { execute } from './db';
async function getClaudeApiKey(): Promise<string> {
  const rows = (await execute('SELECT key, value FROM settings')).rows as unknown as { key: string; value: string }[];
  const settings = Object.fromEntries(rows.map(r => [r.key, r.value]));
  const key = settings['claude_api_key'];
  if (!key) throw new Error('Claude API key not configured — add it in Settings');
  return key;
}

// ── Template JSON types ───────────────────────────────────────────────────────

export interface ParsedTemplate {
  sections: Record<string, {
    type: string;
    settings?: Record<string, unknown>;
    blocks?: Record<string, { type: string; settings?: Record<string, unknown> }>;
    block_order?: string[];
  }>;
  order?: string[];
}

// Strip JS-style comments (/* */ and //) from a JSON string without mangling
// URLs (https://...) or other // sequences inside quoted string values.
// Naive regex-based strippers break at line 33 when "https://foo" loses its
// closing quote and the next line's newline becomes a bad control character.
function stripJsonComments(raw: string): string {
  let out = '';
  let i = 0;
  while (i < raw.length) {
    // Inside a JSON string — copy verbatim, honour escape sequences
    if (raw[i] === '"') {
      out += raw[i++];
      while (i < raw.length) {
        const ch = raw[i];
        if (ch === '\\') { out += raw[i++]; if (i < raw.length) out += raw[i++]; continue; }
        out += raw[i++];
        if (ch === '"') break; // end of string
      }
      continue;
    }
    // Block comment /* ... */
    if (raw[i] === '/' && raw[i + 1] === '*') {
      i += 2;
      while (i < raw.length && !(raw[i] === '*' && raw[i + 1] === '/')) i++;
      i += 2; // skip the closing */
      continue;
    }
    // Line comment // ...
    if (raw[i] === '/' && raw[i + 1] === '/') {
      while (i < raw.length && raw[i] !== '\n') i++;
      continue;
    }
    out += raw[i++];
  }
  return out;
}

export function parseTemplateJson(raw: string): ParsedTemplate {
  return JSON.parse(stripJsonComments(raw)) as ParsedTemplate;
}

// Inject copy results into a parsed template in-place.
// richtextFields: sectionType → Set<fieldId> sourced from the Shopify schema
// in each .liquid file — the authoritative type reference.
// Falls back to checking the existing value format when the map doesn't cover a field.
export function injectCopyIntoTemplate(
  template: ParsedTemplate,
  results: SectionCopyResult[],
  richtextFields?: Map<string, Set<string>>,
): void {
  const BLOCK = /^<(p|ul|ol|h[1-6]|blockquote)\b/i;
  const wrap = (v: string) => BLOCK.test(v.trim()) ? v : `<p>${v}</p>`;

  // Read type from the Liquid schema via richtextFields — never guess from the
  // existing value. Block fields use "blockType:fieldId" composite keys so two
  // block types sharing a field name but with different Shopify types don't collide.
  const needsWrap = (sectionType: string, fieldId: string, blockType?: string): boolean => {
    const key = blockType ? `${blockType}:${fieldId}` : fieldId;
    return richtextFields?.get(sectionType)?.has(key) ?? false;
  };

  const byType = new Map(results.map(r => [r.sectionType, r]));
  for (const section of Object.values(template.sections)) {
    const result = byType.get(section.type);
    if (!result) continue;
    section.settings ??= {};
    for (const [k, v] of Object.entries(result.settings)) {
      if (!v) continue;
      section.settings[k] = needsWrap(section.type, k) ? wrap(v) : v;
    }
    for (const [blockId, copy] of Object.entries(result.blockCopy)) {
      const block = section.blocks?.[blockId];
      if (!block) continue;
      block.settings ??= {};
      for (const [k, v] of Object.entries(copy)) {
        if (!v) continue;
        block.settings[k] = needsWrap(section.type, k, block.type) ? wrap(v) : v;
      }
    }
  }
}

// ── Fix 0: Strip copy/brand/factual field values from template JSON sections ──
// Clears all spec-defined non-shopify fields so the master theme's hardcoded
// content doesn't bleed into the build. Color settings are kept — palette will
// overwrite them in applyPaletteToTemplateSections.
export function stripTemplateSections(template: ParsedTemplate, spec: TemplateSpec): void {
  for (const section of Object.values(template.sections)) {
    const sectionSpec = spec.sections[section.type];
    if (!sectionSpec) continue; // non-custom section (Dawn stock) — leave untouched

    if (section.settings && sectionSpec.settings) {
      for (const fieldId of Object.keys(section.settings)) {
        const fieldSpec = sectionSpec.settings[fieldId];
        if (fieldSpec && (['copy', 'brand', 'factual'] as string[]).includes(fieldSpec.class)) {
          delete section.settings[fieldId];
        }
      }
    }

    if (section.blocks && sectionSpec.blocks) {
      for (const block of Object.values(section.blocks)) {
        const blockSpec = sectionSpec.blocks[block.type];
        if (!block.settings || !blockSpec) continue;
        for (const fieldId of Object.keys(block.settings)) {
          const fieldSpec = blockSpec.fields[fieldId];
          if (fieldSpec && (['copy', 'brand', 'factual'] as string[]).includes(fieldSpec.class)) {
            delete block.settings[fieldId];
          }
        }
      }
    }
  }
}

// ── Write palette colors into template JSON section settings ──────────────────
// Shopify reads explicit section settings from template JSON — these always
// override schema defaults in .liquid files. Without this step palette colors
// only touch schema defaults and the rendered store keeps the master's colors.
// Uses the per-section-type nested COLOR_ROLE_MAP; stock Dawn sections (not in
// the map) are left completely untouched.
export function applyPaletteToTemplateSections(template: ParsedTemplate, roles: PaletteRoles): void {
  for (const section of Object.values(template.sections)) {
    const sectionMap = COLOR_ROLE_MAP[section.type];
    if (!sectionMap) continue; // stock Dawn section — leave untouched

    // Iterate the MAP entries (not just existing settings keys) so that hardcoded
    // master values in the template JSON get overwritten and any missing keys are
    // added — template JSON always wins over Liquid schema defaults on Shopify.
    section.settings ??= {};
    for (const [id, mapping] of Object.entries(sectionMap)) {
      const value = resolveMapping(mapping, roles);
      if (value) section.settings[id] = value;
    }

    // Blocks: only update fields the block already has (block-level colour fields
    // share names with section fields in the sectionMap).
    if (section.blocks) {
      for (const block of Object.values(section.blocks)) {
        if (!block.settings) continue;
        for (const id of Object.keys(block.settings)) {
          const mapping = sectionMap[id];
          if (!mapping) continue;
          const value = resolveMapping(mapping, roles);
          if (value) block.settings[id] = value;
        }
      }
    }
  }
}

// ── Fix 1: Richtext safety repair — wrap bare strings in <p> before upload ───
// Last-chance scan after copy injection. Any richtext field with a bare string
// value would cause a Shopify 422 on upload. Returns true if any values changed.
export function repairRichtextFields(
  template: ParsedTemplate,
  richtextFields: Map<string, Set<string>>,
): boolean {
  const BLOCK = /^<(p|ul|ol|h[1-6]|blockquote)\b/i;
  let repaired = false;
  for (const section of Object.values(template.sections)) {
    const rtFields = richtextFields.get(section.type);
    if (!rtFields) continue;
    if (section.settings) {
      for (const [id, val] of Object.entries(section.settings)) {
        if (!rtFields.has(id)) continue;
        if (typeof val === 'string' && val && !BLOCK.test(val.trim())) {
          section.settings[id] = `<p>${val}</p>`;
          repaired = true;
        }
      }
    }
    if (section.blocks) {
      for (const block of Object.values(section.blocks)) {
        if (!block.settings) continue;
        for (const [id, val] of Object.entries(block.settings)) {
          // Composite key matches the extractor in theme-analyzer.ts
          if (!rtFields.has(`${block.type}:${id}`)) continue;
          if (typeof val === 'string' && val && !BLOCK.test(val.trim())) {
            block.settings[id] = `<p>${val}</p>`;
            repaired = true;
          }
        }
      }
    }
  }
  return repaired;
}

// ── Pre-upload schema type validator ─────────────────────────────────────────
// Validates every setting value against its Shopify schema type and REMOVES any
// value that would cause a Shopify 422. An omitted value falls back to the
// schema default, which is always valid. A wrong-typed value kills the whole file.
//
// Types that always get omitted (can't be set programmatically):
//   image_picker, video, file_reference, product_reference, collection_reference,
//   blog_reference, page_reference, metaobject_reference, font_picker
//   (these require shopify:// refs we don't have unless already in the master)

export function validateTemplateSettings(
  template: ParsedTemplate,
  schemaFieldTypes: Map<string, Map<string, SchemaFieldMeta>>,
): number {
  let removed = 0;

  for (const section of Object.values(template.sections)) {
    const fieldTypes = schemaFieldTypes.get(section.type);
    if (!fieldTypes) continue; // not a custom section — don't touch it

    if (section.settings) {
      for (const [id, val] of Object.entries(section.settings)) {
        const meta = fieldTypes.get(id);
        if (!meta) continue;
        if (!isValidShopifyValue(val, meta)) {
          delete section.settings[id];
          removed++;
        }
      }
    }

    if (section.blocks) {
      for (const block of Object.values(section.blocks)) {
        if (!block.settings) continue;
        for (const [id, val] of Object.entries(block.settings)) {
          // Block fields are keyed as "blockType:fieldId" in schemaFieldTypes
          const meta = fieldTypes.get(`${block.type}:${id}`) ?? fieldTypes.get(id);
          if (!meta) continue;
          if (!isValidShopifyValue(val, meta)) {
            delete block.settings[id];
            removed++;
          }
        }
      }
    }
  }

  return removed;
}

const BLOCK_TAG = /^<(p|ul|ol|h[1-6]|blockquote)\b/i;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
const VALID_URL_PREFIX = /^(https?:\/\/|shopify:\/\/|\/)/;
// Reference types we can never set programmatically — omit unconditionally
const OMIT_ALWAYS = new Set([
  'image_picker', 'video', 'file_reference',
  'product_reference', 'collection_reference', 'blog_reference',
  'page_reference', 'metaobject_reference', 'font_picker',
]);

function isValidShopifyValue(val: unknown, meta: SchemaFieldMeta): boolean {
  if (OMIT_ALWAYS.has(meta.type)) return false;

  switch (meta.type) {
    case 'color':
      return typeof val === 'string' && HEX_COLOR.test(val);

    case 'url':
      if (typeof val !== 'string' || !val) return false;
      return VALID_URL_PREFIX.test(val);

    case 'range': {
      const n = typeof val === 'number' ? val : Number(val);
      if (!isFinite(n)) return false;
      if (typeof val === 'string') return false; // Shopify requires numeric JSON value
      if (meta.min !== undefined && n < meta.min) return false;
      if (meta.max !== undefined && n > meta.max) return false;
      if (meta.step !== undefined && meta.step > 0) {
        const base = meta.min ?? 0;
        const steps = Math.round((n - base) / meta.step);
        if (Math.abs(steps * meta.step + base - n) > 1e-9) return false;
      }
      return true;
    }

    case 'select':
      if (!meta.options?.length) return typeof val === 'string';
      return typeof val === 'string' && meta.options.includes(val);

    case 'checkbox':
      return typeof val === 'boolean';

    case 'richtext':
    case 'inline_richtext':
      return typeof val === 'string' && BLOCK_TAG.test(val.trim());

    case 'text':
    case 'textarea':
      // Shopify renders text/textarea verbatim — HTML tags would appear as literal characters.
      return typeof val === 'string' && !/</.test(val);

    case 'html':
    case 'number':
      return typeof val === 'string' || typeof val === 'number';

    default:
      // Unknown or new Shopify type — allow rather than silently break
      return true;
  }
}

// ── Product context ───────────────────────────────────────────────────────────

export interface CopyProduct {
  title: string;
  description: string;
  price: string;
  vendor?: string;
  productType?: string;
  imageCount: number;
  variantCount: number;
}

export function toProductContext(raw: {
  title: string;
  body_html?: string;
  vendor?: string;
  product_type?: string;
  images: { src: string }[];
  variants: { price: string }[];
}): CopyProduct {
  return {
    title: raw.title,
    description: raw.body_html
      ? raw.body_html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 800)
      : '',
    price: raw.variants[0]?.price ?? '0.00',
    vendor: raw.vendor || undefined,
    productType: raw.product_type || undefined,
    imageCount: raw.images.length,
    variantCount: raw.variants.length,
  };
}

// ── Result type ───────────────────────────────────────────────────────────────

export interface SectionCopyResult {
  sectionType: string;                             // = spec key = template "type" field
  settings: Record<string, string>;               // copy settings to overwrite
  blockCopy: Record<string, Record<string, string>>; // blockId → { fieldId: value }
}

export interface CopyGenerationFailure {
  sectionType: string;
  part: string;
  message: string;
}

export interface CopyGenerationOutcome {
  results: SectionCopyResult[];
  failures: CopyGenerationFailure[];
}

// ── Main entry point ──────────────────────────────────────────────────────────

export async function generateAllCopy(
  product: CopyProduct,
  spec: TemplateSpec,
  templates: ParsedTemplate[],
): Promise<CopyGenerationOutcome> {
  const client = new Anthropic({ apiKey: await getClaudeApiKey() });
  const results: SectionCopyResult[] = [];
  const failures: CopyGenerationFailure[] = [];

  // sectionType → blockType → [blockId, ...] (ordered from template JSONs)
  const blockMap = buildBlockMap(templates);

  for (const [sectionKey, sectionSpec] of Object.entries(spec.sections)) {
    if (sectionSpec.allFieldsFactual) continue;

    const settingFields: FieldSpec[] = Object.entries(sectionSpec.settings ?? {})
      .filter(([, f]) => f.class === 'copy' && !f.generationForbidden && !f.enum)
      .map(([id, f]) => ({ id, maxChars: f.maxChars, type: f.type, format: f.format, note: f.note, constraint: f.constraint, requiresSourcing: f.factual === true }));

    const blockSpecs: BlockSpec[] = Object.entries(sectionSpec.blocks ?? {}).flatMap(([blockType, blockSpec]) => {
      const fields: FieldSpec[] = Object.entries(blockSpec.fields)
        .filter(([, f]) => f.class === 'copy' && !f.generationForbidden && !f.enum)
        .map(([id, f]) => ({ id, maxChars: f.maxChars, type: f.type, format: f.format, note: f.note, requiresSourcing: f.factual === true }));
      const blockIds = blockMap.get(sectionKey)?.[blockType] ?? [];
      return fields.length > 0 && blockIds.length > 0
        ? [{ blockType, fields, blockIds }]
        : [];
    });

    if (settingFields.length === 0 && blockSpecs.length === 0) continue;

    const outputCells = settingFields.length + blockSpecs.reduce(
      (sum, block) => sum + block.fields.length * block.blockIds.length,
      0,
    );

    // Product Hero previously requested 57 strings in one 2,048-token
    // response. Claude hit max_tokens, returned truncated JSON, and the whole
    // section was silently discarded. Split large sections into independently
    // retryable settings/block calls.
    const parts: { name: string; settings: FieldSpec[]; blocks: BlockSpec[] }[] =
      outputCells > 24
        ? [
            ...(settingFields.length ? [{ name: 'settings', settings: settingFields, blocks: [] }] : []),
            ...blockSpecs.map(block => ({
              name: `blocks:${block.blockType}`,
              settings: [],
              blocks: [block],
            })),
          ]
        : [{ name: 'section', settings: settingFields, blocks: blockSpecs }];

    const merged: SectionCopyResult = { sectionType: sectionKey, settings: {}, blockCopy: {} };
    for (const part of parts) {
      try {
        const result = await callCopyAgentWithRetry(
          client, product,
          sectionKey, sectionSpec.editorName, sectionSpec.placement,
          part.settings, part.blocks,
        );
        Object.assign(merged.settings, result.settings);
        Object.assign(merged.blockCopy, result.blockCopy);
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        console.error(`[copy-agent] ${sectionKey}/${part.name}:`, message);
        failures.push({ sectionType: sectionKey, part: part.name, message });
      }
    }
    results.push(merged);
  }

  return { results, failures };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

interface FieldSpec {
  id: string;
  maxChars?: number;
  type?: string;
  format?: string;
  note?: string;
  constraint?: string;
  requiresSourcing?: boolean; // value must be derived from product data, not invented
}
interface BlockSpec { blockType: string; fields: FieldSpec[]; blockIds: string[] }

// Shopify richtext fields must have block-level top nodes.
// If the value is plain text or starts with an inline tag, wrap it in <p>.
const BLOCK_START = /^<(p|ul|ol|h[1-6]|blockquote)\b/i;
function wrapRichtext(val: string): string {
  return BLOCK_START.test(val.trim()) ? val : `<p>${val}</p>`;
}
function isRichtextField(f: FieldSpec): boolean {
  return f.type === 'richtext' || f.type === 'html' || f.format === 'richtext';
}

function buildBlockMap(templates: ParsedTemplate[]): Map<string, Record<string, string[]>> {
  const map = new Map<string, Record<string, string[]>>();
  for (const tmpl of templates) {
    for (const section of Object.values(tmpl.sections)) {
      if (!section.blocks) continue;
      const byType = map.get(section.type) ?? {};
      const order = section.block_order ?? Object.keys(section.blocks);
      for (const blockId of order) {
        const block = section.blocks[blockId];
        if (!block) continue;
        const arr = byType[block.type] ?? [];
        if (!arr.includes(blockId)) arr.push(blockId);
        byType[block.type] = arr;
      }
      map.set(section.type, byType);
    }
  }
  return map;
}

async function callCopyAgent(
  client: Anthropic,
  product: CopyProduct,
  sectionType: string,
  editorName: string,
  placement: string | undefined,
  settingFields: FieldSpec[],
  blockSpecs: BlockSpec[],
  maxTokens: number,
): Promise<SectionCopyResult> {
  const productLines = [
    `Title: ${product.title}`,
    product.vendor ? `Brand: ${product.vendor}` : null,
    product.productType ? `Category: ${product.productType}` : null,
    `Price: $${product.price}`,
    `${product.variantCount} variant(s), ${product.imageCount} product image(s)`,
    product.description ? `Description: ${product.description}` : null,
  ].filter(Boolean).join('\n');

  const settingLines = settingFields
    .map(f => `"${f.id}" (${f.type ?? 'text'}${f.maxChars ? `, max ${f.maxChars} chars` : ''})${f.requiresSourcing ? ' [SOURCED]' : ''}${f.note ? ` — ${f.note}` : ''}${f.constraint ? ` [${f.constraint}]` : ''}`)
    .join('\n');

  const blockLines = blockSpecs
    .map(bs => {
      const fieldLines = bs.fields
        .map(f => `  "${f.id}" (${f.type ?? 'text'}${f.maxChars ? `, max ${f.maxChars} chars` : ''})${f.requiresSourcing ? ' [SOURCED]' : ''}${f.note ? ` — ${f.note}` : ''}`)
        .join('\n');
      return `Block type "${bs.blockType}" × ${bs.blockIds.length}:\n${fieldLines}`;
    })
    .join('\n\n');

  // Build the expected output skeleton so the model knows exactly what shape to fill
  const skeleton: {
    settings?: Record<string, string>;
    blocks?: Record<string, Record<string, string>[]>;
  } = {};
  if (settingFields.length) {
    skeleton.settings = Object.fromEntries(settingFields.map(f => [f.id, '']));
  }
  if (blockSpecs.length) {
    skeleton.blocks = Object.fromEntries(
      blockSpecs.map(bs => [
        bs.blockType,
        Array.from({ length: bs.blockIds.length }, () =>
          Object.fromEntries(bs.fields.map(f => [f.id, '']))
        ),
      ])
    );
  }

  const prompt = [
    `Product:\n${productLines}`,
    `\nSection: ${editorName}${placement ? ` (${placement})` : ''}`,
    settingLines ? `\nSettings to fill:\n${settingLines}` : null,
    blockLines ? `\nBlocks to fill:\n${blockLines}` : null,
    `\nFill in this exact JSON structure with your copy (do not add or remove keys):\n${JSON.stringify(skeleton, null, 2)}`,
    `\nRules:`,
    `- Never exceed maxChars — trim ruthlessly`,
    `- Conversion-focused tone; no filler words`,
    `- No placeholder text ("Lorem", "Example", "Your text here", "Click here")`,
    `- CTAs: action verbs ("Shop Now", "Get Yours", "Try It", "See Details")`,
    `- richtext/html fields: use <p> tags only, no other HTML`,
    `- Each block item should have distinct, non-repetitive copy`,
    `- Fields named *_label (yes_label, no_label, them_label, etc.) are UI labels, not copy — keep them short and generic (e.g. "Yes" / "No" / "Others")`,
    `- table_caption is an accessibility label — use a brief plain description, not marketing copy`,
    `- [SOURCED] fields: extract only from the product description above; if the data isn't there, return "" — do not invent`,
  ].filter(Boolean).join('\n');

  const msg = await client.messages.create({
    model: 'claude-sonnet-5',
    max_tokens: maxTokens,
    system: 'You are a conversion-focused ecommerce copywriter. Output ONLY valid JSON — no markdown fences, no explanation, no surrounding text.',
    messages: [{ role: 'user', content: prompt }],
  });

  if (msg.stop_reason === 'max_tokens') {
    throw new Error(`Claude output was truncated at ${maxTokens} tokens`);
  }

  const rawText = msg.content
    .filter(c => c.type === 'text')
    .map(c => (c as { text: string }).text)
    .join('')
    .trim();

  let parsed: typeof skeleton;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    // Fallback: extract first JSON object from the response
    const match = rawText.match(/\{[\s\S]*\}/);
    if (!match) throw new Error(`Non-JSON response for section "${sectionType}"`);
    parsed = JSON.parse(match[0]);
  }

  // Build settings (enforce maxChars, wrap richtext in block tags)
  const settings: Record<string, string> = {};
  for (const f of settingFields) {
    const val = parsed.settings?.[f.id];
    if (typeof val === 'string' && val) {
      let v = f.maxChars ? val.slice(0, f.maxChars) : val;
      if (isRichtextField(f)) v = wrapRichtext(v);
      settings[f.id] = v;
    }
  }

  // Map generated block arrays back to template block IDs (by position)
  const blockCopy: Record<string, Record<string, string>> = {};
  for (const bs of blockSpecs) {
    const generated = parsed.blocks?.[bs.blockType] ?? [];
    bs.blockIds.forEach((blockId, i) => {
      const raw = (Array.isArray(generated) ? generated[i] : undefined) ?? {};
      const copy: Record<string, string> = {};
      for (const f of bs.fields) {
        const val = raw[f.id];
        if (typeof val === 'string' && val) {
          let v = f.maxChars ? val.slice(0, f.maxChars) : val;
          if (isRichtextField(f)) v = wrapRichtext(v);
          copy[f.id] = v;
        }
      }
      blockCopy[blockId] = copy;
    });
  }

  return { sectionType, settings, blockCopy };
}

async function callCopyAgentWithRetry(
  client: Anthropic,
  product: CopyProduct,
  sectionType: string,
  editorName: string,
  placement: string | undefined,
  settingFields: FieldSpec[],
  blockSpecs: BlockSpec[],
): Promise<SectionCopyResult> {
  let lastError: unknown;
  for (const maxTokens of [2048, 4096]) {
    try {
      return await callCopyAgent(
        client, product, sectionType, editorName, placement,
        settingFields, blockSpecs, maxTokens,
      );
    } catch (err) {
      lastError = err;
    }
  }
  throw lastError instanceof Error ? lastError : new Error(String(lastError));
}

// ── Phase 2: Block preparation for empty block-driven sections ───────────────
// Sections like reviews and FAQ rely on blocks. The master theme can ship with
// zero blocks, so prepare the required block IDs before generateAllCopy builds
// its map. The normal section copy call then fills these blocks, avoiding a
// second round of model calls and keeping the Vercel invocation comfortably
// inside its duration limit.

const BLOCK_GENERATION_DEFAULTS: Record<string, Record<string, number>> = {
  'custom-customer-reviews':   { review: 6 },
  'custom-video-testimonials': { video_card: 3 },
};

function newBlockId(): string {
  return Math.random().toString(16).slice(2, 10).padEnd(8, '0');
}

export interface BlockGenReport {
  section: string;
  blockType: string;
  generated: number;
}

export function generateBlocksForEmptySections(
  spec: TemplateSpec,
  templates: ParsedTemplate[],
): BlockGenReport[] {
  const report: BlockGenReport[] = [];

  for (const template of templates) {
    for (const section of Object.values(template.sections)) {
      const sectionSpec = spec.sections[section.type];
      if (!sectionSpec?.blocks) continue;

      for (const [blockType, blockSpec] of Object.entries(sectionSpec.blocks)) {
        if (blockSpec.generationForbidden) continue;

        const existingCount = Object.values(section.blocks ?? {})
          .filter(b => b.type === blockType).length;

        // A declared min: 0 means "Shopify permits none", not "generate
        // none". Prefer a positive recommendation/minimum, then our
        // conversion defaults for optional content such as reviews.
        const targetCount =
          (typeof blockSpec.recommended === 'number' && blockSpec.recommended > 0
            ? blockSpec.recommended : undefined) ??
          (typeof blockSpec.min === 'number' && blockSpec.min > 0
            ? blockSpec.min : undefined) ??
          BLOCK_GENERATION_DEFAULTS[section.type]?.[blockType] ??
          0;

        if (existingCount >= targetCount || targetCount === 0) continue;
        const toGenerate = targetCount - existingCount;

        const hasCopyFields = Object.values(blockSpec.fields)
          .some(f => f.class === 'copy' && !f.generationForbidden);
        if (!hasCopyFields) continue;

        section.blocks ??= {};
        section.block_order ??= Object.keys(section.blocks);

        for (let i = 0; i < toGenerate; i++) {
          let id = newBlockId();
          while (section.blocks[id]) id = newBlockId();
          section.blocks[id] = { type: blockType, settings: {} };
          section.block_order.push(id);
        }

        report.push({ section: section.type, blockType, generated: toGenerate });
      }
    }
  }

  return report;
}

// ── Brand name injection ──────────────────────────────────────────────────────
// Writes the brand name ONLY to fields on this explicit allowlist.
// Other class:"brand" fields in the spec (legal_links, desktop_columns, tag, etc.)
// are structural — they're stripped by stripTemplateSections but left empty so
// Shopify falls back to the schema default rather than receiving the brand name.

const BRAND_SECTION_FIELDS: Record<string, string[]> = {
  'custom-header':             ['logo_text'],
  'custom-comparison-table':   ['us_label'],
  'custom-video-testimonials': ['heading_accent'],
  'custom-footer':             ['copyright'],
};

// sectionType → blockType → field IDs that receive the brand name
const BRAND_BLOCK_FIELDS: Record<string, Record<string, string[]>> = {
  'custom-footer': { 'logo': ['text'] },
};

export function injectBrandName(
  template: ParsedTemplate,
  brandName: string,
  spec: TemplateSpec,
): void {
  const trimmed = brandName.trim();
  if (!trimmed) return;

  for (const section of Object.values(template.sections)) {
    const sType = section.type;
    const sectionAllowlist = BRAND_SECTION_FIELDS[sType];
    const blockAllowlist   = BRAND_BLOCK_FIELDS[sType];
    if (!sectionAllowlist && !blockAllowlist) continue;

    const sectionSpec = spec.sections[sType];

    if (sectionAllowlist) {
      section.settings ??= {};
      for (const fieldId of sectionAllowlist) {
        const fieldSpec = sectionSpec?.settings?.[fieldId];
        // Always write the bare brand name — the copyright field's Liquid template
        // adds "© {{ year }}, " itself, so writing the full string causes duplication.
        section.settings[fieldId] = fieldSpec?.maxChars ? trimmed.slice(0, fieldSpec.maxChars) : trimmed;
      }
    }

    if (blockAllowlist && section.blocks) {
      for (const block of Object.values(section.blocks)) {
        const fieldList = blockAllowlist[block.type];
        if (!fieldList?.length) continue;
        block.settings ??= {};
        for (const fieldId of fieldList) {
          const fieldSpec = sectionSpec?.blocks?.[block.type]?.fields?.[fieldId];
          block.settings[fieldId] = fieldSpec?.maxChars ? trimmed.slice(0, fieldSpec.maxChars) : trimmed;
        }
      }
    }
  }
}
