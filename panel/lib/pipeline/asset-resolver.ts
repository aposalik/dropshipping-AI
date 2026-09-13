import {
  createStockProviders,
  searchAllProviders,
  type StockResult,
} from '@/lib/providers/stock-provider';
import type { SceneData } from '@/lib/remotion/types';

export interface StockAttribution {
  provider: string;
  assetType: string;
  assetId: string;
  assetUrl: string;
  author: string;
  license: string;
}

interface ResolvedAsset {
  sceneId: string;
  mediaUrl: string;
  thumbnailUrl: string;
  source: 'stock-video' | 'stock-image' | 'ai-image' | 'ai-video' | 'avatar' | 'graphic';
  cost: number;
  attribution?: StockAttribution;
}

interface ResolveOptions {
  settings: Record<string, string>;
  format: '9:16' | '16:9';
  generateImage?: (prompt: string) => Promise<{ url: string; cost: number }>;
  generateVideo?: (prompt: string) => Promise<{ url: string; cost: number }>;
}

export async function resolveSceneAssets(
  scenes: SceneData[],
  options: ResolveOptions
): Promise<ResolvedAsset[]> {
  const providers = createStockProviders(options.settings);
  const orientation = options.format === '9:16' ? 'portrait' as const : 'landscape' as const;
  const results: ResolvedAsset[] = [];

  for (const scene of scenes) {
    const resolved = await resolveOne(scene, providers, orientation, options);
    results.push(resolved);
  }

  return results;
}

async function resolveOne(
  scene: SceneData,
  providers: ReturnType<typeof createStockProviders>,
  orientation: 'portrait' | 'landscape',
  options: ResolveOptions
): Promise<ResolvedAsset> {
  // Graphic scenes need no external media
  if (scene.type === 'graphic') {
    return {
      sceneId: scene.id,
      mediaUrl: '',
      thumbnailUrl: '',
      source: 'graphic',
      cost: 0,
    };
  }

  // Avatar scenes are resolved separately (HeyGen pipeline)
  if (scene.type === 'avatar') {
    return {
      sceneId: scene.id,
      mediaUrl: scene.avatarVideoUrl || '',
      thumbnailUrl: '',
      source: 'avatar',
      cost: 0, // cost tracked by HeyGen usage logger
    };
  }

  // Stock-first resolution for stock/image/video scenes
  if (scene.stockQueries && scene.stockQueries.length > 0 && providers.length > 0) {
    // Try stock video first
    for (const query of scene.stockQueries) {
      const videos = await searchAllProviders(providers, query, 'video', {
        orientation,
        perPage: 10,
        minDuration: Math.max(scene.duration - 2, 2),
        maxDuration: scene.duration + 30,
      }).catch(() => [] as StockResult[]);

      if (videos.length > 0) {
        const best = videos[Math.floor(Math.random() * Math.min(videos.length, 5))];
        return {
          sceneId: scene.id,
          mediaUrl: best.url,
          thumbnailUrl: best.thumbnailUrl,
          source: 'stock-video',
          cost: 0,
          attribution: {
            provider: best.provider,
            assetType: 'video',
            assetId: best.id,
            assetUrl: best.url,
            author: best.photographer || '',
            license: best.license,
          },
        };
      }
    }

    // Fallback: stock image (will use Ken Burns)
    for (const query of scene.stockQueries) {
      const images = await searchAllProviders(providers, query, 'image', {
        orientation,
        perPage: 10,
      }).catch(() => [] as StockResult[]);

      if (images.length > 0) {
        const best = images[Math.floor(Math.random() * Math.min(images.length, 5))];
        return {
          sceneId: scene.id,
          mediaUrl: best.url,
          thumbnailUrl: best.thumbnailUrl,
          source: 'stock-image',
          cost: 0,
          attribution: {
            provider: best.provider,
            assetType: 'image',
            assetId: best.id,
            assetUrl: best.url,
            author: best.photographer || '',
            license: best.license,
          },
        };
      }
    }
  }

  // Fallback: AI image generation
  if (scene.imagePrompt && options.generateImage) {
    try {
      const { url, cost } = await options.generateImage(scene.imagePrompt);
      return {
        sceneId: scene.id,
        mediaUrl: url,
        thumbnailUrl: url,
        source: 'ai-image',
        cost,
      };
    } catch {
      // Last resort: try AI video
    }
  }

  // Last resort: AI video generation
  if (scene.videoPrompt && options.generateVideo) {
    try {
      const { url, cost } = await options.generateVideo(scene.videoPrompt);
      return {
        sceneId: scene.id,
        mediaUrl: url,
        thumbnailUrl: '',
        source: 'ai-video',
        cost,
      };
    } catch {
      // No media available
    }
  }

  return {
    sceneId: scene.id,
    mediaUrl: '',
    thumbnailUrl: '',
    source: 'stock-image',
    cost: 0,
  };
}

export function estimatePipelineCost(scenes: SceneData[], useAvatar: boolean): {
  stockCost: number;
  ttsCost: number;
  avatarCost: number;
  aiImageCost: number;
  totalCost: number;
  breakdown: Record<string, number>;
} {
  let stockScenes = 0;
  let graphicScenes = 0;
  let imageScenes = 0;
  let avatarScenes = 0;
  let videoScenes = 0;
  let totalAvatarDuration = 0;
  let totalNarrationChars = 0;

  for (const s of scenes) {
    switch (s.type) {
      case 'stock': stockScenes++; break;
      case 'graphic': graphicScenes++; break;
      case 'image': imageScenes++; break;
      case 'avatar': avatarScenes++; totalAvatarDuration += s.duration; break;
      case 'video': videoScenes++; break;
    }
    if (s.narration) totalNarrationChars += s.narration.length;
  }

  const stockCost = 0; // free
  const ttsCostVal = (totalNarrationChars / 1000) * 0.016; // Google TTS default
  const avatarCost = useAvatar ? totalAvatarDuration * 0.0165 : 0;
  const aiImageCost = imageScenes * 0.003;
  const aiVideoCost = videoScenes * 0.08 * 5; // ~5 sec avg at $0.08/s
  const totalCost = stockCost + ttsCostVal + avatarCost + aiImageCost + aiVideoCost;

  return {
    stockCost,
    ttsCost: ttsCostVal,
    avatarCost,
    aiImageCost,
    totalCost,
    breakdown: {
      stock: stockScenes,
      graphic: graphicScenes,
      image: imageScenes,
      avatar: avatarScenes,
      video: videoScenes,
      narrationChars: totalNarrationChars,
      avatarDurationSec: totalAvatarDuration,
    },
  };
}
