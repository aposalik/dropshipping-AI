/* Real end-to-end ping of the two OpenAI paths the pipeline uses:
   1. gpt-4o with response_format json_object (text)
   2. gpt-4o with an image input (vision)
   Prints token counts + latency + parsed JSON so we know the adapter works. */
import { createClient } from '@libsql/client';
import { config } from 'dotenv';
config({ path: '.env.local' });

const db = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

const keyRes = await db.execute(`SELECT value FROM settings WHERE key='openai_api_key'`);
const key = keyRes.rows[0]?.value;
if (!key) { console.log('NO openai_api_key'); process.exit(1); }

async function call(model, body, label) {
  const t = Date.now();
  const r = await fetch('https://api.openai.com/v1/chat/completions', {
    method: 'POST',
    headers: { 'content-type': 'application/json', authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, response_format: { type: 'json_object' }, ...body }),
  });
  const j = await r.json();
  console.log(`[${label}] HTTP ${r.status} · ${Date.now()-t}ms`);
  if (!r.ok) { console.log(JSON.stringify(j).slice(0, 300)); return; }
  console.log(`  in=${j.usage?.prompt_tokens} out=${j.usage?.completion_tokens}`);
  console.log(`  content=${j.choices?.[0]?.message?.content?.slice(0, 200)}`);
}

console.log('=== TEST 1: gpt-4o text/json ===');
await call('gpt-4o', {
  max_tokens: 100,
  temperature: 0,
  messages: [
    { role: 'system', content: 'You output JSON with a top-level "problems" array.' },
    { role: 'user', content: 'Give me 2 dropshipping problems in the pets niche. Fields: name, painLevel (1-10).' },
  ],
}, 'text');

console.log('\n=== TEST 2: gpt-4o vision (1x1 red pixel) ===');
/* 1x1 red PNG in base64 — just proves the vision path parses. */
const redPixel = 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mNkYAAAAAYAAjCB0C8AAAAASUVORK5CYII=';
await call('gpt-4o', {
  max_tokens: 100,
  temperature: 0,
  messages: [
    { role: 'system', content: 'You output JSON with a "color" field describing the image.' },
    {
      role: 'user',
      content: [
        { type: 'text', text: 'What color is this image? Reply with JSON {"color":"..."}.' },
        { type: 'image_url', image_url: { url: `data:image/png;base64,${redPixel}` } },
      ],
    },
  ],
}, 'vision');

process.exit(0);
