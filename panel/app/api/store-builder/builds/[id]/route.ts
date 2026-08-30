import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { id } = await params;
  const build = db.prepare('SELECT * FROM store_builder_builds WHERE id = ?').get(id);
  if (!build) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const logs = db.prepare(
    'SELECT id, step, level, message, payload_json, created_at FROM store_builder_build_logs WHERE build_id = ? ORDER BY id ASC'
  ).all(id);

  return NextResponse.json({ build, logs });
}
