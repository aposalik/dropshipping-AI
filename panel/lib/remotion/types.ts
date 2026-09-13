import type { WordTiming } from '@/lib/providers/tts-provider';

export type SceneType = 'stock' | 'image' | 'graphic' | 'avatar' | 'video';
export type TransitionType = 'cut' | 'crossDissolve' | 'fade' | 'slideLeft' | 'slideRight';

export interface SceneData {
  id: string;
  type: SceneType;
  label: string;
  duration: number; // seconds
  narration: string;
  visualDescription: string;
  transition: TransitionType;

  // Media URLs (resolved by the asset resolver)
  libraryAssetId?: string;
  mediaUrl?: string; // primary video/image for the scene
  thumbnailUrl?: string;

  // Stock-specific
  stockQueries?: string[];

  // Avatar-specific
  avatarVideoUrl?: string;

  // Graphic-specific
  graphicData?: {
    headline?: string;
    subline?: string;
    stats?: Array<{ label: string; value: string }>;
    bullets?: string[];
    style?: 'dark' | 'light' | 'brand';
  };

  // AI generation prompts (fallback)
  imagePrompt?: string;
  videoPrompt?: string;
}

export interface VideoProjectData {
  scenes: SceneData[];
  totalDuration: number;
  fps: number;
  width: number;
  height: number;
  audioUrl?: string; // full narration audio
  wordTimings?: WordTiming[];
  musicUrl?: string;
  musicVolume?: number; // 0-1, auto-duck during speech
  brandColor?: string;
  brandLogoUrl?: string;
  [key: string]: unknown;
}

export interface RenderOptions {
  codec?: 'h264' | 'h265';
  crf?: number;
  outputFormat?: 'mp4' | 'webm';
}
