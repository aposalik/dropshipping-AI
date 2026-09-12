import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import {
  createTTSProvider,
  type WordTiming,
  type TTSResult,
} from '@/lib/providers/tts-provider';
import { logTTSUsage } from '@/lib/usage';

// ── Types ────────────────────────────────────────────────────────────────────

interface SceneSegment {
  sceneIndex: number;
  text: string;
  startMs: number;
  endMs: number;
  durationMs: number;
  wordTimings: WordTiming[];
}

interface TTSResponse {
  audioBase64: string;
  mimeType: string;
  totalDurationMs: number;
  wordTimings: WordTiming[];
  segments: SceneSegment[];
  provider: string;
  charCount: number;
  estimatedCost: number;
}

// ── POST /api/preplarge/generate-tts ─────────────────────────────────────────
// Takes full narration text (or per-scene narrations), generates a single
// continuous audio file with word-level timings, then splits timings into
// per-scene segments for Remotion composition.

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json();
  const {
    scenes,       // Array<{ narration: string }> — per-scene narration texts
    fullScript,   // OR a single string for the whole video narration
    provider: providerId = 'google-tts',
    language = 'tr',
    voice,
    speed = 1.0,
  } = body;

  // Build the full text from scenes or use provided script
  let narrationTexts: string[];
  if (scenes && Array.isArray(scenes)) {
    narrationTexts = scenes.map((s: { narration: string }) => s.narration).filter(Boolean);
  } else if (fullScript && typeof fullScript === 'string') {
    narrationTexts = [fullScript];
  } else {
    return NextResponse.json({ error: 'scenes[] or fullScript required' }, { status: 400 });
  }

  if (narrationTexts.length === 0) {
    return NextResponse.json({ error: 'No narration text provided' }, { status: 400 });
  }

  const settings = await getSettings();

  let ttsProvider;
  try {
    ttsProvider = createTTSProvider(providerId, settings);
  } catch (e: any) {
    return NextResponse.json({ error: e.message }, { status: 400 });
  }

  // Generate speech for the full concatenated text so the voice is continuous
  const fullText = narrationTexts.join(' ');
  const charCount = fullText.length;

  let result: TTSResult;
  try {
    result = await ttsProvider.generateSpeech(fullText, {
      language,
      voice,
      speed,
    });
  } catch (e: any) {
    return NextResponse.json({ error: `TTS generation failed: ${e.message}` }, { status: 500 });
  }

  // Log usage
  await logTTSUsage(charCount, providerId).catch(() => {});

  // Split word timings into per-scene segments
  const segments = splitIntoSegments(narrationTexts, result.wordTimings, result.durationMs);

  const response: TTSResponse = {
    audioBase64: result.audio.toString('base64'),
    mimeType: result.mimeType,
    totalDurationMs: result.durationMs,
    wordTimings: result.wordTimings,
    segments,
    provider: providerId,
    charCount,
    estimatedCost: estimateCost(charCount, providerId),
  };

  return NextResponse.json(response);
}

// ── GET /api/preplarge/generate-tts — cost estimate ──────────────────────────

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { searchParams } = new URL(req.url);
  const charCount = parseInt(searchParams.get('char_count') || '0');
  const providerId = searchParams.get('provider') || 'google-tts';

  if (charCount <= 0) {
    return NextResponse.json({ error: 'char_count required' }, { status: 400 });
  }

  return NextResponse.json({
    provider: providerId,
    charCount,
    estimatedCost: estimateCost(charCount, providerId),
    estimatedDurationMs: Math.round((charCount / 15) * 1000 / (150 / 60)), // ~15 chars/sec at 150wpm
  });
}

// ── Helpers ──────────────────────────────────────────────────────────────────

function estimateCost(charCount: number, providerId: string): number {
  const rates: Record<string, number> = {
    'google-tts': 0.016,
    'elevenlabs': 0.30,
  };
  const per1k = rates[providerId] || 0.016;
  return (charCount / 1000) * per1k;
}

function splitIntoSegments(
  narrationTexts: string[],
  wordTimings: WordTiming[],
  totalDurationMs: number
): SceneSegment[] {
  if (narrationTexts.length <= 1) {
    return [{
      sceneIndex: 0,
      text: narrationTexts[0] || '',
      startMs: 0,
      endMs: totalDurationMs,
      durationMs: totalDurationMs,
      wordTimings,
    }];
  }

  // Map each scene's words to their timing ranges.
  // The full text was concatenated with spaces, so word timings are sequential.
  const segments: SceneSegment[] = [];
  let wordIdx = 0;

  for (let i = 0; i < narrationTexts.length; i++) {
    const sceneWords = narrationTexts[i].split(/\s+/).filter(Boolean);
    const sceneWordTimings: WordTiming[] = [];

    for (let w = 0; w < sceneWords.length && wordIdx < wordTimings.length; w++, wordIdx++) {
      sceneWordTimings.push(wordTimings[wordIdx]);
    }

    const startMs = sceneWordTimings.length > 0 ? sceneWordTimings[0].startMs : 0;
    const endMs = sceneWordTimings.length > 0
      ? sceneWordTimings[sceneWordTimings.length - 1].endMs
      : 0;

    segments.push({
      sceneIndex: i,
      text: narrationTexts[i],
      startMs,
      endMs,
      durationMs: endMs - startMs,
      wordTimings: sceneWordTimings,
    });
  }

  return segments;
}
