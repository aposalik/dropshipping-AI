import jwt from 'jsonwebtoken';
import { cookies } from 'next/headers';
import { compareSync, hashSync } from 'bcryptjs';
import db from './db';

const SECRET = process.env.JWT_SECRET || 'sellora-panel-secret-change-in-prod';

export interface User {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'customer';
  language: string;
  theme: string;
  active: number;
  created_at: string;
}

export interface TokenPayload {
  userId: number;
  email: string;
  role: 'admin' | 'customer';
}

export function signToken(user: User) {
  return jwt.sign(
    { userId: user.id, email: user.email, role: user.role } as TokenPayload,
    SECRET,
    { expiresIn: '7d' }
  );
}

export function verifyToken(token: string): TokenPayload | null {
  try {
    return jwt.verify(token, SECRET) as TokenPayload;
  } catch {
    return null;
  }
}

export function validateCredentials(email: string, password: string): User | null {
  const user = db.prepare(
    'SELECT * FROM users WHERE email = ? AND active = 1'
  ).get(email) as (User & { password_hash: string }) | undefined;

  if (!user) return null;
  if (!compareSync(password, user.password_hash)) return null;

  const { password_hash: _, ...safe } = user;
  return safe as User;
}

export async function getSession(): Promise<TokenPayload | null> {
  const cookieStore = await cookies();
  const token = cookieStore.get('auth_token')?.value;
  if (!token) return null;
  return verifyToken(token);
}

export async function getCurrentUser(): Promise<User | null> {
  const session = await getSession();
  if (!session) return null;

  const user = db.prepare(
    'SELECT id, email, name, role, language, theme, active, created_at FROM users WHERE id = ? AND active = 1'
  ).get(session.userId) as User | undefined;

  return user || null;
}

export function getUserPermissions(userId: number): string[] {
  const rows = db.prepare(
    'SELECT section FROM user_permissions WHERE user_id = ? AND enabled = 1'
  ).all(userId) as { section: string }[];
  return rows.map(r => r.section);
}

export function createUser(email: string, password: string, name: string, role: 'admin' | 'customer', language: string = 'tr', theme: string = 'dark') {
  const hash = hashSync(password, 10);
  return db.prepare(
    'INSERT INTO users (email, password_hash, name, role, language, theme) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(email, hash, name, role, language, theme);
}

export function updateUser(id: number, fields: { name?: string; email?: string; role?: string; language?: string; theme?: string; active?: number }) {
  const sets: string[] = [];
  const values: unknown[] = [];

  for (const [key, val] of Object.entries(fields)) {
    if (val !== undefined) {
      sets.push(`${key} = ?`);
      values.push(val);
    }
  }

  if (sets.length === 0) return;
  values.push(id);
  db.prepare(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`).run(...values);
}

export function updateUserPassword(id: number, password: string) {
  const hash = hashSync(password, 10);
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(hash, id);
}

export function setUserPermissions(userId: number, sections: Record<string, boolean>) {
  const upsert = db.prepare(
    'INSERT INTO user_permissions (user_id, section, enabled) VALUES (?, ?, ?) ON CONFLICT(user_id, section) DO UPDATE SET enabled = excluded.enabled'
  );

  const tx = db.transaction(() => {
    for (const [section, enabled] of Object.entries(sections)) {
      upsert.run(userId, section, enabled ? 1 : 0);
    }
  });

  tx();
}

export function listUsers(): User[] {
  return db.prepare(
    'SELECT id, email, name, role, language, theme, active, created_at FROM users ORDER BY created_at DESC'
  ).all() as User[];
}

export function getUser(id: number): User | null {
  return (db.prepare(
    'SELECT id, email, name, role, language, theme, active, created_at FROM users WHERE id = ?'
  ).get(id) as User) || null;
}
