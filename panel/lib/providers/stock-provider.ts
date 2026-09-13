export interface StockResult {
  id: string;
  provider: 'pexels' | 'pixabay' | 'coverr';
  type: 'video' | 'image';
  url: string;
  previewUrl: string;
  thumbnailUrl: string;
  width: number;
  height: number;
  duration?: number;
  photographer?: string;
  tags?: string[];
  license: string;
}

export interface StockSearchOptions {
  orientation?: 'portrait' | 'landscape';
  minDuration?: number;
  maxDuration?: number;
  perPage?: number;
  language?: string;
}

export interface StockProvider {
  id: string;
  name: string;
  searchVideos(query: string, options?: StockSearchOptions): Promise<StockResult[]>;
  searchImages(query: string, options?: StockSearchOptions): Promise<StockResult[]>;
}

// ── Pexels ────────────────────────────────────────────────────────────────────

export class PexelsProvider implements StockProvider {
  id = 'pexels';
  name = 'Pexels';
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async searchVideos(query: string, options: StockSearchOptions = {}): Promise<StockResult[]> {
    const params = new URLSearchParams({
      query,
      orientation: options.orientation || 'portrait',
      per_page: String(options.perPage || 8),
      size: 'medium',
    });

    const res = await fetch(`https://api.pexels.com/videos/search?${params}`, {
      headers: { Authorization: this.apiKey },
    });

    if (!res.ok) return [];
    const data = await res.json();

    return (data.videos || []).map((v: any) => {
      const file = v.video_files?.find((f: any) => f.quality === 'hd' || f.quality === 'sd') || v.video_files?.[0];
      return {
        id: `pexels-v-${v.id}`,
        provider: 'pexels' as const,
        type: 'video' as const,
        url: file?.link || '',
        previewUrl: v.image || '',
        thumbnailUrl: v.image || '',
        width: file?.width || v.width || 0,
        height: file?.height || v.height || 0,
        duration: v.duration || 0,
        photographer: v.user?.name || '',
        license: 'Pexels License (free for commercial use)',
      };
    }).filter((r: StockResult) => {
      if (options.minDuration && r.duration && r.duration < options.minDuration) return false;
      if (options.maxDuration && r.duration && r.duration > options.maxDuration) return false;
      return r.url !== '';
    });
  }

  async searchImages(query: string, options: StockSearchOptions = {}): Promise<StockResult[]> {
    const params = new URLSearchParams({
      query,
      orientation: options.orientation || 'portrait',
      per_page: String(options.perPage || 8),
      size: 'large',
    });

    const res = await fetch(`https://api.pexels.com/v1/search?${params}`, {
      headers: { Authorization: this.apiKey },
    });

    if (!res.ok) return [];
    const data = await res.json();

    return (data.photos || []).map((p: any) => ({
      id: `pexels-i-${p.id}`,
      provider: 'pexels' as const,
      type: 'image' as const,
      url: p.src?.large2x || p.src?.large || p.src?.original || '',
      previewUrl: p.src?.medium || '',
      thumbnailUrl: p.src?.small || '',
      width: p.width || 0,
      height: p.height || 0,
      photographer: p.photographer || '',
      license: 'Pexels License (free for commercial use)',
    }));
  }
}

// ── Pixabay ───────────────────────────────────────────────────────────────────

export class PixabayProvider implements StockProvider {
  id = 'pixabay';
  name = 'Pixabay';
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  async searchVideos(query: string, options: StockSearchOptions = {}): Promise<StockResult[]> {
    const orientation = options.orientation === 'portrait' ? 'vertical' : 'horizontal';
    const params = new URLSearchParams({
      key: this.apiKey,
      q: query,
      video_type: 'film',
      orientation,
      per_page: String(options.perPage || 8),
      safesearch: 'true',
    });

    const res = await fetch(`https://pixabay.com/api/videos/?${params}`);
    if (!res.ok) return [];
    const data = await res.json();

    return (data.hits || []).map((v: any) => {
      const medium = v.videos?.medium || v.videos?.small || {};
      const large = v.videos?.large || medium;
      return {
        id: `pixabay-v-${v.id}`,
        provider: 'pixabay' as const,
        type: 'video' as const,
        url: large.url || medium.url || '',
        previewUrl: `https://i.vimeocdn.com/video/${v.picture_id}_640x360.jpg`,
        thumbnailUrl: `https://i.vimeocdn.com/video/${v.picture_id}_200x150.jpg`,
        width: large.width || 0,
        height: large.height || 0,
        duration: v.duration || 0,
        tags: v.tags?.split(', ') || [],
        license: 'Pixabay License (free for commercial use)',
      };
    }).filter((r: StockResult) => {
      if (options.minDuration && r.duration && r.duration < options.minDuration) return false;
      if (options.maxDuration && r.duration && r.duration > options.maxDuration) return false;
      return r.url !== '';
    });
  }

  async searchImages(query: string, options: StockSearchOptions = {}): Promise<StockResult[]> {
    const orientation = options.orientation === 'portrait' ? 'vertical' : 'horizontal';
    const params = new URLSearchParams({
      key: this.apiKey,
      q: query,
      image_type: 'photo',
      orientation,
      per_page: String(options.perPage || 8),
      safesearch: 'true',
    });

    const res = await fetch(`https://pixabay.com/api/?${params}`);
    if (!res.ok) return [];
    const data = await res.json();

    return (data.hits || []).map((p: any) => ({
      id: `pixabay-i-${p.id}`,
      provider: 'pixabay' as const,
      type: 'image' as const,
      url: p.largeImageURL || p.webformatURL || '',
      previewUrl: p.webformatURL || '',
      thumbnailUrl: p.previewURL || '',
      width: p.imageWidth || 0,
      height: p.imageHeight || 0,
      tags: p.tags?.split(', ') || [],
      license: 'Pixabay License (free for commercial use)',
    }));
  }
}

// ── Unified Search ────────────────────────────────────────────────────────────

export async function searchAllProviders(
  providers: StockProvider[],
  query: string,
  type: 'video' | 'image',
  options: StockSearchOptions = {}
): Promise<StockResult[]> {
  const searches = providers.map(p =>
    type === 'video'
      ? p.searchVideos(query, options).catch(() => [] as StockResult[])
      : p.searchImages(query, options).catch(() => [] as StockResult[])
  );

  const results = await Promise.all(searches);
  const all = results.flat();

  const seen = new Set<string>();
  return all.filter(r => {
    const key = `${r.provider}-${r.id}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

// ── Factory ───────────────────────────────────────────────────────────────────

export function createStockProviders(settings: Record<string, string>): StockProvider[] {
  const providers: StockProvider[] = [];

  const pexelsKey = settings['pexels_api_key'];
  if (pexelsKey) providers.push(new PexelsProvider(pexelsKey));

  const pixabayKey = settings['pixabay_api_key'];
  if (pixabayKey) providers.push(new PixabayProvider(pixabayKey));

  return providers;
}
