import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { PexelsProvider } from '@/lib/providers/stock-provider';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const query = searchParams.get('query');
  const orientation = (searchParams.get('orientation') || 'portrait') as 'portrait' | 'landscape';
  const type = (searchParams.get('type') || 'image') as 'video' | 'image';

  if (!query?.trim()) return NextResponse.json({ error: 'query required' }, { status: 400 });

  const settings = await getSettings();
  const pexelsKey = settings['pexels_api_key'];
  if (!pexelsKey) return NextResponse.json({ error: 'Pexels API key not configured in Settings' }, { status: 400 });

  const provider = new PexelsProvider(pexelsKey);
  const results = type === 'video'
    ? await provider.searchVideos(query, { orientation, perPage: 6 })
    : await provider.searchImages(query, { orientation, perPage: 6 });

  if (type === 'video') {
    return NextResponse.json({ videos: results });
  }

  // Legacy format for backward compatibility
  const photos = results.map(r => ({
    id: r.id,
    url: r.url,
    thumbnail: r.previewUrl,
    photographer: r.photographer,
    alt: '',
  }));

  return NextResponse.json({ photos });
}
