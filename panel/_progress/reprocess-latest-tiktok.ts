import fs from 'node:fs';
import { normalizeVideo } from '@/lib/ad-sources/tiktok';
import { qualifyTikTokVideos, analyzeTikTokVideos, crossrefPlatforms } from '@/lib/tiktok-analyze';
import { execute } from '@/lib/db';

const raw = JSON.parse(fs.readFileSync('_progress/latest-tiktok-live-dataset.json', 'utf8')) as Record<string, unknown>[];
const videos = raw.map(normalizeVideo);
const qualification = await qualifyTikTokVideos(videos, 24);
const analyzed = analyzeTikTokVideos(qualification.videos);

const metaRow = (await execute(
  `SELECT data_json FROM niche_scrape_sessions
   WHERE niche = ? AND sources = ? ORDER BY id DESC LIMIT 1`,
  ['all', JSON.stringify(['meta_ads'])],
)).rows[0] as { data_json?: string } | undefined;
if (!metaRow?.data_json) throw new Error('No saved Meta-only session found');
const metaData = JSON.parse(String(metaRow.data_json)) as { products?: unknown[] };
const facebookProducts = Array.isArray(metaData.products) ? metaData.products : [];
const crossref = crossrefPlatforms(facebookProducts as never[], analyzed.products);

await execute(`
  INSERT INTO niche_scrape_sessions (niche, sources, video_count, cluster_count, data_json)
  VALUES (?, ?, ?, ?, ?)
`, [
  'all::tiktok', JSON.stringify(['tiktok']), videos.length, analyzed.products.length,
  JSON.stringify({
    products: analyzed.products,
    totalVideos: videos.length,
    qualifiedVideos: qualification.videos.length,
    productGateRejected: qualification.rejected,
    recoveredFromDataset: 'Epfu7dbIDDIIxpPzT',
  }),
]);

await execute(`
  INSERT INTO niche_scrape_sessions (niche, sources, video_count, cluster_count, data_json)
  VALUES (?, ?, ?, ?, ?)
`, [
  'all', JSON.stringify(['meta_ads', 'tiktok']), 0,
  crossref.facebook.length + crossref.tiktok.length,
  JSON.stringify(crossref),
]);

console.log(JSON.stringify({
  scraped: videos.length,
  qualifiedVideos: qualification.videos.length,
  rejected: qualification.rejected,
  tiktokProducts: analyzed.products.map(p => ({
    name: p.name,
    confidence: p.productConfidence,
    score: p.score,
    creators: p.distinctCreators,
  })),
  facebookProducts: crossref.facebook.length,
}, null, 2));
