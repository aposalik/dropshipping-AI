import fs from 'node:fs';
import { createClient } from '@libsql/client';

for (const line of fs.readFileSync('.env.local', 'utf8').split(/\r?\n/)) {
  const match = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)$/);
  if (!match) continue;
  let value = match[2].trim();
  if ((value.startsWith('"') && value.endsWith('"')) || (value.startsWith("'") && value.endsWith("'"))) value = value.slice(1, -1);
  process.env[match[1]] = value;
}

const { crossrefPlatforms } = await import('@/lib/tiktok-analyze');
const { execute } = await import('@/lib/db');
const local = createClient({ url: 'file:data/panel.db' });
const recoveredRow = (await local.execute(
  "SELECT data_json FROM niche_scrape_sessions WHERE niche='all::tiktok' ORDER BY id DESC LIMIT 1",
)).rows[0] as { data_json?: string } | undefined;
if (!recoveredRow?.data_json) throw new Error('Recovered TikTok products not found');
const recovered = JSON.parse(String(recoveredRow.data_json)) as { products?: unknown[] };
const tiktokProducts = Array.isArray(recovered.products) ? recovered.products : [];

const metaRow = (await execute(
  "SELECT data_json FROM niche_scrape_sessions WHERE niche=? AND sources=? ORDER BY id DESC LIMIT 1",
  ['all', JSON.stringify(['meta_ads'])],
)).rows[0] as { data_json?: string } | undefined;
if (!metaRow?.data_json) throw new Error('Saved Meta products not found');
const meta = JSON.parse(String(metaRow.data_json)) as { products?: unknown[] };
const facebookProducts = Array.isArray(meta.products) ? meta.products : [];
const crossref = crossrefPlatforms(facebookProducts as never[], tiktokProducts as never[]);

await execute(`INSERT INTO niche_scrape_sessions (niche,sources,video_count,cluster_count,data_json)
VALUES (?,?,?,?,?)`, [
  'all::tiktok', JSON.stringify(['tiktok']), 60, tiktokProducts.length,
  JSON.stringify({ products: tiktokProducts, totalVideos: 60, qualifiedVideos: 6, recoveredFromDataset: 'Epfu7dbIDDIIxpPzT' }),
]);
await execute(`INSERT INTO niche_scrape_sessions (niche,sources,video_count,cluster_count,data_json)
VALUES (?,?,?,?,?)`, [
  'all', JSON.stringify(['meta_ads', 'tiktok']), 0,
  crossref.facebook.length + crossref.tiktok.length,
  JSON.stringify(crossref),
]);
console.log(JSON.stringify({ facebook: crossref.facebook.length, tiktok: crossref.tiktok.length, crossValidated: crossref.crossValidated }, null, 2));
