import { NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';

// POST /api/ad-videos/templates/sign-upload — admin only
// Returns a Cloudinary signature so the admin can upload a template MP4 directly
// (bypasses Next.js body-size limits). Same pattern as viral2viral/sign-upload.
export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  if (session.role !== 'admin') return NextResponse.json({ error: 'Admin only' }, { status: 403 });

  const settings = await getSettings();
  const cloudName = settings['cloudinary_cloud_name'];
  const apiKey = settings['cloudinary_api_key'];
  const apiSecret = settings['cloudinary_api_secret'];

  if (!cloudName || !apiKey || !apiSecret) {
    return NextResponse.json(
      { error: 'Cloudinary credentials not configured — add Cloud Name, API Key, and API Secret in Settings.' },
      { status: 400 },
    );
  }

  const timestamp = Math.round(Date.now() / 1000);
  const folder = 'ugc-templates';

  // Cloudinary signature: SHA1(sortedParams + api_secret)
  const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
  const signature = createHash('sha1').update(paramsToSign + apiSecret).digest('hex');

  return NextResponse.json({ timestamp, signature, apiKey, cloudName, folder });
}
