import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import path from 'path';
import fs from 'fs';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const jsonPath = path.join(process.cwd(), '..', 'viral-tracker', 'docs', 'products.json');
  if (!fs.existsSync(jsonPath)) {
    return NextResponse.json([]);
  }
  const data = JSON.parse(fs.readFileSync(jsonPath, 'utf-8'));
  return NextResponse.json(data);
}
