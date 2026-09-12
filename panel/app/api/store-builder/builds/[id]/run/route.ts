import { after, NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { materializeTemplateZip } from '@/lib/store-builder/theme-storage';
import { analyzeThemeZip, extractAllZipFiles } from '@/lib/theme-analyzer';
import { applyPaletteToSchema, applyWaveCouplings, checkPaletteContrast, findUnmappedColorFields, type Palette } from '@/lib/palette';
import { themeCreate, themeFilesUpsert, deleteTheme, type ThemeFileInput } from '@/lib/shopify-graphql';
import {
  generateAllCopy, generateBlocksForEmptySections, injectCopyIntoTemplate, injectBrandName,
  parseTemplateJson, toProductContext, stripTemplateSections, applyPaletteToTemplateSections,
  repairRichtextFields, validateTemplateSettings, type ParsedTemplate,
} from '@/lib/copy-agent';
import { fetchSupplierReviews, injectSupplierReviews } from '@/lib/supplier-reviews';

// Vercel Hobby caps serverless routes at 60s. The build pipeline legitimately
// needs several minutes (sequential Claude copy generation + Shopify theme
// import polling), so on Hobby it will be killed at ~60s and the build row
// stays 'running'. Upgrade the Vercel project to Pro to lift this to 300s.
export const maxDuration = 60;
export const runtime = 'nodejs';

interface BuildRow {
  id: number;
  name: string;
  shop_id: number;
  product_shopify_id: string;
  product_handle: string | null;
  product_title: string | null;
  template_id: number;
  palette_id: string;
  palette_json: string;
  brand_name: string | null;
  source_theme_shopify_id: string | null;
  status: string;
}

interface TemplateRow {
  id: number;
  zip_filename: string;
  manifest_json: string;
}

interface StoreRow {
  id: number;
  shop_domain: string;
  access_token: string;
}

async function log(buildId: number, step: string, level: 'info' | 'warn' | 'error', message: string, payload?: unknown) {
  await execute(
    `INSERT INTO store_builder_build_logs (build_id, step, level, message, payload_json)
     VALUES (?, ?, ?, ?, ?)`,
    [buildId, step, level, message, payload ? JSON.stringify(payload) : null]
  );
}

type SqlValue = string | number | null;

async function setStatus(buildId: number, status: string, extra: Record<string, SqlValue> = {}) {
  const setClauses = ['status = ?', ...Object.keys(extra).map(k => `${k} = ?`)].join(', ');
  const values: SqlValue[] = [status, ...Object.values(extra), buildId];
  await execute(`UPDATE store_builder_builds SET ${setClauses} WHERE id = ?`, values);
}

export async function POST(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const build = (await execute('SELECT * FROM store_builder_builds WHERE id = ?', [id])).rows[0] as unknown as BuildRow | undefined;
  if (!build) return NextResponse.json({ error: 'Build not found' }, { status: 404 });
  if (build.status === 'running') return NextResponse.json({ error: 'Build already running' }, { status: 409 });

  const template = (await execute('SELECT * FROM store_builder_templates WHERE id = ?', [build.template_id])).rows[0] as unknown as TemplateRow | undefined;
  if (!template) return NextResponse.json({ error: 'Template not found' }, { status: 404 });

  const store = (await execute('SELECT * FROM shopify_stores WHERE id = ?', [build.shop_id])).rows[0] as unknown as StoreRow | undefined;
  if (!store) return NextResponse.json({ error: 'Store not found' }, { status: 404 });

  await setStatus(build.id, 'running', { error: null, draft_theme_id: null, preview_url: null });
  await log(build.id, 'init', 'info', `Build "${build.name}" started`);

  // Extract panel origin so Shopify can fetch the ZIP during theme import
  const origin = req.headers.get('origin')
    ?? `${req.headers.get('x-forwarded-proto') ?? 'https'}://${req.headers.get('host')}`;

  // Register the work with Next/Vercel instead of launching an untracked
  // promise. Vercel may freeze a function as soon as its response is sent;
  // `after()` keeps the invocation alive for this build (up to maxDuration).
  after(() => runBuild(build, template, store, origin));

  return NextResponse.json({ ok: true, buildId: build.id, status: 'running' }, { status: 202 });
}

async function runBuild(build: BuildRow, template: TemplateRow, store: StoreRow, panelOrigin: string) {
  const { id: buildId } = build;
  const { shop_domain: shop, access_token: token } = store;
  const palette = JSON.parse(build.palette_json) as Palette;

  try {
    // ── Contrast gate — fail fast before any Shopify API calls ───────────────
    const contrastErrors = checkPaletteContrast(palette.roles);
    if (contrastErrors.length > 0) {
      const detail = contrastErrors.map(e => `${e.pair}: ${e.ratio}:1 (need ${e.required}:1)`).join('; ');
      throw new Error(`Palette WCAG AA contrast gate failed — ${detail}. Fix the palette colors before building.`);
    }

    // Materialize the template ZIP from the DB to a /tmp path (Vercel-safe).
    const zipPath = await materializeTemplateZip(build.template_id);

    // ── Step 1: Analyze ZIP (spec cross-check + section order for wave coupling)
    await log(buildId, 'analyze', 'info', 'Analyzing master theme ZIP…');
    const { manifest, spec, richtextFields, schemaFieldTypes } = await analyzeThemeZip(zipPath);

    for (const e of manifest.crossCheckErrors) {
      await log(buildId, 'analyze', 'warn', e);
    }
    await log(buildId, 'analyze', 'info', `${manifest.sections.length} custom sections, ${manifest.deltaFiles.length} delta files`);

    // ── Step 2: Resolve product ───────────────────────────────────────────────
    await log(buildId, 'product', 'info', `Resolving product ${build.product_shopify_id}…`);
    const productRes = await fetch(
      `https://${shop}/admin/api/2024-01/products/${build.product_shopify_id}.json?fields=id,title,handle,status,body_html,vendor,product_type,images,variants`,
      { headers: { 'X-Shopify-Access-Token': token } }
    );
    if (!productRes.ok) throw new Error(`Product fetch failed: ${productRes.status}`);
    const { product } = await productRes.json() as {
      product: {
        id: number; title: string; handle: string; status: string;
        body_html?: string; vendor?: string; product_type?: string;
        images: { src: string }[];
        variants: { id: number; price: string; sku?: string; title?: string }[];
      }
    };

    if (product.status !== 'active') throw new Error(`Product is not active (status: ${product.status})`);
    if (!product.images.length) throw new Error('Product has no images — the theme is image-led');
    if (!product.variants.length) throw new Error('Product has no variants');
    await log(buildId, 'product', 'info', `Product OK: "${product.title}", ${product.variants.length} variants, ${product.images.length} images`);

    // ── Step 3: Apply palette to custom section files (delta only) ────────────
    await log(buildId, 'palette', 'info', `Applying palette "${palette.name}" to ${manifest.deltaFiles.length} delta files…`);

    const customSectionKeys = new Set(manifest.deltaFiles.filter(k => k.startsWith('sections/')));
    const deltaFiles = await extractAllZipFiles(zipPath, manifest.deltaFiles);

    const deltaProcessed: ThemeFileInput[] = [];
    const sectionSchemas = new Map<string, Record<string, unknown>>();

    for (const f of deltaFiles) {
      if (f.isBinary || !f.shopifyKey.endsWith('.liquid')) {
        deltaProcessed.push({ filename: f.shopifyKey, body: f.content, isBinary: f.isBinary });
        continue;
      }

      const schemaMatch = f.content.match(/(\{%-?\s*schema\s*-?%\})([\s\S]*?)(\{%-?\s*endschema\s*-?%\})/i);
      if (!schemaMatch) {
        deltaProcessed.push({ filename: f.shopifyKey, body: f.content });
        continue;
      }

      let schema: Record<string, unknown>;
      try { schema = JSON.parse(schemaMatch[2]); } catch {
        deltaProcessed.push({ filename: f.shopifyKey, body: f.content });
        continue;
      }

      const sectionId = f.shopifyKey.split('/').pop()!.replace('.liquid', '');
      const updatedSchema = applyPaletteToSchema(schema, palette.roles, sectionId);

      // Fail fast if a custom section has colour fields not in COLOR_ROLE_MAP.
      // Those fields would keep the master's hardcoded colour instead of the palette.
      if (customSectionKeys.has(f.shopifyKey)) {
        const unmapped = findUnmappedColorFields(updatedSchema, sectionId);
        if (unmapped.length > 0) {
          throw new Error(
            `Custom section "${f.shopifyKey}" has unmapped colour field(s): ${unmapped.join(', ')}. ` +
            `Add them to COLOR_ROLE_MAP in palette.ts before building.`
          );
        }
        clearCopyFields(updatedSchema);
      }

      sectionSchemas.set(sectionId, updatedSchema);

      const newSchemaBlock = `{% schema %}\n${JSON.stringify(updatedSchema, null, 2)}\n{% endschema %}`;
      const beforeSchema = f.content.slice(0, f.content.search(/\{%-?\s*schema\s*-?%\}/i));
      const afterSchema = f.content.slice(f.content.search(/\{%-?\s*endschema\s*-?%\}/i) + schemaMatch[3].length);
      deltaProcessed.push({ filename: f.shopifyKey, body: beforeSchema + newSchemaBlock + afterSchema });
    }

    // Apply wave couplings
    const allSectionOrder = [...manifest.sectionOrder.index, ...manifest.sectionOrder.product];
    applyWaveCouplings(sectionSchemas, allSectionOrder, palette.roles);

    for (const pf of deltaProcessed) {
      if (!pf.filename.endsWith('.liquid')) continue;
      const sectionId = pf.filename.split('/').pop()!.replace('.liquid', '');
      const schema = sectionSchemas.get(sectionId);
      if (!schema) continue;
      const schemaMatch = pf.body.match(/(\{%-?\s*schema\s*-?%\})([\s\S]*?)(\{%-?\s*endschema\s*-?%\})/i);
      if (!schemaMatch) continue;
      const newSchemaBlock = `{% schema %}\n${JSON.stringify(schema, null, 2)}\n{% endschema %}`;
      pf.body = pf.body.slice(0, pf.body.search(/\{%-?\s*schema\s*-?%\}/i)) + newSchemaBlock +
        pf.body.slice(pf.body.search(/\{%-?\s*endschema\s*-?%\}/i) + schemaMatch[3].length);
    }

    await log(buildId, 'palette', 'info', `Palette applied to ${sectionSchemas.size} sections`);

    // ── Step 4: Strip → Palette → Copy → Richtext repair ─────────────────────
    // templateKeys: files that carry section settings (template + group JSONs).
    // config/header-group.json is a phantom — sections/ is the real path.
    const templateKeys = [
      'templates/index.json', 'templates/product.json',
      'sections/header-group.json', 'sections/footer-group.json',
    ];

    // Fix 0 + 3: strip master copy/brand/factual content and bake palette colors
    // into every template JSON BEFORE copy generation. This gives Claude blank
    // fields to fill and ensures palette overwrites the master's hardcoded colors.
    await log(buildId, 'copy', 'info', 'Stripping master content and applying palette to template JSONs…');
    const parsedTemplateMap = new Map<string, ParsedTemplate>();
    const failedPreProcess: string[] = [];
    for (const pf of deltaProcessed) {
      if (!templateKeys.includes(pf.filename) || !pf.body) continue;
      try {
        const tmpl = parseTemplateJson(pf.body);
        stripTemplateSections(tmpl, spec);                   // Fix 0
        applyPaletteToTemplateSections(tmpl, palette.roles); // Fix 3
        const paletteRemoved = validateTemplateSettings(tmpl, schemaFieldTypes);
        if (paletteRemoved > 0) await log(buildId, 'copy', 'warn', `Pre-copy validator removed ${paletteRemoved} invalid setting(s) in ${pf.filename}`);
        pf.body = JSON.stringify(tmpl, null, 2);
        parsedTemplateMap.set(pf.filename, tmpl);
      } catch (e) {
        const msg = e instanceof Error ? e.message : String(e);
        const stack = e instanceof Error ? (e.stack?.slice(0, 300) ?? '') : '';
        await log(buildId, 'copy', 'error',
          `Could not pre-process template JSON ${pf.filename}: ${msg}\n${stack}\nFile prefix: ${pf.body?.slice(0, 200) ?? '(empty)'}`);
        failedPreProcess.push(pf.filename);
      }
    }
    if (failedPreProcess.length > 0) {
      throw new Error(`Failed to pre-process template JSON(s): ${failedPreProcess.join(', ')} — check error logs above for root cause`);
    }
    const parsedTemplates = [...parsedTemplateMap.values()];
    await log(buildId, 'copy', 'info', `Pre-processed ${parsedTemplates.length} template JSONs`);

    // Copy generation + injection
    await log(buildId, 'copy', 'info', 'Generating section copy with Claude…');
    try {
      if (parsedTemplates.length > 0) {
        const copyProduct = toProductContext(product);
        // Reviews are never invented. Resolve the exact supplier product from
        // its Shopify variant SKU and import only public supplier comments.
        try {
          const supplierReviews = await fetchSupplierReviews(product);
          const injectedSections = injectSupplierReviews(parsedTemplates, supplierReviews);
          if (injectedSections > 0) {
            await log(buildId, 'reviews', 'info',
              `Imported ${supplierReviews.reviews.length} genuine ${supplierReviews.source} review(s) into ${injectedSections} section(s); verified badges remain off`);
          } else {
            await log(buildId, 'reviews', 'info',
              `Customer Reviews omitted: ${supplierReviews.reason ?? 'no supported supplier reviews found'}`);
          }
        } catch (err) {
          await log(buildId, 'reviews', 'warn',
            `Supplier review import unavailable: ${err instanceof Error ? err.message : String(err)}. Customer Reviews will be omitted.`);
        }

        // Create the missing block skeletons first. The regular copy pass then
        // fills reviews/FAQ/testimonials in the same model calls as the rest of
        // each section, instead of spending extra calls after Phase 1.
        const genReport = generateBlocksForEmptySections(spec, parsedTemplates);
        for (const r of genReport) {
          await log(buildId, 'copy', 'info', `Prepared ${r.generated} "${r.blockType}" block(s) for ${r.section}`);
        }

        const copyOutcome = await generateAllCopy(copyProduct, spec, parsedTemplates);
        const copyResults = copyOutcome.results;
        for (const failure of copyOutcome.failures) {
          await log(buildId, 'copy', 'error',
            `Claude copy failed for ${failure.sectionType}/${failure.part}: ${failure.message}`);
        }
        if (copyOutcome.failures.length > 0) {
          throw new Error(`Claude copy generation failed for ${copyOutcome.failures.length} section part(s); no incomplete theme was uploaded`);
        }
        const filledCount = copyResults.filter(r =>
          Object.keys(r.settings).length + Object.keys(r.blockCopy).length > 0
        ).length;
        await log(buildId, 'copy', 'info', `Copy generated for ${filledCount} sections${build.brand_name ? `; brand name: "${build.brand_name}"` : ''}`);

        if (genReport.length === 0) {
          await log(buildId, 'copy', 'info', 'All block-driven sections already had blocks');
        }

        // The parsed template objects were modified in-place. Sync them back
        // before the injection loop re-parses each file.
        for (const pf of deltaProcessed) {
          if (!templateKeys.includes(pf.filename) || !pf.body) continue;
          const tmpl = parsedTemplateMap.get(pf.filename);
          if (tmpl) pf.body = JSON.stringify(tmpl, null, 2);
        }

        const failedInjection: string[] = [];
        for (const pf of deltaProcessed) {
          if (!templateKeys.includes(pf.filename) || !pf.body) continue;
          try {
            // Re-parse the already-stripped/palette-applied body (pf.body was updated above)
            const tmpl = parseTemplateJson(pf.body);
            injectCopyIntoTemplate(tmpl, copyResults, richtextFields);
            if (build.brand_name) injectBrandName(tmpl, build.brand_name, spec);
            assignFeatureSplitSides(tmpl);
            assertRequiredStoreContent(tmpl, pf.filename);
            removeEmptySections(tmpl);
            // Richtext safety net — wrap any bare-string richtext values before upload
            const repaired = repairRichtextFields(tmpl, richtextFields);
            if (repaired) await log(buildId, 'copy', 'warn', `Auto-repaired bare richtext value(s) in ${pf.filename}`);
            // Pre-upload type validator — removes any value that would cause a Shopify 422
            const removed = validateTemplateSettings(tmpl, schemaFieldTypes);
            if (removed > 0) await log(buildId, 'copy', 'warn', `Pre-upload validator removed ${removed} invalid setting(s) from ${pf.filename} (wrong type — check spec field classes)`);
            // Consistency gate — Shopify 422s if sections{}/order[] or block_order/blocks{} are out of sync
            assertTemplateConsistency(tmpl, pf.filename);
            pf.body = JSON.stringify(tmpl, null, 2);
          } catch (e) {
            const msg = e instanceof Error ? e.message : String(e);
            const stack = e instanceof Error ? (e.stack?.slice(0, 300) ?? '') : '';
            await log(buildId, 'copy', 'error',
              `Could not inject copy into ${pf.filename}: ${msg}\n${stack}\nFile prefix: ${pf.body?.slice(0, 200) ?? '(empty)'}`);
            failedInjection.push(pf.filename);
          }
        }
        if (failedInjection.length > 0) {
          throw new Error(`Failed to inject copy into template JSON(s): ${failedInjection.join(', ')} — check error logs above for root cause`);
        }
      } else {
        await log(buildId, 'copy', 'warn', 'No parseable template JSONs found in delta files — copy step skipped');
      }
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      await log(buildId, 'copy', 'error', `Copy generation failed: ${msg}`);
      throw err;
    }

    const themeName = build.name.length > 50 ? build.name.slice(0, 47) + '…' : build.name;

    // ── Step 4: Create theme — ZIP src import OR file-by-file fallback ────────
    // panelOrigin comes from the request headers — in production it's the real
    // public URL automatically. No configuration needed per store or deployment.
    // Localhost is the only case where Shopify can't reach us, so we fall back.
    const isLocalhost = panelOrigin.includes('localhost') || panelOrigin.includes('127.0.0.1');

    let newThemeNumericId: string;

    if (!isLocalhost) {
      // Fast path: Shopify fetches the ZIP from our public URL (~10–30s total)
      const zipUrl = `${panelOrigin}/api/store-builder/templates/${build.template_id}/download`;
      await log(buildId, 'theme', 'info', `Importing theme via ZIP URL: ${zipUrl}`);

      const importRes = await fetch(`https://${shop}/admin/api/2024-01/themes.json`, {
        method: 'POST',
        headers: { 'X-Shopify-Access-Token': token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ theme: { name: themeName, src: zipUrl, role: 'unpublished' } }),
      });
      if (!importRes.ok) {
        const txt = await importRes.text();
        throw new Error(`Theme ZIP import failed: HTTP ${importRes.status} — ${txt.slice(0, 300)}`);
      }
      const { theme: imported } = await importRes.json() as { theme: { id: number; processing: boolean } };
      newThemeNumericId = String(imported.id);

      await log(buildId, 'theme', 'info', `Theme created (id: ${newThemeNumericId}), waiting for Shopify to process ZIP…`);
      await setStatus(buildId, 'running', { draft_theme_id: newThemeNumericId });

      let processing = imported.processing;
      for (let i = 0; i < 60 && processing; i++) {
        await new Promise(r => setTimeout(r, 3000));
        const chk = await fetch(`https://${shop}/admin/api/2024-01/themes/${newThemeNumericId}.json`, {
          headers: { 'X-Shopify-Access-Token': token },
        });
        if (chk.ok) {
          const { theme: t } = await chk.json() as { theme: { processing: boolean } };
          processing = t.processing;
          if (!processing) await log(buildId, 'theme', 'info', 'ZIP processing complete');
        }
      }
      if (processing) throw new Error('Timed out waiting for Shopify to process ZIP (>3 min)');

      // Step 5a: overlay only the palette-modified delta files
      // Sort so liquid sections upload before group/template JSONs that reference them.
      deltaProcessed.sort((a, b) => uploadPriority(a.filename) - uploadPriority(b.filename));
      await log(buildId, 'upload', 'info', `Overlaying ${deltaProcessed.length} palette-modified files…`);
      // Fix 4: fail-closed — delete the draft theme if any file upload fails to avoid
      // a mixed-state store (some files from master, some from our build).
      try {
        await themeFilesUpsert(shop, token, newThemeNumericId, deltaProcessed, async (done, total) => {
          await log(buildId, 'upload', 'info', `Uploaded ${done}/${total} delta files`);
        });
      } catch (uploadErr) {
        const uploadMsg = uploadErr instanceof Error ? uploadErr.message : String(uploadErr);
        await log(buildId, 'upload', 'error', `Upload failed — deleting draft theme ${newThemeNumericId}: ${uploadMsg}`);
        try { await deleteTheme(shop, token, newThemeNumericId); await log(buildId, 'upload', 'info', 'Draft theme deleted'); }
        catch (delErr) { await log(buildId, 'upload', 'warn', `Could not delete draft theme: ${delErr instanceof Error ? delErr.message : String(delErr)}`); }
        throw uploadErr;
      }

    } else {
      // Slow path (localhost / dev): create blank theme + upload all files
      await log(buildId, 'theme', 'warn', 'Running on localhost — Shopify cannot reach this URL, falling back to full file upload (~3 min). Deploy to a public server for fast ZIP import.');
      const created = await themeCreate(shop, token, themeName);
      newThemeNumericId = String(created.id);
      await setStatus(buildId, 'running', { draft_theme_id: newThemeNumericId });

      const allFiles = await extractAllZipFiles(zipPath);
      // Merge delta (palette-modified) over the raw ZIP files
      const deltaMap = new Map(deltaProcessed.map(f => [f.filename, f]));
      const mergedFiles = allFiles.map(f => deltaMap.get(f.shopifyKey) ?? { filename: f.shopifyKey, body: f.content, isBinary: f.isBinary });
      // Group JSONs and template JSONs reference section types by name — Shopify
      // validates the reference on upload, so liquid files must land first.
      mergedFiles.sort((a, b) => uploadPriority(a.filename) - uploadPriority(b.filename));

      await log(buildId, 'upload', 'info', `Uploading ${mergedFiles.length} files (2 req/s — this takes ~${Math.ceil(mergedFiles.length / 2)} seconds)…`);
      // Fix 4: fail-closed — delete the draft theme on any upload error
      try {
        await themeFilesUpsert(shop, token, newThemeNumericId, mergedFiles, async (done, total) => {
          if (done % 20 === 0 || done === total) await log(buildId, 'upload', 'info', `Uploaded ${done}/${total} files`);
        });
      } catch (uploadErr) {
        const uploadMsg = uploadErr instanceof Error ? uploadErr.message : String(uploadErr);
        await log(buildId, 'upload', 'error', `Upload failed — deleting draft theme ${newThemeNumericId}: ${uploadMsg}`);
        try { await deleteTheme(shop, token, newThemeNumericId); await log(buildId, 'upload', 'info', 'Draft theme deleted'); }
        catch (delErr) { await log(buildId, 'upload', 'warn', `Could not delete draft theme: ${delErr instanceof Error ? delErr.message : String(delErr)}`); }
        throw uploadErr;
      }
    }

    // ── Step 6: Basic gates ───────────────────────────────────────────────────
    await log(buildId, 'gates', 'info', 'Running publish gates…');
    const gateResults = runBasicGates(deltaProcessed);
    const failed = gateResults.filter(g => !g.passed);
    if (failed.length) {
      for (const g of failed) await log(buildId, 'gates', 'warn', `Gate "${g.id}" failed: ${g.detail}`);
    } else {
      await log(buildId, 'gates', 'info', 'All gates passed');
    }

    const previewUrl = `https://${shop}/admin/themes/${newThemeNumericId}/editor`;

    await setStatus(buildId, 'done', {
      draft_theme_id: newThemeNumericId,
      preview_url: previewUrl,
      error: null,
      gate_results_json: JSON.stringify(gateResults),
    });

    await log(buildId, 'done', 'info', `Build complete. Preview: ${previewUrl}`);

  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    await log(buildId, 'error', 'error', msg);
    await setStatus(buildId, 'failed', { error: msg.slice(0, 500) });
  }
}

// ── Upload ordering ───────────────────────────────────────────────────────────
// Shopify validates group/template JSONs against existing sections on upload.
// Liquid files (the sections themselves) must be uploaded first.
//   priority 1 — everything else (layout, snippets, assets, config, liquid sections)
//   priority 2 — templates/*.json (reference section types)
//   priority 3 — *-group.json (reference section types by name)
function uploadPriority(key: string): number {
  if (key.endsWith('-group.json')) return 3;
  if (key.startsWith('templates/') && key.endsWith('.json')) return 2;
  return 1;
}

// ── Gate: no-shopify-writes + blank-safe ─────────────────────────────────────

interface GateResult { id: string; passed: boolean; detail: string }

function runBasicGates(files: ThemeFileInput[]): GateResult[] {
  const results: GateResult[] = [];

  // no-shopify-writes: shopify fields should be "" in template JSON
  const templateFiles = files.filter(f => f.filename.startsWith('templates/') && f.filename.endsWith('.json'));
  let shopifyWriteFound = false;
  for (const f of templateFiles) {
    try {
      const parsed = JSON.parse(f.body) as Record<string, unknown>;
      const str = JSON.stringify(parsed);
      // Look for suspiciously long numeric strings (variant IDs are 13+ digits)
      if (/\b\d{13,}\b/.test(str)) { shopifyWriteFound = true; break; }
    } catch { /* skip */ }
  }
  results.push({
    id: 'no-shopify-writes',
    passed: !shopifyWriteFound,
    detail: shopifyWriteFound ? 'Numeric variant/product ID found in template JSON' : 'OK',
  });

  // blank-safe: no placeholder text in liquid files
  const PLACEHOLDER = /\b(TODO|Lorem|ipsum|placeholder|Write here|your text here)\b/i;
  const liquidFiles = files.filter(f => f.filename.endsWith('.liquid'));
  const blameFile = liquidFiles.find(f => PLACEHOLDER.test(f.body));
  results.push({
    id: 'blank-safe',
    passed: !blameFile,
    detail: blameFile ? `Placeholder text found in ${blameFile.filename}` : 'OK',
  });

  return results;
}

// ── Feature-split side assignment ────────────────────────────────────────────
// The "side" field is a select (enum) so the copy agent never writes to it.
// Assign deterministically: first ceil(n/2) blocks get "left", rest get "right".
function assignFeatureSplitSides(tmpl: ParsedTemplate): void {
  for (const section of Object.values(tmpl.sections)) {
    if (section.type !== 'custom-feature-split' || !section.blocks) continue;
    const blockIds = section.block_order ?? Object.keys(section.blocks);
    const half = Math.ceil(blockIds.length / 2);
    blockIds.forEach((id, i) => {
      const block = section.blocks![id];
      if (!block) return;
      block.settings ??= {};
      block.settings.side = i < half ? 'left' : 'right';
    });
  }
}

// ── Remove sections with no block content from order ─────────────────────────
// Block-driven sections (reviews, video testimonials) that have zero blocks
// or only empty-valued blocks produce a blank hole on the page. Remove them
// from the template order so the section simply doesn't render.
const BLOCK_DRIVEN_SECTIONS = new Set(['custom-customer-reviews', 'custom-video-testimonials']);

function removeEmptySections(tmpl: ParsedTemplate): void {
  for (const [sectionId, section] of Object.entries(tmpl.sections)) {
    if (!BLOCK_DRIVEN_SECTIONS.has(section.type)) continue;
    const blockList = Object.values(section.blocks ?? {});
    const hasContent =
      blockList.length > 0 &&
      blockList.some(block =>
        Object.values(block.settings ?? {}).some(v => typeof v === 'string' && v.trim() !== '')
      );
    if (!hasContent) {
      // Remove from both sections AND order — Shopify 422s if they are inconsistent.
      delete tmpl.sections[sectionId];
      if (tmpl.order) tmpl.order = tmpl.order.filter(id => id !== sectionId);
    }
  }
}

// ── Template consistency assertion ───────────────────────────────────────────
// Shopify 422s when sections{} and order[] are out of sync, or when block_order
// references block IDs not present in blocks{}. Throw early so the error message
// names the actual offending IDs rather than a generic 422 from Shopify.
function assertTemplateConsistency(tmpl: ParsedTemplate, filename: string): void {
  if (tmpl.order) {
    const inSections = new Set(Object.keys(tmpl.sections));
    const orphanInOrder = tmpl.order.filter(id => !inSections.has(id));
    const orphanInSections = [...inSections].filter(id => !tmpl.order!.includes(id));
    if (orphanInOrder.length || orphanInSections.length) {
      throw new Error(
        `sections/order mismatch in ${filename}: ` +
        (orphanInOrder.length ? `in order but not sections: [${orphanInOrder}]; ` : '') +
        (orphanInSections.length ? `in sections but not in order: [${orphanInSections}]` : '')
      );
    }
  }
  // Also check block_order vs blocks in every section
  for (const [sectionId, section] of Object.entries(tmpl.sections)) {
    if (!section.block_order || !section.blocks) continue;
    const blockKeys = new Set(Object.keys(section.blocks));
    const orphanInBlockOrder = section.block_order.filter(id => !blockKeys.has(id));
    if (orphanInBlockOrder.length) {
      throw new Error(
        `block_order/blocks mismatch in ${filename} section "${sectionId}": ` +
        `in block_order but not in blocks: [${orphanInBlockOrder}]`
      );
    }
  }
}

// A complete one-product store must not upload an empty Product Hero. The old
// gate only checked placeholders, so truncated Claude JSON still produced a
// green "Done" build with blank benefits and FAQ rows.
function assertRequiredStoreContent(tmpl: ParsedTemplate, filename: string): void {
  for (const [sectionId, section] of Object.entries(tmpl.sections)) {
    if (section.type !== 'custom-product-hero') continue;
    const blocks = Object.values(section.blocks ?? {});
    const benefits = blocks.filter(block =>
      block.type === 'benefit' &&
      typeof block.settings?.text === 'string' && block.settings.text.trim() &&
      typeof block.settings?.emoji === 'string' && block.settings.emoji.trim()
    );
    const faqs = blocks.filter(block =>
      block.type === 'faq' &&
      typeof block.settings?.question === 'string' && block.settings.question.trim() &&
      typeof block.settings?.answer === 'string' && block.settings.answer.trim()
    );
    const errors: string[] = [];
    if (benefits.length < 4) errors.push(`benefits ${benefits.length}/4`);
    if (faqs.length < 3) errors.push(`FAQ rows ${faqs.length}/3`);
    if (errors.length) {
      throw new Error(
        `Required content missing in ${filename} section "${sectionId}": ${errors.join(', ')}`,
      );
    }
  }
}

// ── Clear copy fields ────────────────────────────────────────────────────────
// Shopify rejects `"default": ""` with a 422 ("default can't be blank").
// Deleting the key entirely is the correct way to leave a field empty —
// no `default` key = field starts blank in the editor, no validation error.

const TEXT_TYPES = new Set(['text', 'textarea', 'richtext', 'inline_richtext', 'html']);

function clearCopyFields(schema: Record<string, unknown>) {
  function processSettings(settings: Record<string, unknown>[]) {
    for (const s of settings) {
      if (TEXT_TYPES.has(s.type as string)) {
        delete s.default;
      }
    }
  }
  if (Array.isArray(schema.settings)) processSettings(schema.settings as Record<string, unknown>[]);
  if (Array.isArray(schema.blocks)) {
    for (const block of schema.blocks as { settings?: Record<string, unknown>[] }[]) {
      if (block.settings) processSettings(block.settings);
    }
  }
  // Remove text defaults from presets too
  if (Array.isArray(schema.presets)) {
    for (const preset of schema.presets as { settings?: Record<string, unknown> }[]) {
      if (preset.settings) {
        for (const key of Object.keys(preset.settings)) {
          if (typeof preset.settings[key] === 'string') {
            delete preset.settings[key];
          }
        }
      }
    }
  }
}
