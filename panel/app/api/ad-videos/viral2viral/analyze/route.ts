import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

export const maxDuration = 300; // allow up to 5 min for large video downloads + Google File API processing

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

const ANALYSIS_PROMPT = `You are a viral UGC ad analyst. Analyze this video and return a JSON scene breakdown so we can recreate its structure for a different product.

Return ONLY this JSON — no markdown, no extra text:
{
  "hookStyle": "How the ad opens (e.g. direct-to-camera, POV, action shot, text reveal)",
  "totalDuration": <number in seconds>,
  "pacing": "fast / medium / slow — and what creates that rhythm",
  "emotionalArc": "The emotional journey (e.g. curiosity → surprise → desire → action)",
  "ctaStyle": "How the ad ends and what it asks the viewer to do",
  "visualStyle": "Camera style, lighting, setting, energy, color palette",
  "creatorType": "Who presents — gender, approximate age, energy, authenticity style",
  "scenes": [
    {
      "number": 1,
      "type": "hook",
      "duration": 5,
      "visualDescription": "What the camera shows — setting, action, framing",
      "spokenContent": "Exact words spoken, or empty string if none"
    }
  ],
  "keyInsights": ["3–5 specific techniques that make this ad effective — be precise"]
}

Scene types: hook, problem, solution, proof, testimonial, product, cta
Analyze every distinct scene change. Be precise about durations.`;

// POST /api/ad-videos/viral2viral/analyze
// Body: { cloudinaryUrl: string }
// Downloads the video from Cloudinary, uploads to Google File API, calls Gemini 2.5 Flash
export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { cloudinaryUrl } = await req.json() as { cloudinaryUrl: string };
  if (!cloudinaryUrl) return NextResponse.json({ error: 'cloudinaryUrl required' }, { status: 400 });

  const settings = getSettings();
  const geminiKey = settings['gemini_api_key'];
  if (!geminiKey) return NextResponse.json({ error: 'Gemini API key not set in Settings' }, { status: 400 });

  // ── Step 1: Download video from Cloudinary ────────────────────────────────
  let videoBuffer: Buffer;
  let contentType: string;
  try {
    const videoRes = await fetch(cloudinaryUrl);
    if (!videoRes.ok) throw new Error(`Cloudinary fetch failed: ${videoRes.status}`);
    contentType = videoRes.headers.get('content-type') || 'video/mp4';
    // Normalize to a Gemini-supported MIME type
    if (!contentType.startsWith('video/')) contentType = 'video/mp4';
    videoBuffer = Buffer.from(await videoRes.arrayBuffer());
  } catch (e: unknown) {
    return NextResponse.json({ error: `Failed to download video: ${e instanceof Error ? e.message : String(e)}` }, { status: 500 });
  }

  // ── Step 2: Initiate resumable upload to Google File API ──────────────────
  let uploadUrl: string;
  try {
    const initRes = await fetch(
      `https://generativelanguage.googleapis.com/upload/v1beta/files?key=${geminiKey}`,
      {
        method: 'POST',
        headers: {
          'X-Goog-Upload-Protocol': 'resumable',
          'X-Goog-Upload-Command': 'start',
          'X-Goog-Upload-Header-Content-Length': String(videoBuffer.length),
          'X-Goog-Upload-Header-Content-Type': contentType,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ file: { display_name: 'viral-reference.mp4' } }),
      }
    );
    const gotUrl = initRes.headers.get('x-goog-upload-url');
    if (!gotUrl) throw new Error(`Google File API initiation failed (${initRes.status})`);
    uploadUrl = gotUrl;
  } catch (e: unknown) {
    return NextResponse.json({ error: `Google File API init failed: ${e instanceof Error ? e.message : String(e)}` }, { status: 500 });
  }

  // ── Step 3: Upload bytes ───────────────────────────────────────────────────
  let fileUri: string;
  let fileName: string;
  let fileState: string;
  try {
    const uploadRes = await fetch(uploadUrl, {
      method: 'POST',
      headers: {
        'Content-Length': String(videoBuffer.length),
        'X-Goog-Upload-Offset': '0',
        'X-Goog-Upload-Command': 'upload, finalize',
        'Content-Type': contentType,
      },
      body: new Uint8Array(videoBuffer),
    });
    const fileData = await uploadRes.json() as { file?: { uri: string; name: string; state: string } };
    if (!fileData.file?.uri) throw new Error('No file URI returned from Google File API');
    fileUri = fileData.file.uri;
    fileName = fileData.file.name;
    fileState = fileData.file.state;
  } catch (e: unknown) {
    return NextResponse.json({ error: `Google File API upload failed: ${e instanceof Error ? e.message : String(e)}` }, { status: 500 });
  }

  // ── Step 4: Poll until ACTIVE ─────────────────────────────────────────────
  let attempts = 0;
  while (fileState !== 'ACTIVE' && attempts < 60) {
    await new Promise(r => setTimeout(r, 3000));
    try {
      const statusRes = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/${fileName}?key=${geminiKey}`
      );
      const statusData = await statusRes.json() as { state: string };
      fileState = statusData.state;
    } catch { /* retry */ }
    attempts++;
    if (fileState === 'FAILED') {
      return NextResponse.json({ error: 'Google File API: video processing failed' }, { status: 500 });
    }
  }
  if (fileState !== 'ACTIVE') {
    return NextResponse.json({ error: 'Google File API: video processing timed out' }, { status: 500 });
  }

  // ── Step 5: Analyze with Gemini 2.5 Flash ────────────────────────────────
  try {
    const geminiRes = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${geminiKey}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            parts: [
              { file_data: { mime_type: contentType, file_uri: fileUri } },
              { text: ANALYSIS_PROMPT },
            ],
          }],
          generation_config: { response_mime_type: 'application/json', max_output_tokens: 4096 },
        }),
      }
    );
    const geminiData = await geminiRes.json() as {
      candidates?: { content: { parts: { text: string }[] } }[];
      error?: { message: string };
    };
    if (geminiData.error) throw new Error(geminiData.error.message);
    const raw = geminiData.candidates?.[0]?.content?.parts?.[0]?.text ?? '';
    const clean = raw.replace(/```json\n?/g, '').replace(/```\n?/g, '').trim();
    const analysis = JSON.parse(clean);
    return NextResponse.json(analysis);
  } catch (e: unknown) {
    return NextResponse.json(
      { error: `Gemini analysis failed: ${e instanceof Error ? e.message : String(e)}` },
      { status: 500 }
    );
  }
}
