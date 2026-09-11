import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { analyzeThemeZip } from '@/lib/theme-analyzer';
import { writeTempZip, saveTemplateZipBase64 } from '@/lib/store-builder/theme-storage';

export const maxDuration = 60;
export const runtime = 'nodejs';

interface TemplateRow {
  id: number;
  name: string;
  zip_filename: string;
  manifest_json: string | null;
  spec_version: string | null;
  dawn_version: string | null;
  section_count: number;
  status: string;
  error: string | null;
  created_at: string;
}

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rows = (await execute(
    'SELECT * FROM store_builder_templates ORDER BY created_at DESC'
  )).rows as unknown as TemplateRow[];

  return NextResponse.json(rows.map(r => ({
    ...r,
    manifest: r.manifest_json ? JSON.parse(r.manifest_json) : null,
  })));
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    const formData = await req.formData();
    const file = formData.get('file') as File | null;
    if (!file || !file.name.endsWith('.zip')) {
      return NextResponse.json({ error: 'Please upload a .zip file' }, { status: 400 });
    }

    const displayName = (formData.get('name') as string | null)?.trim() || file.name.replace('.zip', '');
    const safeName = file.name.replace(/[^a-z0-9._-]/gi, '_');
    const zipFilename = `sb-${Date.now()}-${safeName}`;

    const buffer = Buffer.from(await file.arrayBuffer());
    // Write to /tmp for the synchronous analyze step (Vercel-writable).
    const zipPath = await writeTempZip(zipFilename, buffer);

    // Insert record as "analyzing", then persist the ZIP bytes into the DB so
    // later build/download invocations can read it on Vercel's stateless FS.
    const result = await execute(
      `INSERT INTO store_builder_templates (name, zip_filename, status) VALUES (?, ?, 'analyzing')`,
      [displayName, zipFilename]
    );
    const templateId = Number(result.lastInsertRowid);
    await saveTemplateZipBase64(templateId, buffer);

    // Run analyzer synchronously (fast — no AI)
    try {
      const { manifest } = await analyzeThemeZip(zipPath);

      const hasErrors = manifest.crossCheckErrors.length > 0;
      await execute(`
        UPDATE store_builder_templates
        SET manifest_json = ?, spec_version = ?, dawn_version = ?,
            section_count = ?, status = ?, error = ?
        WHERE id = ?
      `, [
        JSON.stringify(manifest),
        manifest.specVersion,
        manifest.dawnVersion,
        manifest.sections.length,
        hasErrors ? 'invalid' : 'ready',
        hasErrors ? manifest.crossCheckErrors.slice(0, 5).join('; ') : null,
        templateId,
      ]);

      const row = (await execute('SELECT * FROM store_builder_templates WHERE id = ?', [templateId])).rows[0] as unknown as TemplateRow;
      return NextResponse.json({
        ...row,
        manifest,
        warnings: manifest.crossCheckErrors,
      });
    } catch (analyzeErr) {
      const msg = analyzeErr instanceof Error ? analyzeErr.message : String(analyzeErr);
      await execute(`UPDATE store_builder_templates SET status = 'invalid', error = ? WHERE id = ?`,
        [msg.slice(0, 500), templateId]);
      return NextResponse.json({ error: msg }, { status: 422 });
    }
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
