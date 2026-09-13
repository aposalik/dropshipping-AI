export interface AvatarGenerationResult {
  videoId: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  videoUrl?: string;
  durationSec?: number;
  error?: string;
}

export interface AvatarGenerationOptions {
  avatarId: string;
  audioUrl?: string;
  script?: string;
  voiceId?: string;
  resolution?: '720p' | '1080p';
  aspectRatio?: '16:9' | '9:16' | '1:1';
  motionPrompt?: string;
  expressiveness?: 'low' | 'medium' | 'high';
  removeBackground?: boolean;
  callbackUrl?: string;
}

export interface PhotoAvatarResult {
  groupId: string;
  status: 'pending' | 'processing' | 'completed' | 'failed';
  avatarId?: string;
  lookId?: string;
  error?: string;
}

export interface AvatarProvider {
  id: string;
  name: string;
  createAvatar(photoUrl: string, name: string): Promise<{ avatarId: string }>;
  generateVideo(options: AvatarGenerationOptions): Promise<AvatarGenerationResult>;
  pollVideo(videoId: string): Promise<AvatarGenerationResult>;
}

// ── HeyGen Avatar III ─────────────────────────────────────────────────────────

const HEYGEN_BASE = 'https://api.heygen.com';

export class HeyGenProvider implements AvatarProvider {
  id = 'heygen';
  name = 'HeyGen Avatar III';
  private apiKey: string;

  constructor(apiKey: string) {
    this.apiKey = apiKey;
  }

  private headers(): Record<string, string> {
    return {
      'x-api-key': this.apiKey,
      'Content-Type': 'application/json',
    };
  }

  async createAvatar(photoUrl: string, name: string): Promise<{ avatarId: string }> {
    const res = await fetch(`${HEYGEN_BASE}/v3/avatars`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        type: 'photo',
        name,
        file: { type: 'url', url: photoUrl },
      }),
    });

    if (!res.ok) {
      const err = await res.text().catch(() => '');
      throw new Error(`HeyGen create avatar failed (${res.status}): ${err}`);
    }

    const data = await res.json();
    const avatarId = data.data?.avatar_item?.id;
    if (!avatarId) throw new Error('HeyGen returned no avatar ID');
    return { avatarId };
  }

  // ── Photo Avatar Registration (v2 API) ──────────────────────────

  async registerPhotoAvatar(photoUrl: string): Promise<PhotoAvatarResult> {
    const res = await fetch(`${HEYGEN_BASE}/v2/photo_avatar`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        image_url: photoUrl,
      }),
    });

    if (!res.ok) {
      const err = await res.text().catch(() => '');
      throw new Error(`HeyGen register photo avatar failed (${res.status}): ${err}`);
    }

    const data = await res.json();
    const groupId = data.data?.avatar_id;
    if (!groupId) throw new Error('HeyGen returned no photo avatar group ID');

    return {
      groupId,
      status: 'pending',
    };
  }

  async pollPhotoAvatar(groupId: string): Promise<PhotoAvatarResult> {
    const res = await fetch(`${HEYGEN_BASE}/v2/photo_avatar/${groupId}`, {
      headers: this.headers(),
    });

    if (!res.ok) {
      return { groupId, status: 'failed', error: `Poll failed (${res.status})` };
    }

    const data = await res.json();
    const avatarData = data.data;
    const status = avatarData?.status as string;

    if (status === 'completed' || status === 'ready') {
      const looks = avatarData?.looks || [];
      const firstLook = looks[0];
      return {
        groupId,
        status: 'completed',
        avatarId: avatarData?.avatar_id || groupId,
        lookId: firstLook?.id,
      };
    }

    if (status === 'failed' || status === 'error') {
      return {
        groupId,
        status: 'failed',
        error: avatarData?.error_message || avatarData?.error || 'Registration failed',
      };
    }

    return { groupId, status: 'processing' };
  }

  // ── Avatar III Video Generation ─────────────────────────────────

  async generateVideo(options: AvatarGenerationOptions): Promise<AvatarGenerationResult> {
    const body: Record<string, any> = {
      type: 'avatar',
      avatar_id: options.avatarId,
      resolution: options.resolution || '1080p',
      aspect_ratio: options.aspectRatio || '16:9',
      engine: { type: 'avatar_iii' },
    };

    if (options.audioUrl) {
      body.audio = { type: 'url', url: options.audioUrl };
    } else if (options.script && options.voiceId) {
      body.script = options.script;
      body.voice_id = options.voiceId;
    } else {
      throw new Error('Either audioUrl or script+voiceId is required');
    }

    if (options.motionPrompt) body.motion_prompt = options.motionPrompt;
    if (options.expressiveness) body.expressiveness = options.expressiveness;
    if (options.removeBackground) body.remove_background = true;
    if (options.callbackUrl) body.callback_url = options.callbackUrl;

    const res = await fetch(`${HEYGEN_BASE}/v3/videos`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify(body),
    });

    if (!res.ok) {
      const err = await res.text().catch(() => '');
      throw new Error(`HeyGen generate video failed (${res.status}): ${err}`);
    }

    const data = await res.json();
    return {
      videoId: data.data?.video_id || '',
      status: 'pending',
    };
  }

  async pollVideo(videoId: string): Promise<AvatarGenerationResult> {
    const res = await fetch(`${HEYGEN_BASE}/v3/videos/${videoId}`, {
      headers: this.headers(),
    });

    if (!res.ok) {
      return { videoId, status: 'failed', error: `Poll failed (${res.status})` };
    }

    const data = await res.json();
    const status = data.data?.status as string;

    return {
      videoId,
      status: status === 'completed' ? 'completed'
            : status === 'failed' ? 'failed'
            : status === 'processing' ? 'processing'
            : 'pending',
      videoUrl: data.data?.video_url,
      durationSec: data.data?.duration,
      error: data.data?.failure_message,
    };
  }

  // ── Talking Photo (legacy, used as fallback) ────────────────────

  async generateTalkingPhoto(
    photoUrl: string,
    audioUrl: string,
    aspectRatio: '9:16' | '16:9' = '9:16',
  ): Promise<AvatarGenerationResult> {
    const res = await fetch(`${HEYGEN_BASE}/v3/videos`, {
      method: 'POST',
      headers: this.headers(),
      body: JSON.stringify({
        type: 'image',
        image: { type: 'url', url: photoUrl },
        audio_url: audioUrl,
        aspect_ratio: aspectRatio,
      }),
    });

    if (!res.ok) {
      const err = await res.text().catch(() => '');
      throw new Error(`HeyGen image video failed (${res.status}): ${err}`);
    }

    const data = await res.json();
    const videoId = data.data?.video_id;
    if (!videoId) throw new Error('HeyGen returned no video ID');
    return { videoId, status: 'pending' };
  }

  async pollTalkingPhoto(videoId: string): Promise<AvatarGenerationResult> {
    return this.pollVideo(videoId);
  }
}

// ── Factory ───────────────────────────────────────────────────────────────────

export function createAvatarProvider(settings: Record<string, string>): HeyGenProvider | null {
  const key = settings['heygen_api_key'];
  if (!key) return null;
  return new HeyGenProvider(key);
}
