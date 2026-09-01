import { NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';

export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const settings = await getSettings();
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
  const folder = 'preplarge/uploads';

  const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
  const signature = createHash('sha1').update(paramsToSign + apiSecret).digest('hex');

  return NextResponse.json({ timestamp, signature, apiKey, cloudName, folder });
}
