import fs from 'node:fs';
import { createClient } from '@libsql/client';

const env = {};
for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
  if (!match) continue;
  let value = match[2].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  env[match[1]] = value;
}

const db = createClient({ url: env.TURSO_DATABASE_URL, authToken: env.TURSO_AUTH_TOKEN });
const rows = await db.execute({
  sql: "SELECT key, value FROM settings WHERE key IN ('apify_api_token','tiktok_actor_id')",
  args: [],
});
const settings = Object.fromEntries(rows.rows.map(row => [String(row.key), String(row.value ?? '')]));
const token = settings.apify_api_token;
if (!token) throw new Error('Apify token is not configured in panel settings');
const actor = (settings.tiktok_actor_id || 'clockworks/tiktok-scraper').replace('/', '~');
const api = 'https://api.apify.com/v2';
const queries = [
  'pet gadget tiktok made me buy it',
  'kitchen gadget tiktok made me buy it',
  'cleaning gadget tiktok made me buy it',
  'car accessory tiktok made me buy it',
  'beauty device tiktok made me buy it',
];
const cap = 200;

const start = await fetch(`${api}/acts/${actor}/runs?maxItems=${cap}`, {
  method: 'POST',
  headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
  body: JSON.stringify({
    searchQueries: queries,
    resultsPerPage: 20,
    maxProfilesPerQuery: 1,
    shouldDownloadVideos: false,
    shouldDownloadCovers: false,
  }),
});
if (!start.ok) throw new Error(`Actor start failed: HTTP ${start.status} ${await start.text()}`);
const started = await start.json();
const runId = started.data.id;
const datasetId = started.data.defaultDatasetId;
fs.writeFileSync('_progress/tiktok-live-run.json', JSON.stringify({ runId, datasetId, queries, cap, startedAt: new Date().toISOString() }, null, 2));
console.log(`Started TikTok collection: run ${runId}`);

let status = 'READY';
for (let i = 0; i < 90; i++) {
  await new Promise(resolve => setTimeout(resolve, 10_000));
  const response = await fetch(`${api}/actor-runs/${runId}`, { headers: { Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error(`Run status failed: HTTP ${response.status}`);
  const body = await response.json();
  status = body.data.status;
  console.log(`Status: ${status}`);
  if (status === 'SUCCEEDED') break;
  if (['FAILED', 'ABORTED', 'TIMED-OUT'].includes(status)) throw new Error(`TikTok run ended: ${status}`);
}
if (status !== 'SUCCEEDED') throw new Error(`TikTok run did not finish in time: ${status}`);

const dataResponse = await fetch(`${api}/datasets/${datasetId}/items?limit=${cap}&clean=true`, {
  headers: { Authorization: `Bearer ${token}` },
});
if (!dataResponse.ok) throw new Error(`Dataset read failed: HTTP ${dataResponse.status}`);
const items = await dataResponse.json();
fs.writeFileSync('_progress/tiktok-live-raw.json', JSON.stringify(items, null, 2));
console.log(`Saved ${items.length} TikTok records to _progress/tiktok-live-raw.json`);
