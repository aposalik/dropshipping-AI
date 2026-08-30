import db from './db';

const TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

export function cacheGet<T>(key: string): T | null {
  const row = db
    .prepare('SELECT payload, cached_at FROM buffer_cache WHERE cache_key = ?')
    .get(key) as { payload: string; cached_at: number } | undefined;
  if (!row) return null;
  if (Date.now() - row.cached_at > TTL_MS) return null;
  try {
    return JSON.parse(row.payload) as T;
  } catch {
    return null;
  }
}

export function cacheSet(key: string, value: unknown): void {
  db.prepare(
    'INSERT OR REPLACE INTO buffer_cache (cache_key, payload, cached_at) VALUES (?, ?, ?)',
  ).run(key, JSON.stringify(value), Date.now());
}

export function cacheInvalidate(pattern: string): void {
  db.prepare("DELETE FROM buffer_cache WHERE cache_key LIKE ?").run(pattern);
}
