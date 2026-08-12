import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { writeFile, mkdir } from 'fs/promises';
import { join } from 'path';

const THEMES_DIR = join(process.cwd(), 'user-themes');

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  try {
    await mkdir(THEMES_DIR, { recursive: true });

    const formData = await req.formData();
    const file = formData.get('file') as File;
    if (!file || !file.name.endsWith('.zip')) {
      return NextResponse.json({ error: 'Please upload a .zip file' }, { status: 400 });
    }

    const bytes = await file.arrayBuffer();
    const safeName = file.name.replace(/[^a-z0-9._-]/gi, '_');
    const fileName = `${Date.now()}-${safeName}`;
    await writeFile(join(THEMES_DIR, fileName), Buffer.from(bytes));

    return NextResponse.json({ ok: true, file: fileName, displayName: file.name.replace('.zip', '') });
  } catch (e) {
    return NextResponse.json({ error: String(e) }, { status: 500 });
  }
}
