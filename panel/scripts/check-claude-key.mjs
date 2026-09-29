/* Deep-diagnose the Claude key.
   - Prints full length, first/last 4 chars
   - Detects hidden whitespace/newline
   - Tries the raw value
   - Tries a trimmed version
   - Also checks if the value is a JSON-wrapped string, etc.
*/
import { createClient } from '@libsql/client';
import { config } from 'dotenv';
config({ path: '.env.local' });

const db = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

const r = await db.execute(`SELECT value FROM settings WHERE key = 'claude_api_key'`);
const raw = r.rows[0]?.value;
if (!raw) { console.log('NO claude_api_key row'); process.exit(0); }

const value = String(raw);
console.log('=== raw value diagnostics ===');
console.log('length:', value.length);
console.log('first 15:', JSON.stringify(value.slice(0, 15)));
console.log('last 8: ', JSON.stringify(value.slice(-8)));
console.log('starts with sk-ant-:', value.startsWith('sk-ant-'));

/* Hex-dump the surrounding bytes to catch invisible chars. */
const hex = (s) => [...s].map(c => c.charCodeAt(0).toString(16).padStart(2, '0')).join(' ');
console.log('first 20 bytes (hex):', hex(value.slice(0, 20)));
console.log('last 10 bytes  (hex):', hex(value.slice(-10)));

const trimmed = value.trim();
console.log('has surrounding whitespace:', trimmed.length !== value.length);
console.log('trimmed length:', trimmed.length);

async function ping(label, key) {
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      'x-api-key': key,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: 'claude-haiku-4-5-20251001',
      max_tokens: 5,
      messages: [{ role: 'user', content: 'hi' }],
    }),
  });
  const body = await r.text();
  console.log(`\n[${label}] HTTP ${r.status}`);
  console.log(body.slice(0, 300));
  return r.status;
}

/* Try raw first, then trimmed. */
await ping('raw value', value);
if (trimmed !== value) await ping('trimmed value', trimmed);

/* Cross-check: try claude-sonnet-5 model too (in case some accounts only have Sonnet). */
const r2 = await fetch('https://api.anthropic.com/v1/messages', {
  method: 'POST',
  headers: {
    'content-type': 'application/json',
    'x-api-key': trimmed,
    'anthropic-version': '2023-06-01',
  },
  body: JSON.stringify({
    model: 'claude-sonnet-5',
    max_tokens: 5,
    messages: [{ role: 'user', content: 'hi' }],
  }),
});
console.log(`\n[trimmed value on claude-sonnet-5] HTTP ${r2.status}`);
console.log((await r2.text()).slice(0, 300));

process.exit(0);
