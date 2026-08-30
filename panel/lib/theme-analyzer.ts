import JSZip from 'jszip';
import { readFile } from 'fs/promises';

// ── Types ─────────────────────────────────────────────────────────────────────

export interface SpecField {
  class: 'shopify' | 'copy' | 'brand' | 'factual';
  maxChars?: number;
  required?: boolean;
  mustBeEmpty?: boolean;
  factual?: boolean;
  factualIf?: string[];
  enum?: string[];
  type?: string;
  note?: string;
  constraint?: string;
  format?: string;
  default?: unknown;
  fallback?: string;
  generationForbidden?: boolean;
}

export interface SpecBlock {
  min?: number;
  max?: number;
  recommended?: number;
  constraint?: string;
  generationForbidden?: boolean;
  fields: Record<string, SpecField>;
}

export interface SpecSection {
  file: string;
  editorName: string;
  placement?: string;
  copyFields?: number;
  omitIf?: string;
  allFieldsFactual?: boolean;
  riskNote?: string;
  criticalNote?: string;
  settings?: Record<string, SpecField>;
  blocks?: Record<string, SpecBlock>;
}

export interface TemplateSpec {
  specVersion: string;
  description: string;
  fieldClasses: Record<string, unknown>;
  deployOrder: unknown[];
  publishGates: { id: string; rule: string; reason?: string }[];
  sections: Record<string, SpecSection>;
  knownGaps?: string[];
}

export interface DeltaFile {
  shopifyKey: string;
  content: string;
  isBinary?: boolean; // true → content is base64, send as `attachment`
}

export interface ThemeManifest {
  specVersion: string;
  sections: string[];         // section keys from spec
  deltaFiles: string[];       // shopify file keys to upsert
  sectionOrder: {             // from templates/index.json
    index: string[];
    product: string[];
  };
  dawnVersion: string | null;
  crossCheckErrors: string[];
}

// ── Main export ───────────────────────────────────────────────────────────────

// Per-field metadata used by the pre-upload validator in copy-agent.ts
export interface SchemaFieldMeta {
  type: string;
  min?: number;
  max?: number;
  step?: number;
  options?: string[]; // valid values for 'select' type
}

export interface AnalyzeResult {
  manifest: ThemeManifest;
  deltaFiles: DeltaFile[];
  spec: TemplateSpec;
  // sectionType → Set of fieldIds whose Shopify schema type is "richtext" or "inline_richtext"
  richtextFields: Map<string, Set<string>>;
  // sectionType → fieldId → SchemaFieldMeta — used to validate values before upload
  schemaFieldTypes: Map<string, Map<string, SchemaFieldMeta>>;
}

export async function analyzeThemeZip(zipPath: string): Promise<AnalyzeResult> {
  const buf = await readFile(zipPath);
  const zip = await JSZip.loadAsync(buf);

  const rootPrefix = detectRootPrefix(zip);
  const resolve = (key: string) => rootPrefix + key;

  // 1. Parse template-spec.json
  const specFile = zip.file(resolve('assets/template-spec.json'));
  if (!specFile) throw new Error('Missing assets/template-spec.json — theme is not a valid Store Builder master');
  const spec = JSON.parse(await specFile.async('string')) as TemplateSpec;

  // 2. Cross-check sections + fields
  const crossCheckErrors: string[] = [];
  const deltaFileKeys = new Set<string>();
  const richtextFields = new Map<string, Set<string>>();
  const schemaFieldTypes = new Map<string, Map<string, SchemaFieldMeta>>();

  const RICHTEXT_TYPES = new Set(['richtext', 'inline_richtext']);

  for (const [sectionKey, sectionSpec] of Object.entries(spec.sections)) {
    const sectionFile = sectionSpec.file; // e.g. "sections/custom-header.liquid"
    deltaFileKeys.add(sectionFile);

    const liquidFile = zip.file(resolve(sectionFile));
    if (!liquidFile) {
      crossCheckErrors.push(`Section "${sectionKey}": file "${sectionFile}" not found in ZIP`);
      continue;
    }

    const liquid = await liquidFile.async('string');
    const schema = extractSchema(liquid);
    if (!schema) {
      if (sectionKey !== 'custom-wave-divider') {
        crossCheckErrors.push(`Section "${sectionKey}": no {% schema %} block found`);
      }
      continue;
    }

    // Collect richtext field IDs and full field type metadata from the actual Shopify schema
    const rt = new Set<string>();
    const fieldTypes = new Map<string, SchemaFieldMeta>();

    // Block settings use a composite key "blockType:fieldId" so two block types
    // with the same field name but different Shopify types (e.g. logo→text:text
    // vs promo→text:richtext) don't collide in the same section map.
    const extractFieldMeta = (s: LiquidSetting, blockType?: string) => {
      if (!s.id || !s.type) return;
      const key = blockType ? `${blockType}:${s.id}` : s.id;
      if (RICHTEXT_TYPES.has(s.type)) rt.add(key);
      const meta: SchemaFieldMeta = { type: s.type };
      if (s.min !== undefined) meta.min = s.min;
      if (s.max !== undefined) meta.max = s.max;
      if (s.step !== undefined) meta.step = s.step;
      if (s.options?.length) {
        meta.options = s.options.map(o =>
          typeof o === 'string' ? o : o.value
        );
      }
      fieldTypes.set(key, meta);
    };

    for (const s of schema.settings ?? []) extractFieldMeta(s);
    for (const block of schema.blocks ?? []) {
      for (const s of block.settings ?? []) extractFieldMeta(s, block.type ?? '__block__');
    }

    if (rt.size > 0) richtextFields.set(sectionKey, rt);
    if (fieldTypes.size > 0) schemaFieldTypes.set(sectionKey, fieldTypes);

    // Cross-check settings fields
    if (sectionSpec.settings) {
      for (const [fieldId, fieldSpec] of Object.entries(sectionSpec.settings)) {
        if (fieldSpec.class === 'shopify' && fieldSpec.mustBeEmpty) continue;
        if (!schemaHasSetting(schema, fieldId)) {
          crossCheckErrors.push(`Section "${sectionKey}", setting "${fieldId}": not found in {% schema %}`);
        }
      }
    }

    // Cross-check block fields
    if (sectionSpec.blocks) {
      for (const [blockType, blockSpec] of Object.entries(sectionSpec.blocks)) {
        for (const [fieldId] of Object.entries(blockSpec.fields)) {
          const field = blockSpec.fields[fieldId];
          if (field.class === 'shopify' && field.mustBeEmpty) continue;
          if (!schemaHasBlockField(schema, blockType, fieldId)) {
            crossCheckErrors.push(`Section "${sectionKey}", block "${blockType}", field "${fieldId}": not found in {% schema %}`);
          }
        }
      }
    }
  }

  // 3. Add template JSONs to delta files
  const templateKeys = ['templates/index.json', 'templates/product.json'];
  for (const key of templateKeys) {
    if (zip.file(resolve(key))) deltaFileKeys.add(key);
  }

  // Add template-spec.json itself
  deltaFileKeys.add('assets/template-spec.json');

  // Add group JSONs and global settings if they exist in the ZIP.
  // config/header-group.json is a phantom — the real path is sections/header-group.json.
  if (zip.file(resolve('sections/header-group.json'))) deltaFileKeys.add('sections/header-group.json');
  if (zip.file(resolve('sections/footer-group.json'))) deltaFileKeys.add('sections/footer-group.json');
  if (zip.file(resolve('config/settings_data.json'))) deltaFileKeys.add('config/settings_data.json');

  // 4. Read section order from template JSONs
  const sectionOrder = { index: [] as string[], product: [] as string[] };
  for (const key of templateKeys) {
    const file = zip.file(resolve(key));
    if (!file) continue;
    try {
      const parsed = JSON.parse(await file.async('string')) as {
        order?: string[];
        sections?: Record<string, { type: string }>;
      };
      const page = key.includes('index') ? 'index' : 'product';
      sectionOrder[page] = parsed.order ?? [];
    } catch { /* ignore malformed template JSON */ }
  }

  // 5. Detect Dawn version from package.json or release notes
  let dawnVersion: string | null = null;
  const pkgFile = zip.file(resolve('package.json'));
  if (pkgFile) {
    try {
      const pkg = JSON.parse(await pkgFile.async('string')) as { version?: string };
      dawnVersion = pkg.version ?? null;
    } catch { /* ignore */ }
  }

  // 6. Extract delta file contents
  const deltaFiles: DeltaFile[] = [];
  for (const key of deltaFileKeys) {
    const file = zip.file(resolve(key));
    if (!file) continue;
    const content = await file.async('string');
    deltaFiles.push({ shopifyKey: key, content });
  }

  const manifest: ThemeManifest = {
    specVersion: spec.specVersion,
    sections: Object.keys(spec.sections),
    deltaFiles: [...deltaFileKeys],
    sectionOrder,
    dawnVersion,
    crossCheckErrors,
  };

  return { manifest, deltaFiles, spec, richtextFields, schemaFieldTypes };
}

// ── Full ZIP extraction (for direct import — no delta filtering) ──────────────

const THEME_DIRS = ['assets/', 'config/', 'layout/', 'locales/', 'sections/', 'snippets/', 'templates/'];
const BINARY_EXTS = new Set(['.png', '.jpg', '.jpeg', '.gif', '.ico', '.woff', '.woff2', '.ttf', '.eot', '.otf']);

// onlyKeys: if provided, only extract files whose shopifyKey is in this list
export async function extractAllZipFiles(zipPath: string, onlyKeys?: string[]): Promise<DeltaFile[]> {
  const buf = await readFile(zipPath);
  const zip = await JSZip.loadAsync(buf);
  const rootPrefix = detectRootPrefix(zip);
  const filterSet = onlyKeys ? new Set(onlyKeys) : null;

  const files: DeltaFile[] = [];

  for (const [zipPath, file] of Object.entries(zip.files)) {
    if (file.dir) continue;

    const key = rootPrefix ? zipPath.slice(rootPrefix.length) : zipPath;
    if (!key) continue;
    if (!THEME_DIRS.some(d => key.startsWith(d))) continue;
    if (filterSet && !filterSet.has(key)) continue;

    const ext = '.' + key.split('.').pop()!.toLowerCase();
    const isBinary = BINARY_EXTS.has(ext);

    if (isBinary) {
      const arrBuf = await file.async('arraybuffer');
      const b64 = Buffer.from(arrBuf).toString('base64');
      files.push({ shopifyKey: key, content: b64, isBinary: true });
    } else {
      try {
        const content = await file.async('string');
        files.push({ shopifyKey: key, content });
      } catch {
        // Skip unreadable entries
      }
    }
  }

  return files;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function detectRootPrefix(zip: JSZip): string {
  const VALID = ['assets/', 'config/', 'layout/', 'locales/', 'sections/', 'snippets/', 'templates/'];
  const entries = Object.keys(zip.files);
  const hasDirectRoot = entries.some(p => VALID.some(v => p.startsWith(v)));
  if (hasDirectRoot) return '';
  const topFolders = new Set(entries.map(p => p.split('/')[0]).filter(Boolean));
  if (topFolders.size === 1) return [...topFolders][0] + '/';
  return '';
}

// Shopify setting descriptor — only the fields we need for validation
interface LiquidSetting {
  id?: string;
  type?: string;
  min?: number;
  max?: number;
  step?: number;
  // options can be { value, label }[] (standard) or string[] (rare)
  options?: ({ value: string; label: string } | string)[];
}

interface LiquidSchema {
  settings?: LiquidSetting[];
  blocks?: { type?: string; settings?: LiquidSetting[] }[];
}

function extractSchema(liquid: string): LiquidSchema | null {
  const match = liquid.match(/\{%-?\s*schema\s*-?%\}([\s\S]*?)\{%-?\s*endschema\s*-?%\}/i);
  if (!match) return null;
  try { return JSON.parse(match[1]) as LiquidSchema; } catch { return null; }
}

function schemaHasSetting(schema: LiquidSchema, id: string): boolean {
  return (schema.settings ?? []).some(s => s.id === id);
}

function schemaHasBlockField(schema: LiquidSchema, blockType: string, fieldId: string): boolean {
  const block = (schema.blocks ?? []).find(b => b.type === blockType || b.type === '*');
  if (!block) return true; // can't verify dynamic blocks — allow
  return (block.settings ?? []).some(s => s.id === fieldId);
}
