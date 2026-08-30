import { NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

// POST /api/ad-videos/viral2viral/sign-upload
// Returns a Cloudinary signature so the client can upload directly (bypasses Next.js size limits)
export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const settings = getSettings();
  const cloudName = settings['cloudinary_cloud_name'];
  const apiKey = settings['cloudinary_api_key'];
  const apiSecret = settings['cloudinary_api_secret'];

  if (!cloudName || !apiKey || !apiSecret) {
    return NextResponse.json(
      { error: 'Cloudinary credentials not configured — go to Settings and add Cloud Name, API Key, and API Secret.' },
      { status: 400 }
    );
  }

  const timestamp = Math.round(Date.now() / 1000);
  const folder = 'viral2viral';

  // Signature: SHA1 of sorted params + api_secret
  // Params must be sorted alphabetically
  const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
  // Cloudinary signature: SHA1(params_string + api_secret) — NOT HMAC
  const signature = createHash('sha1').update(paramsToSign + apiSecret).digest('hex');

  return NextResponse.json({ timestamp, signature, apiKey, cloudName, folder });
}
