// Rewrites the seeded ugc-avatar-ad template's workflow_json so its videoPrompts
// use {voLanguage} and {countryAccent} placeholders instead of hardcoded
// "upbeat American English". Idempotent — safe to run repeatedly.

import { createClient } from '@libsql/client';
import { readFileSync } from 'fs';
import path from 'path';

const envText = readFileSync(path.join(process.cwd(), '.env.local'), 'utf-8');
const env = Object.fromEntries(
  envText.split('\n')
    .filter(l => l && !l.startsWith('#') && l.includes('='))
    .map(l => {
      const idx = l.indexOf('=');
      return [l.slice(0, idx).trim(), l.slice(idx + 1).trim().replace(/^["']|["']$/g, '')];
    }),
);

const db = createClient({
  url: env.TURSO_DATABASE_URL,
  authToken: env.TURSO_AUTH_TOKEN,
});

const newWorkflow = {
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
        "Voiceover, female voice speaking in {voLanguage} with a {countryAccent} cadence: '{voBeat1}'",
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
        "Voiceover, female voice speaking in {voLanguage} with a {countryAccent} cadence: '{voBeat2}'",
      duration: 8,
    },
  ],
  voPlan: {
    beats: ['voBeat1', 'voBeat2'],
    planPrompt:
      'Product: {productDescription}. Target market: {country}. Target VO language: {voLanguage}. Client edit notes: {userEditNotes}. ' +
      'Write a ~40-word UGC voiceover, natural conversational {voLanguage}, split into exactly two ~20-word beats. ' +
      'Beat 1 (voBeat1) = hook + product intro + start of demo. ' +
      'Beat 2 (voBeat2) = benefit + result + light close (no aggressive CTA). ' +
      'Return JSON: {"voBeat1": "...", "voBeat2": "..."}',
  },
  stitch: { reencode: true },
};

const wfString = JSON.stringify(newWorkflow);

const res = await db.execute({
  sql: 'UPDATE ugc_templates SET workflow_json = ? WHERE label = ?',
  args: [wfString, 'UGC Beauty Testimonial (Bedroom → Reveal)'],
});
console.log(`✓ Updated ${res.rowsAffected} template(s).`);
