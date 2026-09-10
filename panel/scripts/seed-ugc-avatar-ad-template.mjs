// One-off: seed the ugc-avatar-ad template into ugc_templates.
// Uploads /Users/abdullahsalik/Downloads/ugc-1.mp4 to Cloudinary,
// derives a poster JPG, then inserts the template row.
//
// Reads Turso + Cloudinary creds from Turso `settings` table + env.

import { createClient } from '@libsql/client';
import { createHash } from 'crypto';
import { readFileSync, existsSync } from 'fs';
import path from 'path';

const VIDEO_PATH = '/Users/abdullahsalik/Downloads/ugc-1.mp4';

// ── Load env ──────────────────────────────────────────────────────────────
const envText = readFileSync(path.join(process.cwd(), '.env.local'), 'utf-8');
const env = Object.fromEntries(
  envText.split('\n')
    .filter(l => l && !l.startsWith('#') && l.includes('='))
    .map(l => {
      const idx = l.indexOf('=');
      return [l.slice(0, idx).trim(), l.slice(idx + 1).trim().replace(/^["']|["']$/g, '')];
    }),
);

if (!env.TURSO_DATABASE_URL || !env.TURSO_AUTH_TOKEN) {
  console.error('❌ TURSO_DATABASE_URL / TURSO_AUTH_TOKEN missing from .env.local');
  process.exit(1);
}

if (!existsSync(VIDEO_PATH)) {
  console.error(`❌ Video not found at ${VIDEO_PATH}`);
  process.exit(1);
}

const db = createClient({
  url: env.TURSO_DATABASE_URL,
  authToken: env.TURSO_AUTH_TOKEN,
});

// ── Fetch Cloudinary creds ────────────────────────────────────────────────
console.log('→ Reading Cloudinary creds from settings…');
const sRes = await db.execute(
  "SELECT key, value FROM settings WHERE key IN ('cloudinary_cloud_name', 'cloudinary_api_key', 'cloudinary_api_secret')",
);
const settings = Object.fromEntries(sRes.rows.map(r => [r.key, r.value]));
const cloudName = settings.cloudinary_cloud_name;
const apiKey = settings.cloudinary_api_key;
const apiSecret = settings.cloudinary_api_secret;

if (!cloudName || !apiKey || !apiSecret) {
  console.error('❌ Cloudinary creds missing in settings. Configure them in the panel first.');
  process.exit(1);
}
console.log(`  ✓ Cloudinary: ${cloudName}`);

// ── Upload video ──────────────────────────────────────────────────────────
console.log(`→ Uploading ${VIDEO_PATH} to Cloudinary…`);
const timestamp = Math.round(Date.now() / 1000);
const folder = 'ugc-templates';
const paramsToSign = `folder=${folder}&timestamp=${timestamp}`;
const signature = createHash('sha1').update(paramsToSign + apiSecret).digest('hex');

const videoBuf = readFileSync(VIDEO_PATH);
const form = new FormData();
form.append('file', new Blob([videoBuf], { type: 'video/mp4' }), 'ugc-1.mp4');
form.append('api_key', apiKey);
form.append('timestamp', String(timestamp));
form.append('signature', signature);
form.append('folder', folder);

const uploadRes = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/video/upload`, {
  method: 'POST',
  body: form,
});
const uploadData = await uploadRes.json();
if (!uploadRes.ok) {
  console.error('❌ Cloudinary upload failed:', uploadData);
  process.exit(1);
}
const previewVideoUrl = uploadData.secure_url;
const posterUrl = `https://res.cloudinary.com/${cloudName}/video/upload/so_1/${uploadData.public_id}.jpg`;
console.log(`  ✓ ${previewVideoUrl}`);
console.log(`  ✓ poster: ${posterUrl}`);

// ── Workflow JSON codified from the ugc-avatar-ad skill ───────────────────
const workflow = {
  version: 1,
  aspectRatio: '9:16',
  scenes: [
    {
      id: 'intro',
      compositeRefs: ['avatar', 'product'],
      compositePrompt:
        'Ultra-realistic UGC-style vertical smartphone selfie photo, natural warm lighting. ' +
        'A young woman (matching the FIRST reference image exactly — same face, hair, skin, wardrobe) ' +
        'is holding {productDescription} (matching the SECOND reference image exactly — colors, materials, all components) ' +
        'beside her face, presenting it warmly to the camera with a direct-to-camera smile. ' +
        'Background: {setting}. Shot on iPhone, shallow depth of field, authentic influencer selfie, portrait 9:16. ' +
        'No text overlays, no logos, no captions. Extra client notes: {userEditNotes}',
      videoPrompt:
        "Static handheld selfie camera, no camera movement. She smiles warmly at the camera, gestures naturally with the product, " +
        "presents it clearly, then begins to demonstrate its use. Natural warm lighting, subtle head and shoulder movements as she speaks. " +
        "Voiceover, female voice, upbeat American English: '{voBeat1}'",
      duration: 8,
    },
    {
      id: 'reveal',
      compositeRefs: ['avatar', 'scene:intro'],
      compositePrompt:
        'Ultra-realistic UGC-style vertical smartphone selfie photo, natural warm lighting. ' +
        'THE SAME young woman as in the FIRST reference image (identical face, wardrobe, room, framing) ' +
        'now proudly reveals the finished result — the product effect from {productDescription} is visibly applied. ' +
        'NO product visible — the finished result is the hero. Big warm confident smile, natural showoff gesture, direct eye contact. ' +
        'Same cozy background from the reference scene 1. Shot on iPhone, shallow depth of field, authentic influencer selfie, portrait 9:16. ' +
        'No text overlays, no logos, no captions. Extra client notes: {userEditNotes}',
      videoPrompt:
        "Static handheld selfie camera, no camera movement. Continuing the same UGC beauty tutorial. She runs her hand over the result to show it off, " +
        "gives a natural playful gesture, small head tilt, big warm confident smile directly at the camera. Natural warm lighting, subtle natural movement. " +
        "Voiceover, female voice, upbeat American English: '{voBeat2}'",
      duration: 8,
    },
  ],
  voPlan: {
    beats: ['voBeat1', 'voBeat2'],
    planPrompt:
      'Product: {productDescription}. Client edit notes: {userEditNotes}. ' +
      'Write a ~40-word UGC voiceover, upbeat American English, split into exactly two ~20-word beats. ' +
      'Beat 1 (voBeat1) = hook + product intro + start of demo. ' +
      'Beat 2 (voBeat2) = benefit + result + light close (no aggressive CTA). ' +
      'Return JSON: {"voBeat1": "...", "voBeat2": "..."}',
  },
  stitch: { reencode: true },
};

const workflowJson = JSON.stringify(workflow);

// ── Insert template row ───────────────────────────────────────────────────
console.log('→ Inserting template row…');
const insertRes = await db.execute({
  sql: `INSERT INTO ugc_templates
    (label, category, preview_video_url, thumbnail_url, description, workflow_json,
     default_image_model, default_video_model, estimated_cost_usd, duration_seconds)
    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  args: [
    'UGC Beauty Testimonial (Bedroom → Reveal)',
    'ugc',
    previewVideoUrl,
    posterUrl,
    'Two-scene UGC ad from the ugc-avatar-ad skill. Intro (avatar presents product in a warm home setting) → Reveal (transformed result, product hidden). ' +
      'Perfect for beauty, hair, skincare, and any before/after product story. Gemini composites + Veo 3.1 with baked-in VO. ~16 s.',
    workflowJson,
    'gemini-3.1-flash-image',
    'veo-3.1-fast',
    2.50,
    16,
  ],
});
console.log(`  ✓ inserted template id=${insertRes.lastInsertRowid}`);

console.log('\n✅ Done. Refresh the Like Higgsfield tab.');
