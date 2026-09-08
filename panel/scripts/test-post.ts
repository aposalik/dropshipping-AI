/*
 * Standalone end-to-end harness for BOTH post modes.
 *
 * Exercises the real prompt builders and the real compositor against the real
 * OpenAI endpoints, without needing the dev server or a logged-in session.
 * Every prompt comes from lib/ — the same module the route imports — so the
 * harness cannot drift from production. Reads the API key straight from the
 * local settings DB and never prints it.
 *
 *   npx tsx scripts/test-post.ts <concept|brand|both> <reference.png> "<topic>" [out-prefix] [logo.png]
 *
 * Writes <prefix>-<mode>.png (and -raw.png for concept) into the cwd.
 */
import { readFileSync, writeFileSync } from 'fs';
import { execFileSync } from 'child_process';
import {
  buildConceptPlanPrompt, buildConceptRenderPrompt, buildVerifyPrompt,
  normalizeConceptSpec, fitStrategyFor, type ConceptSpec,
} from '../lib/concept-post';
import {
  buildPlanPrompt, buildHeroPrompt, type PostPlan,
} from '../lib/brand-plan';
import {
  composePost, normalizeSpec, outputSize, ensureFonts,
  buildBrandVerifyPrompt,
} from '../lib/post-composer';
import { fitToFormat } from '../lib/fit-format';

const [modeArg, refPath, topic, prefix = 'post-test', logoPath] = process.argv.slice(2);
const MODES = modeArg === 'both' ? ['concept', 'brand'] : [modeArg];
if (!refPath || !topic || !MODES.every(m => m === 'concept' || m === 'brand')) {
  console.error('usage: tsx scripts/test-post.ts <concept|brand|both> <reference.png> "<topic>" [out-prefix] [logo.png]');
  process.exit(1);
}

function apiKey(): string {
  const raw = execFileSync('sqlite3', [
    'data/panel.db', "select value from settings where key='openai_api_key';",
  ]).toString().trim();
  if (!raw) throw new Error('openai_api_key not found in data/panel.db');
  return raw;
}

const KEY = apiKey();
const refBytes = readFileSync(refPath);
const refDataUrl = `data:image/png;base64,${refBytes.toString('base64')}`;
const logoBuffer = logoPath ? readFileSync(logoPath) : null;
const { width, height } = outputSize('3:4');

/* ─── shared OpenAI calls ─────────────────────────────────────── */
async function chatVision(prompt: string, imageDataUrl: string): Promise<Record<string, unknown>> {
  const res = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'gpt-4o',
      max_tokens: 2048,
      temperature: 0.7,
      response_format: { type: 'json_object' },
      messages: [{
        role: 'user',
        content: [
          { type: 'image_url', image_url: { url: imageDataUrl, detail: 'high' } },
          { type: 'text', text: prompt },
        ],
      }],
    }),
  });
  const data = await res.json() as { choices?: { message: { content: string } }[]; error?: { message: string } };
  if (data.error) throw new Error(data.error.message);
  const text = data.choices?.[0]?.message?.content ?? '';
  return JSON.parse(text.match(/\{[\s\S]*\}/)![0]);
}

/* gpt-image generations: JSON body, and NO response_format — gpt-image rejects
 * that parameter outright, which is easy to reintroduce by copying the chat
 * call above. */
async function generate(prompt: string): Promise<Buffer> {
  const res = await fetch('https://api.openai.com/v1/images/generations', {
    method: 'POST',
    headers: { Authorization: `Bearer ${KEY}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: 'gpt-image-2', prompt, size: '1024x1536', quality: 'high', n: 1,
    }),
  });
  const data = await res.json() as { data?: { b64_json?: string }[]; error?: { message: string } };
  if (data.error) throw new Error(data.error.message);
  return Buffer.from(data.data![0].b64_json!, 'base64');
}

/* ─── CONCEPT ─────────────────────────────────────────────────── */
async function runConcept() {
  console.log('\n══ CONCEPT MODE ══');
  console.log('── plan ──');
  const plan = await chatVision(buildConceptPlanPrompt(topic, '3:4', true), refDataUrl);
  const spec: ConceptSpec = normalizeConceptSpec(plan.conceptSpec);

  // The two fields the whole "why does this look like an Instagram screenshot?"
  // bug turned on. Printed first, before anything else.
  console.log('  surface      :', spec.surface);
  console.log('  chrome       :', spec.chrome);
  console.log('  mechanic     :', spec.mechanic);
  console.log('  payloadSwap  :', spec.payloadSwap);
  console.log('  beat.inner   :', spec.beats.inner);
  console.log('  literals     :', JSON.stringify(spec.literalStrings));

  console.log('── render ──');
  const fd = new FormData();
  fd.append('model', 'gpt-image-1.5');
  fd.append('prompt', buildConceptRenderPrompt(spec, { hasReference: true, hasLogo: !!logoBuffer }));
  fd.append('size', '1024x1536');
  fd.append('quality', 'high');
  fd.append('n', '1');
  fd.append('input_fidelity', 'high');
  // Order matters — the prompt identifies each input by its position.
  fd.append('image[]', new Blob([new Uint8Array(refBytes)], { type: 'image/png' }), 'reference.png');
  if (logoBuffer) {
    fd.append('image[]', new Blob([new Uint8Array(logoBuffer)], { type: 'image/png' }), 'logo.png');
  }
  const imgRes = await fetch('https://api.openai.com/v1/images/edits', {
    method: 'POST', headers: { Authorization: `Bearer ${KEY}` }, body: fd,
  });
  const imgData = await imgRes.json() as { data?: { b64_json?: string }[]; error?: { message: string } };
  if (imgData.error) throw new Error(imgData.error.message);
  const raw = Buffer.from(imgData.data![0].b64_json!, 'base64');

  writeFileSync(`${prefix}-concept-raw.png`, raw);
  const png = await fitToFormat(raw, width, height, fitStrategyFor(spec.surface));
  writeFileSync(`${prefix}-concept.png`, png);
  console.log(`  wrote ${prefix}-concept.png (${(png.length / 1024).toFixed(0)} KB, ${width}x${height})`);

  console.log('── verify ──');
  const v = await chatVision(buildVerifyPrompt(spec), `data:image/png;base64,${png.toString('base64')}`);
  console.log(JSON.stringify(v, null, 2));
}

/* ─── BRAND ───────────────────────────────────────────────────── */
async function runBrand() {
  console.log('\n══ BRAND MODE ══');
  console.log('── plan ──');
  const plan = await chatVision(buildPlanPrompt(topic, '3:4', true, []), refDataUrl);
  const spec = normalizeSpec(plan.styleSpec);
  const postPlan: PostPlan = {
    headline: String(plan.headline ?? ''),
    subtext: String(plan.subtext ?? ''),
    ctaText: String(plan.ctaText ?? ''),
    heroImagePrompt: String(plan.heroImagePrompt ?? ''),
  };

  console.log('  backgroundStyle :', spec.backgroundStyle, spec.backgroundColor);
  console.log('  decor           :', spec.decorStyle, spec.decorColor);
  console.log('  subject         :', spec.subjectPlacement, spec.subjectScale);
  console.log('  archetype       :', spec.archetype, '| overlay:', spec.overlayStyle);
  console.log('  headline        :', postPlan.headline);

  console.log('── plate ──');
  let heroBuffer: Buffer;
  if (spec.backgroundStyle === 'flat-colour') {
    // No image call at all — the plate IS the colour. Making the call anyway is
    // how the old pipeline burned an image credit on a layer it discarded.
    heroBuffer = Buffer.alloc(0);
    console.log('  skipped (flat-colour)');
  } else {
    heroBuffer = await generate(buildHeroPrompt(postPlan, spec, true));
    writeFileSync(`${prefix}-brand-plate.png`, heroBuffer);
    console.log(`  wrote ${prefix}-brand-plate.png (${(heroBuffer.length / 1024).toFixed(0)} KB)`);
  }

  console.log('── compose ──');
  const fontsOk = ensureFonts();
  const copy = {
    headline: postPlan.headline, subtext: postPlan.subtext, ctaText: postPlan.ctaText,
  };
  const png = await composePost({ heroBuffer, spec, ...copy, logoBuffer, width, height });
  writeFileSync(`${prefix}-brand.png`, png);
  console.log(`  wrote ${prefix}-brand.png (${(png.length / 1024).toFixed(0)} KB, ${width}x${height}, fonts=${fontsOk})`);

  console.log('── verify ──');
  const v = await chatVision(
    buildBrandVerifyPrompt(spec, copy),
    `data:image/png;base64,${png.toString('base64')}`,
  );
  console.log(JSON.stringify(v, null, 2));
}

async function main() {
  for (const m of MODES) {
    if (m === 'concept') await runConcept();
    else await runBrand();
  }
}

main().catch(e => { console.error('FAILED:', e.message); process.exit(1); });
