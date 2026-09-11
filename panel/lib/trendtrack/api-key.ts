import { execute } from '../db.ts';
import { decryptApiConnectionSecret } from '../api-connections/secrets.ts';

interface TrendTrackKeyResolverOptions {
  env?: NodeJS.ProcessEnv;
  queryLatest?: () => Promise<string | null>;
}

async function queryDecryptableTrendTrackKey(env: NodeJS.ProcessEnv): Promise<string | null> {
  // Walk stored TrendTrack rows newest-first and return the first one this
  // environment can actually decrypt. Rows encrypted in a different env
  // (local dev fallback, rotated JWT_SECRET) are skipped instead of aborting
  // the whole run — the operator can remove them from Admin → API Connections.
  const result = await execute(
    `SELECT api_key FROM api_connections
     WHERE provider = 'trendtrack'
     ORDER BY added_at DESC, id DESC
     LIMIT 8`,
  );
  for (const row of result.rows) {
    const value = row.api_key;
    if (typeof value !== 'string' || !value) continue;
    try {
      return decryptApiConnectionSecret(value, env);
    } catch {
      continue;
    }
  }
  return null;
}

/** Resolve once per request and pass the result down to every consumer. */
export async function getTrendTrackApiKey(options: TrendTrackKeyResolverOptions = {}): Promise<string | null> {
  const env = options.env ?? process.env;
  if (options.queryLatest) {
    const raw = await options.queryLatest();
    if (raw) return decryptApiConnectionSecret(raw, env);
  } else {
    const decrypted = await queryDecryptableTrendTrackKey(env);
    if (decrypted) return decrypted;
  }
  return env.TRENDTRACK_API_KEY?.trim() || null;
}
