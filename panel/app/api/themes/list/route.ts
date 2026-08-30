import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { readdir } from 'fs/promises';
import { join } from 'path';
import { existsSync } from 'fs';

const THEMES_DIR = join(process.cwd(), 'user-themes');

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  if (!existsSync(THEMES_DIR)) return NextResponse.json([]);

  const files = await readdir(THEMES_DIR);
  const themes = files
    .filter(f => f.endsWith('.zip'))
    .map(f => ({
      file: f,
      displayName: f.replace(/^\d+-/, '').replace('.zip', '').replace(/_/g, ' '),
    }));

  return NextResponse.json(themes);
}
