import { NextRequest, NextResponse } from 'next/server';
import { execute } from '@/lib/db';
import { readFile } from 'fs/promises';
import { join } from 'path';

const THEMES_DIR = join(process.cwd(), 'user-themes');

interface TemplateRow { id: number; zip_filename: string; name: string }

// No auth — Shopify's servers must be able to fetch this URL during theme import
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const template = (await execute('SELECT id, zip_filename, name FROM store_builder_templates WHERE id = ?', [id])).rows[0] as unknown as TemplateRow | undefined;
  if (!template) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  try {
    const buf = await readFile(join(THEMES_DIR, template.zip_filename));
    return new NextResponse(buf, {
      headers: {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="${template.zip_filename}"`,
        'Content-Length': String(buf.length),
        'Cache-Control': 'no-store',
      },
    });
  } catch {
    return NextResponse.json({ error: 'File not found on disk' }, { status: 404 });
  }
}
