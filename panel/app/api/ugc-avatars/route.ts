import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const result = await execute(
    'SELECT id, label, country, description, image_url, created_at FROM ugc_avatars ORDER BY created_at DESC'
  );

  return NextResponse.json({ avatars: result.rows });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { label, country, description, imageUrl } = await req.json();
  if (!label || !country || !description || !imageUrl) {
    return NextResponse.json({ error: 'label, country, description, and imageUrl required' }, { status: 400 });
  }

  const result = await execute(
    'INSERT INTO ugc_avatars (label, country, description, image_url) VALUES (?, ?, ?, ?)',
    [label, country, description, imageUrl]
  );

  return NextResponse.json({ id: result.lastInsertRowid, label, country, description, imageUrl });
}
