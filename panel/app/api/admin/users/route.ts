import { NextRequest, NextResponse } from 'next/server';
import { getSession, listUsers, createUser, getUserPermissions, setUserPermissions } from '@/lib/auth';
import { ALL_SECTIONS } from '@/lib/db';

async function requireAdmin() {
  const session = await getSession();
  if (!session || session.role !== 'admin') return null;
  return session;
}

export async function GET() {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const rawUsers = await listUsers();
  const users = await Promise.all(rawUsers.map(async u => ({
    ...u,
    permissions: await getUserPermissions(u.id),
  })));

  return NextResponse.json({ users });
}

export async function POST(req: NextRequest) {
  const admin = await requireAdmin();
  if (!admin) return NextResponse.json({ error: 'Forbidden' }, { status: 403 });

  const { email, password, name, role, language, theme, permissions } = await req.json();

  if (!email || !password || !name) {
    return NextResponse.json({ error: 'Missing required fields' }, { status: 400 });
  }

  try {
    const result = await createUser(email, password, name, role || 'customer', language || 'tr', theme || 'dark');
    const userId = Number(result.lastInsertRowid);

    const perms: Record<string, boolean> = {};
    for (const section of ALL_SECTIONS) {
      perms[section] = permissions?.[section] ?? (role === 'admin');
    }
    await setUserPermissions(userId, perms);

    return NextResponse.json({ ok: true, userId });
  } catch (err: unknown) {
    const msg = err instanceof Error ? err.message : 'Unknown error';
    if (msg.includes('UNIQUE constraint')) {
      return NextResponse.json({ error: 'Email already exists' }, { status: 409 });
    }
    return NextResponse.json({ error: msg }, { status: 500 });
  }
}
