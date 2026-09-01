import { NextRequest, NextResponse } from 'next/server';
import { getSession, getUser, updateUser, updateUserPassword, getUserPermissions } from '@/lib/auth';

async function requireAdmin() {
  const session = await getSession();
  if (!session || session.role !== 'admin') return null;
  return session;
}

export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  const user = await getUser(Number(id));
  if (!user) return NextResponse.json({ error: 'Not found' }, { status: 404 });

  const permissions = await getUserPermissions(user.id);

  return NextResponse.json({ user, permissions });
}

export async function PATCH(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  const body = await req.json();

  if (body.password) {
    await updateUserPassword(Number(id), body.password);
    delete body.password;
  }

  const { name, email, role, language, theme, active } = body;
  await updateUser(Number(id), { name, email, role, language, theme, active });

  return NextResponse.json({ ok: true });
}

export async function DELETE(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { id } = await params;
  await updateUser(Number(id), { active: 0 });

  return NextResponse.json({ ok: true });
}
