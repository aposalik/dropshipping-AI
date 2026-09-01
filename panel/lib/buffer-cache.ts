import { execute } from './db';
const TTL_MS = 2 * 60 * 60 * 1000; // 2 hours

export async function cacheGet<T>(key: string): Promise<T | null> {
  const result = await execute('SELECT payload, cached_at FROM buffer_cache WHERE cache_key = ?', [key]);
  const row = result.rows[0] as unknown as { payload: string; cached_at: number } | undefined;
  if (!row) return null;
  if (Date.now() - row.cached_at > TTL_MS) return null;
  try {
    return JSON.parse(row.payload) as T;
  } catch {
    return null;
  }
}

export async function cacheSet(key: string, value: unknown): Promise<void> {
  await execute(
    'INSERT OR REPLACE INTO buffer_cache (cache_key, payload, cached_at) VALUES (?, ?, ?)',
    [key, JSON.stringify(value), Date.now()]
  );
}

export async function cacheInvalidate(pattern: string): Promise<void> {
  await execute('DELETE FROM buffer_cache WHERE cache_key LIKE ?', [pattern]);
}
