// Shared video model catalog — mirrors MODEL_CATALOG in generate-sora/route.ts
// Add new models here and they appear in both Auto and Video Reference tabs.

export interface VideoModelEntry {
  id: string;
  label: string;
  provider: string;
  quality: string;
  cost: string;
  costColor: string;
  badge: string;
  badgeColor: string;
  note: string;
  disabled: boolean;
}

export interface ImageModelEntry {
  id: string;
  label: string;
  provider: string;
  cost: string;
  costColor: string;
  note: string;
}

export const IMAGE_MODELS: ImageModelEntry[] = [
  {
    id: 'gpt-image-2',
    label: 'GPT Image 2',
    provider: 'OpenAI',
    cost: '$0.08/img',
    costColor: '#f59e0b',
    note: 'High quality, great at compositing & instructions',
  },
  {
    id: 'imagen-4-ultra',
    label: 'Imagen 4 Ultra',
    provider: 'Replicate',
    cost: '$0.06/img',
    costColor: '#10b981',
    note: 'Google Imagen 4 — photorealistic, slightly cheaper',
  },
];

export const VIDEO_MODELS: VideoModelEntry[] = [
  {
    id: 'seedance-2',
    label: 'Seedance 2.0',
    provider: 'fal.ai',
    quality: '⭐ Best',
    cost: '$$$',
    costColor: '#ef4444',
    badge: 'Built-in audio',
    badgeColor: '#10b981',
    note: 'Lip-sync voice matches character appearance',
    disabled: false,
  },
  {
    id: 'kling-1.6-pro',
    label: 'Kling 1.6 Pro',
    provider: 'fal.ai',
    quality: '✅ High',
    cost: '$$',
    costColor: '#f59e0b',
    badge: 'No audio',
    badgeColor: '#6b7280',
    note: 'Cinematic quality, 5s or 10s clips',
    disabled: false,
  },
  {
    id: 'kling-1.6-std',
    label: 'Kling 1.6 Std',
    provider: 'fal.ai',
    quality: '✅ Good',
    cost: '$',
    costColor: '#10b981',
    badge: 'No audio',
    badgeColor: '#6b7280',
    note: 'Standard quality, budget option',
    disabled: false,
  },
  {
    id: 'wan-i2v',
    label: 'Wan I2V',
    provider: 'fal.ai',
    quality: '⚡ Fast',
    cost: '$',
    costColor: '#10b981',
    badge: 'No audio',
    badgeColor: '#6b7280',
    note: 'Very cheap, 480p resolution',
    disabled: false,
  },
  {
    id: 'minimax',
    label: 'Minimax Video',
    provider: 'fal.ai',
    quality: '✅ Good',
    cost: '$$',
    costColor: '#f59e0b',
    badge: 'No audio',
    badgeColor: '#6b7280',
    note: 'Smooth motion, up to 6s clips',
    disabled: false,
  },
  {
    id: 'hailuo',
    label: 'Hailuo AI',
    provider: 'fal.ai',
    quality: '✅ Good',
    cost: '$$',
    costColor: '#f59e0b',
    badge: 'No audio',
    badgeColor: '#6b7280',
    note: 'Sharp detail, realistic motion',
    disabled: false,
  },
  {
    id: 'kling-replicate-std',
    label: 'Kling 1.6 Std (R)',
    provider: 'Replicate',
    quality: '✅ Good',
    cost: '$',
    costColor: '#10b981',
    badge: 'No audio',
    badgeColor: '#6b7280',
    note: 'Kling 1.6 Standard via Replicate — $0.05/s, 5s or 10s clips',
    disabled: false,
  },
  {
    id: 'grok-imagine-video',
    label: 'Grok Imagine 1.5',
    provider: 'fal.ai',
    quality: '✅ Good',
    cost: '$$',
    costColor: '#f59e0b',
    badge: 'Built-in audio',
    badgeColor: '#10b981',
    note: 'xAI Grok video via fal.ai — 480p, $0.08/s, audio built-in',
    disabled: false,
  },
  {
    id: 'grok-video',
    label: 'Grok Video',
    provider: 'xAI',
    quality: '🔜 Soon',
    cost: '—',
    costColor: '#6b7280',
    badge: 'Coming soon',
    badgeColor: '#6b7280',
    note: 'xAI direct API — use Grok Imagine 1.5 above instead',
    disabled: true,
  },
  {
    id: 'sora',
    label: 'Sora',
    provider: 'OpenAI',
    quality: '🔜 Soon',
    cost: '—',
    costColor: '#6b7280',
    badge: 'Coming soon',
    badgeColor: '#6b7280',
    note: 'OpenAI API key required',
    disabled: true,
  },
];

export function modelHasAudio(modelId: string): boolean {
  const m = VIDEO_MODELS.find(v => v.id === modelId);
  return m?.badge === 'Built-in audio';
}

// $/s by model — used for client-side cost estimates
export const MODEL_COST_PER_SEC: Record<string, number> = {
  'seedance-2':           0.14,  // 720p
  'kling-1.6-pro':        0.10,
  'kling-1.6-std':        0.06,
  'kling-replicate-std':  0.05,  // Replicate
  'wan-i2v':              0.02,
  'minimax':              0.05,
  'hailuo':               0.05,
  'grok-imagine-video':   0.08,  // 480p — confirmed
};

// Cost of the GPT Image composite call (avatar + product → one reference frame)
export const COMPOSITE_IMAGE_COST = 0.08; // gpt-image-2 high quality

export function estimateVideoCost(
  videoModel: string,
  totalSec: number,
  withComposite: boolean,
): { clips: number; composite: number; total: number } {
  const perSec = MODEL_COST_PER_SEC[videoModel] ?? 0.08;
  const clips = perSec * totalSec;
  const composite = withComposite ? COMPOSITE_IMAGE_COST : 0;
  return { clips, composite, total: clips + composite };
}
