import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

function getSetting(key: string): string | null {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value?.trim() || null;
}

// Vends the Zendrop token + base URL to authenticated browser clients
// so they can call Zendrop's Cloudflare-protected API directly (bypasses bot detection)
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const token = getSetting('zendrop_api_key');
  const base = getSetting('zendrop_api_base') || 'https://api.zendrop.com/v1';
  if (!token) return NextResponse.json({ error: 'No Zendrop API token configured' }, { status: 400 });

  return NextResponse.json({ token, base });
}
