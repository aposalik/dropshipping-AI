import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const avatarId = parseInt(id, 10);
  if (isNaN(avatarId)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

  const existing = db.prepare('SELECT id FROM ugc_avatars WHERE id = ?').get(avatarId);
  if (!existing) return NextResponse.json({ error: 'Avatar not found' }, { status: 404 });

  db.prepare('DELETE FROM ugc_avatars WHERE id = ?').run(avatarId);
  return NextResponse.json({ ok: true });
}
