import { execute } from '../db.ts';
import { decryptApiConnectionSecret } from '../api-connections/secrets.ts';

interface TrendTrackKeyResolverOptions {
  env?: NodeJS.ProcessEnv;
  queryLatest?: () => Promise<string | null>;
}

async function queryLatestStoredKey(): Promise<string | null> {
  const result = await execute(
    `SELECT api_key FROM api_connections
     WHERE provider = 'trendtrack'
     ORDER BY added_at DESC, id DESC
     LIMIT 1`,
  );
  const value = result.rows[0]?.api_key;
  return typeof value === 'string' && value ? value : null;
}

/** Resolve once per request and pass the result down to every consumer. */
export async function getTrendTrackApiKey(options: TrendTrackKeyResolverOptions = {}): Promise<string | null> {
  const env = options.env ?? process.env;
  const stored = await (options.queryLatest ?? queryLatestStoredKey)();
  if (stored) return decryptApiConnectionSecret(stored, env);
  return env.TRENDTRACK_API_KEY?.trim() || null;
}
