import { NextRequest, NextResponse } from 'next/server';
import { getSession, getUser, updateUser, updateUserPassword } from '@/lib/auth';

async function requireAdmin() {
  const session = await getSession();
  if (!session || session.role !== 'admin') return null;
  return session;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  const user = getUser(Number(id));
  if (!user) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const { getUserPermissions } = await import('@/lib/auth');
  const permissions = getUserPermissions(user.id);

  return NextResponse.json({ user, permissions });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  const body = await req.json();

  if (body.password) {
    updateUserPassword(Number(id), body.password);
    delete body.password;
  }

  const { name, email, role, language, theme, active } = body;
  updateUser(Number(id), { name, email, role, language, theme, active });

  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  updateUser(Number(id), { active: 0 });

  return NextResponse.json({ ok: true });
}
