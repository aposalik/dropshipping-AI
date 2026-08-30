import { NextRequest, NextResponse } from 'next/server';
import { getSession, getUserPermissions, setUserPermissions } from '@/lib/auth';

async function requireAdmin() {
  const session = await getSession();
  if (!session || session.role !== 'admin') return null;
  return session;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  const permissions = getUserPermissions(Number(id));
  return NextResponse.json({ permissions });
}

export async function PUT(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  const { permissions } = await req.json();

  setUserPermissions(Number(id), permissions);
  return NextResponse.json({ ok: true });
}
