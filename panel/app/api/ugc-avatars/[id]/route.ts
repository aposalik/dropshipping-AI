import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

export async function DELETE(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> }
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const avatarId = parseInt(id, 10);
  if (isNaN(avatarId)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

  const existing = (await execute('SELECT id FROM ugc_avatars WHERE id = ?', [avatarId])).rows[0];
  if (!existing) return NextResponse.json({ error: 'Avatar not found' }, { status: 404 });

  await execute('DELETE FROM ugc_avatars WHERE id = ?', [avatarId]);
  return NextResponse.json({ ok: true });
}
