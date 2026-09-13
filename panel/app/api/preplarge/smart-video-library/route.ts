import { NextRequest, NextResponse } from 'next/server';
import { createHash, randomUUID } from 'node:crypto';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';
import { listLibraryVideos, type LibraryVideo } from '@/lib/pipeline/smart-video-library';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  return NextResponse.json({ items: await listLibraryVideos(session.userId) });
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  try {
    const body = await req.json();
    const settings = await getSettings();
    const cloud = settings.cloudinary_cloud_name;
    const key = settings.cloudinary_api_key;
    const secret = settings.cloudinary_api_secret;
    if (!cloud || !key || !secret) throw new Error('Cloudinary ayarları eksik');
    const folder = `preplarge/smart-stock/${session.userId}`;
    if (body.action === 'sign') {
      const timestamp = Math.round(Date.now() / 1000);
      const publicId = randomUUID();
      const signature = createHash('sha1').update(`folder=${folder}&public_id=${publicId}&timestamp=${timestamp}` + secret).digest('hex');
      return NextResponse.json({ timestamp, signature, apiKey: key, cloudName: cloud, folder, publicId });
    }
    if (body.action !== 'save') throw new Error('Invalid action');
    const id = String(body.publicId || '');
    if (!id.startsWith(folder + '/') || id.includes('..')) throw new Error('Invalid library asset');
    const name = String(body.name || '').trim().slice(0, 120);
    const description = String(body.description || '').trim().slice(0, 2000);
    const tags = String(body.tags || '').trim().slice(0, 500);
    if (!name || !description) throw new Error('Video adı ve içerik açıklaması gerekli');
    // Verify the uploaded resource on Cloudinary; never trust client URLs/metadata.
    const verifyUrl = `https://api.cloudinary.com/v1_1/${cloud}/resources/video/upload/${id}`;
    const res = await fetch(verifyUrl, {
      headers: { Authorization: 'Basic ' + Buffer.from(`${key}:${secret}`).toString('base64') }, signal: AbortSignal.timeout(30000),
    });
    const data = await res.json();
    if (!res.ok) throw new Error(`Cloudinary API ${res.status}: ${JSON.stringify(data.error || data)}`);
    if (data.public_id !== id) throw new Error(`public_id uyuşmuyor: beklenen="${id}", dönen="${data.public_id}"`);
    if (!data.secure_url) throw new Error('Cloudinary secure_url bulunamadı');
    if (!data.width || !data.height) throw new Error(`Video boyutları eksik (${data.width}x${data.height}) — Cloudinary henüz işliyor olabilir, birkaç saniye sonra tekrar deneyin`);
    if (!(data.duration > 0)) throw new Error(`Video süresi geçersiz (${data.duration}) — Cloudinary henüz işliyor olabilir`);
    const item: LibraryVideo = { id, name, description, tags, url: data.secure_url,
      thumbnailUrl: data.secure_url.replace(/\.[^/.]+$/, '.jpg'), duration: data.duration, width: data.width, height: data.height };
    await execute('INSERT INTO smart_video_assets (public_id, user_id, payload) VALUES (?, ?, ?) ON CONFLICT(public_id) DO UPDATE SET payload = excluded.payload WHERE user_id = excluded.user_id', [id, session.userId, JSON.stringify(item)]);
    return NextResponse.json({ item });
  } catch (error) {
    return NextResponse.json({ error: error instanceof Error ? error.message : 'Upload failed' }, { status: 400 });
  }
}
