import type { SceneData } from '../remotion/types';

export function validateSmartScenes(scenes: SceneData[], useAvatar: boolean) {
  if (!Array.isArray(scenes) || !scenes.length || scenes.length > 30) throw new Error('1–30 sahne gerekli');
  const ids = new Set<string>();
  for (const scene of scenes) {
    if (!scene || !scene.id || ids.has(scene.id)) throw new Error('Sahne kimlikleri benzersiz olmalı');
    ids.add(scene.id);
    if (scene.type !== 'stock' && !(useAvatar && scene.type === 'avatar')) throw new Error('Yalnızca stok ve avatar sahneleri destekleniyor');
    if (typeof scene.narration !== 'string' || !scene.narration.trim() || scene.narration.length > 5000) throw new Error(`${scene.label}: Seslendirme gerekli (en fazla 5000 karakter)`);
    if (!Number.isFinite(scene.duration) || scene.duration <= 0 || scene.duration > 120) throw new Error(`${scene.label}: Geçersiz süre`);
    if (!Array.isArray(scene.stockQueries) || !scene.stockQueries.length || scene.stockQueries.some(q => typeof q !== 'string' || !q.trim())) throw new Error(`${scene.label}: Stok arama terimleri gerekli`);
  }
}

export function estimateSmartCost(scenes: Array<{ type: string; duration: number; narration: string }>, provider: string) {
  const narrationChars = scenes.reduce((sum, scene) => sum + scene.narration.length, 0);
  const avatars = scenes.filter(scene => scene.type === 'avatar');
  const avatarDurationSec = avatars.reduce((sum, scene) => sum + scene.duration, 0);
  const ttsCost = narrationChars / 1000 * (provider === 'elevenlabs' ? 0.30 : 0.016);
  const avatarCost = avatarDurationSec * 0.0165;
  return { stockCost: 0, ttsCost, avatarCost, aiImageCost: 0, totalCost: ttsCost + avatarCost,
    breakdown: { stock: scenes.length - avatars.length, avatar: avatars.length, image: 0, narrationChars, avatarDurationSec } };
}

export const DELIVERY_TAGS = ['neutral', 'warmly', 'confidently', 'thoughtful', 'curious', 'excited'] as const;

// Model output selects delivery only: it cannot rewrite approved narration.
export function enhancedSpeech(text: string, tag: string) {
  if (!(DELIVERY_TAGS as readonly string[]).includes(tag)) throw new Error('Invalid speech direction');
  return tag === 'neutral' ? text : `[${tag}] ${text}`;
}

export function applyLibrarySelection(scenes: SceneData[], library: Array<{ id: string; url: string; thumbnailUrl: string }>) {
  return scenes.map(scene => {
    const asset = scene.libraryAssetId ? library.find(item => item.id === scene.libraryAssetId) : undefined;
    if (scene.libraryAssetId && !asset) throw new Error(`${scene.label}: Kütüphane videosu bulunamadı`);
    return { ...scene, mediaUrl: scene.type === 'stock' ? asset?.url : undefined, thumbnailUrl: asset?.thumbnailUrl };
  });
}
