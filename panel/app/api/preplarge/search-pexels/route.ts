import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute, getSettings } from '@/lib/db';

interface PexelsPhoto {
  id: number;
  width: number;
  height: number;
  alt: string;
  photographer: string;
  src: {
    original: string;
    large2x: string;
    large: string;
    medium: string;
    small: string;
  };
}

interface PexelsResponse {
  photos: PexelsPhoto[];
  error?: string;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const query = searchParams.get('query');
  const orientation = searchParams.get('orientation') || 'portrait';

  if (!query?.trim()) return NextResponse.json({ error: 'query required' }, { status: 400 });

  const settings = await getSettings();
  const pexelsKey = settings['pexels_api_key'];
  if (!pexelsKey) return NextResponse.json({ error: 'Pexels API key not configured in Settings' }, { status: 400 });

  const params = new URLSearchParams({
    query,
    orientation,
    per_page: '6',
    size: 'large',
  });

  const res = await fetch(`https://api.pexels.com/v1/search?${params}`, {
    headers: { Authorization: pexelsKey },
  });

  const data = await res.json() as PexelsResponse;
  if (!res.ok || data.error) {
    return NextResponse.json({ error: data.error || `Pexels error ${res.status}` }, { status: 500 });
  }

  const photos = (data.photos || []).map(p => ({
    id: p.id,
    url: p.src.large2x || p.src.large,
    thumbnail: p.src.medium,
    photographer: p.photographer,
    alt: p.alt,
  }));

  return NextResponse.json({ photos });
}
