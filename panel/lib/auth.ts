import jwt from 'jsonwebtoken';
import { cookies } from 'next/headers';
import { compareSync, hashSync } from 'bcryptjs';
import { execute, executeBatch } from './db';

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

export async function validateCredentials(email: string, password: string): Promise<User | null> {
  const result = await execute('SELECT * FROM users WHERE email = ? AND active = 1', [email]);
  const user = result.rows[0] as unknown as (User & { password_hash: string }) | undefined;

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

  const result = await execute(
    'SELECT id, email, name, role, language, theme, active, created_at FROM users WHERE id = ? AND active = 1',
    [session.userId]
  );
  return (result.rows[0] as unknown as User) || null;
}

export async function getUserPermissions(userId: number): Promise<string[]> {
  const result = await execute(
    'SELECT section FROM user_permissions WHERE user_id = ? AND enabled = 1',
    [userId]
  );
  return result.rows.map(r => r['section'] as string);
}

export async function createUser(email: string, password: string, name: string, role: 'admin' | 'customer', language: string = 'tr', theme: string = 'dark') {
  const hash = hashSync(password, 10);
  return execute(
    'INSERT INTO users (email, password_hash, name, role, language, theme) VALUES (?, ?, ?, ?, ?, ?)',
    [email, hash, name, role, language, theme]
  );
}

export async function updateUser(id: number, fields: { name?: string; email?: string; role?: string; language?: string; theme?: string; active?: number }) {
  const sets: string[] = [];
  const values: (string | number)[] = [];

  for (const [key, val] of Object.entries(fields)) {
    if (val !== undefined) {
      sets.push(`${key} = ?`);
      values.push(val);
    }
  }

  if (sets.length === 0) return;
  values.push(id);
  await execute(`UPDATE users SET ${sets.join(', ')} WHERE id = ?`, values);
}

export async function updateUserPassword(id: number, password: string) {
  const hash = hashSync(password, 10);
  await execute('UPDATE users SET password_hash = ? WHERE id = ?', [hash, id]);
}

export async function setUserPermissions(userId: number, sections: Record<string, boolean>) {
  const stmts = Object.entries(sections).map(([section, enabled]) => ({
    sql: 'INSERT INTO user_permissions (user_id, section, enabled) VALUES (?, ?, ?) ON CONFLICT(user_id, section) DO UPDATE SET enabled = excluded.enabled',
    args: [userId, section, enabled ? 1 : 0] as (string | number)[],
  }));
  await executeBatch(stmts);
}

export async function listUsers(): Promise<User[]> {
  const result = await execute(
    'SELECT id, email, name, role, language, theme, active, created_at FROM users ORDER BY created_at DESC'
  );
  return result.rows as unknown as User[];
}

export async function getUser(id: number): Promise<User | null> {
  const result = await execute(
    'SELECT id, email, name, role, language, theme, active, created_at FROM users WHERE id = ?',
    [id]
  );
  return (result.rows[0] as unknown as User) || null;
}
