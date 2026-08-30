import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

function getCloudinaryAuth(settings: Record<string, string>) {
  const cloudName = settings['cloudinary_cloud_name'];
  const apiKey = settings['cloudinary_api_key'];
  const apiSecret = settings['cloudinary_api_secret'];
  if (!cloudName || !apiKey || !apiSecret) return null;
  const auth = Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
  return { cloudName, auth };
}

// GET /api/ad-videos/viral2viral/cloudinary-videos
// Lists uploaded reference videos in the viral2viral Cloudinary folder
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const settings = getSettings();
  const cld = getCloudinaryAuth(settings);
  if (!cld) {
    return NextResponse.json(
      { error: 'Cloudinary credentials not configured. Go to Settings → Cloudinary.' },
      { status: 400 }
    );
  }

  const { searchParams } = new URL(req.url);
  const nextCursor = searchParams.get('next_cursor') ?? '';

  const url = new URL(`https://api.cloudinary.com/v1_1/${cld.cloudName}/resources/video`);
  url.searchParams.set('prefix', 'viral2viral');
  url.searchParams.set('type', 'upload');
  url.searchParams.set('max_results', '50');
  if (nextCursor) url.searchParams.set('next_cursor', nextCursor);

  const res = await fetch(url.toString(), {
    headers: { Authorization: `Basic ${cld.auth}` },
  }).catch(e => { throw new Error(`Network error: ${e.message}`); });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return NextResponse.json(
      { error: `Cloudinary list failed (${res.status}): ${text.slice(0, 300)}` },
      { status: 500 }
    );
  }

  const data = await res.json() as {
    resources?: {
      public_id: string;
      secure_url: string;
      created_at: string;
      bytes: number;
      duration?: number;
      width?: number;
      height?: number;
    }[];
    next_cursor?: string;
  };

  return NextResponse.json({
    videos: (data.resources ?? []).map(r => ({
      publicId: r.public_id,
      secureUrl: r.secure_url,
      createdAt: r.created_at,
      bytes: r.bytes,
      duration: r.duration,
      width: r.width,
      height: r.height,
    })),
    nextCursor: data.next_cursor,
  });
}

// DELETE /api/ad-videos/viral2viral/cloudinary-videos?publicId=viral2viral/xxx
export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const publicId = searchParams.get('publicId');
  if (!publicId) return NextResponse.json({ error: 'publicId required' }, { status: 400 });

  const settings = getSettings();
  const cld = getCloudinaryAuth(settings);
  if (!cld) {
    return NextResponse.json({ error: 'Cloudinary credentials not configured' }, { status: 400 });
  }

  const url = new URL(`https://api.cloudinary.com/v1_1/${cld.cloudName}/resources/video/upload`);
  url.searchParams.set('public_ids[]', publicId);

  const res = await fetch(url.toString(), {
    method: 'DELETE',
    headers: { Authorization: `Basic ${cld.auth}` },
  }).catch(e => { throw new Error(`Network error: ${e.message}`); });

  if (!res.ok) {
    const text = await res.text().catch(() => '');
    return NextResponse.json(
      { error: `Delete failed (${res.status}): ${text.slice(0, 300)}` },
      { status: 500 }
    );
  }

  return NextResponse.json({ ok: true });
}
