/* Test every API key relevant to the niche-scraper pipeline. */
import { createClient } from '@libsql/client';
import { config } from 'dotenv';
config({ path: '.env.local' });

const db = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

async function getSetting(key) {
  const r = await db.execute({ sql: 'SELECT value FROM settings WHERE key = ?', args: [key] });
  return r.rows[0]?.value ? String(r.rows[0].value) : null;
}

async function check(label, fn) {
  try {
    const { ok, status, note } = await fn();
    console.log(`${ok ? '✅' : '❌'} ${label.padEnd(20)} HTTP ${status}${note ? ' — ' + note : ''}`);
  } catch (e) {
    console.log(`⚠️  ${label.padEnd(20)} ${e.message}`);
  }
}

/* ── Claude ── */
await check('claude_api_key', async () => {
  const key = await getSetting('claude_api_key');
  if (!key) return { ok: false, status: 'missing' };
  const r = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
    body: JSON.stringify({ model: 'claude-haiku-4-5-20251001', max_tokens: 5, messages: [{ role: 'user', content: 'hi' }] }),
  });
  return { ok: r.ok, status: r.status, note: r.ok ? 'auth ok' : (await r.text()).slice(0, 80) };
});

/* ── OpenAI ── (not used by V2 pipeline but user asked) */
await check('openai_api_key', async () => {
  const key = await getSetting('openai_api_key');
  if (!key) return { ok: false, status: 'missing' };
  const r = await fetch('https://api.openai.com/v1/models', {
    headers: { Authorization: `Bearer ${key}` },
  });
  return { ok: r.ok, status: r.status, note: r.ok ? 'auth ok' : (await r.text()).slice(0, 80) };
});

/* ── Apify ── (Meta scraping) */
await check('apify_api_token', async () => {
  const key = await getSetting('apify_api_token');
  if (!key) return { ok: false, status: 'missing' };
  const r = await fetch(`https://api.apify.com/v2/users/me?token=${encodeURIComponent(key)}`);
  return { ok: r.ok, status: r.status, note: r.ok ? 'auth ok' : (await r.text()).slice(0, 80) };
});

/* ── CJ Dropshipping ── (supplier match) */
await check('cj_api_key', async () => {
  const key = await getSetting('cj_api_key');
  if (!key) return { ok: false, status: 'missing' };
  /* CJ uses an access-token flow — a valid api_key gets a token from /authentication/getAccessToken.
     API expects email+apiKey; testing the auth endpoint is the cheapest ping. */
  const r = await fetch('https://developers.cjdropshipping.com/api2.0/v1/authentication/getAccessToken', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ email: '', apiKey: key }),
  });
  const j = await r.json();
  return { ok: j.result === true, status: r.status, note: j.message?.slice(0, 80) ?? '' };
});

process.exit(0);
