import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { createAvatarProvider } from '@/lib/providers/avatar-provider';
import { logHeygenUsage } from '@/lib/usage';

// ── POST /api/preplarge/generate-avatar ──────────────────────────────────────
// Submit an avatar video generation job.
// Body: { avatarId, audioUrl, resolution?, aspectRatio?, motionPrompt?, expressiveness?, removeBackground? }
// Returns: { videoId, status: 'pending' }

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const {
    avatarId,
    audioUrl,
    script,
    voiceId,
    resolution = '1080p',
    aspectRatio = '16:9',
    motionPrompt,
    expressiveness = 'medium',
    removeBackground = false,
  } = body;

  if (!avatarId) {
    return NextResponse.json({ error: 'avatarId required' }, { status: 400 });
  }
  if (!audioUrl && !(script && voiceId)) {
    return NextResponse.json({ error: 'Either audioUrl or script+voiceId required' }, { status: 400 });
  }

  const settings = await getSettings();
  const provider = createAvatarProvider(settings);
  if (!provider) {
    return NextResponse.json({ error: 'HeyGen API key not configured in Settings' }, { status: 400 });
  }

  try {
    const result = await provider.generateVideo({
      avatarId,
      audioUrl,
      script,
      voiceId,
      resolution,
      aspectRatio,
      motionPrompt,
      expressiveness,
      removeBackground,
    });

    return NextResponse.json(result);
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}

// ── GET /api/preplarge/generate-avatar?video_id=xxx ──────────────────────────
// Poll for avatar video generation status.
// Returns: { videoId, status, videoUrl?, durationSec?, error? }

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const videoId = searchParams.get('video_id');

  if (!videoId) {
    return NextResponse.json({ error: 'video_id required' }, { status: 400 });
  }

  const settings = await getSettings();
  const provider = createAvatarProvider(settings);
  if (!provider) {
    return NextResponse.json({ error: 'HeyGen API key not configured' }, { status: 400 });
  }

  try {
    const result = await provider.pollVideo(videoId);

    // Log usage when completed
    if (result.status === 'completed' && result.durationSec) {
      await logHeygenUsage(result.durationSec, 'photo_avatar').catch(() => {});
    }

    return NextResponse.json(result);
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 500 });
  }
}
