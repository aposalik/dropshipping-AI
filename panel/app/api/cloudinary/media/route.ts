import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';

interface CloudinaryResource {
  public_id: string;
  secure_url: string;
  resource_type: 'image' | 'video';
  format: string;
  bytes: number;
  width?: number;
  height?: number;
  created_at: string;
}

async function cloudinaryFetch(
  path: string,
  method: string,
  apiKey: string,
  apiSecret: string,
  body?: Record<string, string>,
) {
  const auth = Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
  const res = await fetch(path, {
    method,
    headers: {
      Authorization: `Basic ${auth}`,
      ...(body ? { 'Content-Type': 'application/json' } : {}),
    },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return res;
}

// GET /api/cloudinary/media — list all images and videos
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const settings = await getSettings();
  const cloudName = settings['cloudinary_cloud_name'];
  const apiKey = settings['cloudinary_api_key'];
  const apiSecret = settings['cloudinary_api_secret'];

  if (!cloudName || !apiKey || !apiSecret) {
    return NextResponse.json({ error: 'Cloudinary credentials not configured in Settings' }, { status: 400 });
  }

  const base = `https://api.cloudinary.com/v1_1/${cloudName}`;

  const [imgRes, vidRes] = await Promise.all([
    cloudinaryFetch(`${base}/resources/image?max_results=200&direction=desc`, 'GET', apiKey, apiSecret),
    cloudinaryFetch(`${base}/resources/video?max_results=200&direction=desc`, 'GET', apiKey, apiSecret),
  ]);

  const [imgData, vidData] = await Promise.all([
    imgRes.json() as Promise<{ resources?: CloudinaryResource[]; error?: { message: string } }>,
    vidRes.json() as Promise<{ resources?: CloudinaryResource[]; error?: { message: string } }>,
  ]);

  if (imgData.error) return NextResponse.json({ error: imgData.error.message }, { status: 500 });
  if (vidData.error) return NextResponse.json({ error: vidData.error.message }, { status: 500 });

  const images = (imgData.resources ?? []).map(r => ({ ...r, resource_type: 'image' as const }));
  const videos = (vidData.resources ?? []).map(r => ({ ...r, resource_type: 'video' as const }));

  const all = [...images, ...videos].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime(),
  );

  return NextResponse.json({ resources: all, total: all.length });
}

// DELETE /api/cloudinary/media — delete a single asset
export async function DELETE(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { public_id, resource_type } = await req.json() as { public_id: string; resource_type: string };
  if (!public_id || !resource_type) {
    return NextResponse.json({ error: 'public_id and resource_type required' }, { status: 400 });
  }

  const settings = await getSettings();
  const cloudName = settings['cloudinary_cloud_name'];
  const apiKey = settings['cloudinary_api_key'];
  const apiSecret = settings['cloudinary_api_secret'];

  if (!cloudName || !apiKey || !apiSecret) {
    return NextResponse.json({ error: 'Cloudinary credentials not configured in Settings' }, { status: 400 });
  }

  const auth = Buffer.from(`${apiKey}:${apiSecret}`).toString('base64');
  const url = `https://api.cloudinary.com/v1_1/${cloudName}/resources/${resource_type}?public_ids[]=${encodeURIComponent(public_id)}`;

  const res = await fetch(url, {
    method: 'DELETE',
    headers: { Authorization: `Basic ${auth}` },
  });

  const data = await res.json() as { deleted?: Record<string, string>; error?: { message: string } };
  if (!res.ok || data.error) {
    return NextResponse.json({ error: data.error?.message ?? 'Delete failed' }, { status: 500 });
  }

  return NextResponse.json({ deleted: public_id });
}
