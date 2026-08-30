import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

function getSettings() {
  const rows = db.prepare('SELECT key, value FROM settings').all() as { key: string; value: string }[];
  const s: Record<string, string> = {};
  rows.forEach(r => (s[r.key] = r.value));
  return s;
}

// Visit /api/debug/fal while logged in.
export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const settings = getSettings();
  const apiKey = settings['fal_api_key'];
  if (!apiKey) return NextResponse.json({ error: 'fal_api_key not set in Settings' });

  // Test the actual model used in production (Seedance 2.0 image-to-video)
  const MODEL_ID = 'bytedance/seedance-2.0/image-to-video';
  const FAL_QUEUE = 'https://queue.fal.run';
  const headers = { Authorization: `Key ${apiKey}`, 'Content-Type': 'application/json' };
  const steps: Record<string, unknown>[] = [];

  // fal.ai now expects fields at top level (no `input` wrapper)
  const requestBody = {
    prompt: 'A person smiling at the camera holding a product, natural light, UGC style.',
    image_url: 'https://v3b.fal.media/files/b/0a8eba37/Cqg-4Uwzyz4DELfceT1CF_a17e588773ec45b1a9e6f100a787b80b.jpg',
    duration: '5',
    resolution: '720p',
    generate_audio: false,
  };

  steps.push({ step: '1_submit', url: `${FAL_QUEUE}/${MODEL_ID}`, body: requestBody });

  const submitRes = await fetch(`${FAL_QUEUE}/${MODEL_ID}`, {
    method: 'POST',
    headers,
    body: JSON.stringify(requestBody),
  });

  let submitData: unknown;
  const submitText = await submitRes.text();
  try { submitData = JSON.parse(submitText); } catch { submitData = submitText; }

  steps.push({
    step: '1_submit_response',
    httpStatus: submitRes.status,
    body: submitData,
  });

  if (!submitRes.ok) return NextResponse.json({ steps, conclusion: 'SUBMIT_FAILED' });

  const d = submitData as Record<string, unknown>;
  const requestId = d['request_id'] as string | undefined;
  // Use status_url from fal's response — it strips /image-to-video from path (fal requirement)
  const statusUrl = d['status_url'] as string | undefined;
  const responseUrl = d['response_url'] as string | undefined;

  if (!requestId) return NextResponse.json({ steps, conclusion: 'NO_REQUEST_ID' });

  steps.push({ step: '1b_urls', statusUrl, responseUrl, note: 'status_url omits model variant — this is correct per fal.ai API' });

  // Poll status up to 6 times (30s total) — just to see progress
  let lastStatus = '';
  for (let i = 1; i <= 6; i++) {
    await new Promise(r => setTimeout(r, 5000));
    const pollUrl = statusUrl ?? `${FAL_QUEUE}/${MODEL_ID}/requests/${requestId}/status`;
    const statusRes = await fetch(pollUrl, { headers });
    const statusText = await statusRes.text();
    let statusData: unknown;
    try { statusData = JSON.parse(statusText); } catch { statusData = statusText; }
    lastStatus = (statusData as Record<string, unknown>)?.['status'] as string ?? '';
    steps.push({ step: `2_status_poll_${i}`, httpStatus: statusRes.status, status: lastStatus, body: statusData });
    if (lastStatus === 'COMPLETED' || lastStatus === 'FAILED') break;
  }

  if (lastStatus === 'COMPLETED' && responseUrl) {
    const resultRes = await fetch(responseUrl, { headers });
    const resultText = await resultRes.text();
    let resultData: unknown;
    try { resultData = JSON.parse(resultText); } catch { resultData = resultText; }
    steps.push({ step: '3_fetch_response_url', url: responseUrl, httpStatus: resultRes.status, body: resultData });
  }

  return NextResponse.json({ steps, requestId, statusUrl, responseUrl });
}
