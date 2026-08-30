import { NextRequest, NextResponse } from 'next/server';
import { createHash } from 'crypto';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

// GET /api/preplarge/library — list all brand assets from Cloudinary
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const settings = getSettings();
  const cloudName = settings['cloudinary_cloud_name'];
  const apiKey = settings['cloudinary_api_key'];
  const apiSecret = settings['cloudinary_api_secret'];

  if (!cloudName || !apiKey || !apiSecret) {
    return NextResponse.json({ items: [] });
  }

  try {
    const authHeader = 'Basic ' + Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');

    // Fetch both image and video resources from the folder (Admin API — no indexing delay)
    const types = ['image', 'video', 'raw'] as const;
    const allResources: any[] = [];

    for (const type of types) {
      const url = `https://api.cloudinary.com/v1_1/${cloudName}/resources/${type}?prefix=preplarge/library/&type=upload&max_results=100`;
      const res = await fetch(url, {
        headers: { 'Authorization': authHeader },
      });
      if (res.ok) {
        const data = await res.json();
        allResources.push(...(data.resources || []));
      }
    }

    allResources.sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime());

    const items = allResources.map((r: any) => ({
      url: r.secure_url,
      publicId: r.public_id,
      name: r.filename || r.public_id.split('/').pop(),
      format: r.format,
      width: r.width,
      height: r.height,
      createdAt: r.created_at,
      resourceType: r.resource_type,
    }));

    return NextResponse.json({ items });
  } catch (e: any) {
    return NextResponse.json({ items: [], error: e.message });
  }
}

// POST /api/preplarge/library — get signed upload params for brand asset upload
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
  const folder = 'preplarge/library';

  const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
  const signature = createHash('sha1').update(paramsToSign + apiSecret).digest('hex');

  return NextResponse.json({ timestamp, signature, apiKey, cloudName, folder });
}

// DELETE /api/preplarge/library?publicId=xxx — delete a brand asset
export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const publicId = req.nextUrl.searchParams.get('publicId');
  if (!publicId) return NextResponse.json({ error: 'publicId required' }, { status: 400 });

  const settings = getSettings();
  const cloudName = settings['cloudinary_cloud_name'];
  const apiKey = settings['cloudinary_api_key'];
  const apiSecret = settings['cloudinary_api_secret'];

  if (!cloudName || !apiKey || !apiSecret) {
    return NextResponse.json({ error: 'Cloudinary not configured' }, { status: 400 });
  }

  try {
    const timestamp = Math.round(Date.now() / 1000);
    const toSign = `public_id=${publicId}&timestamp=${timestamp}`;
    const signature = createHash('sha1').update(toSign + apiSecret).digest('hex');

    const fd = new FormData();
    fd.append('public_id', publicId);
    fd.append('timestamp', String(timestamp));
    fd.append('signature', signature);
    fd.append('api_key', apiKey);

    const res = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/destroy`, {
      method: 'POST',
      body: fd,
    });
    const data = await res.json();
    if (data.result !== 'ok') throw new Error('Delete failed');

    return NextResponse.json({ ok: true });
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
