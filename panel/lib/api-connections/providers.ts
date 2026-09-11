export const API_CONNECTION_PROVIDERS = [
  'openai',
  'anthropic',
  'fal',
  'elevenlabs',
  'replicate',
  'grok',
  'trendtrack',
  'other',
] as const;

export type ApiConnectionProvider = typeof API_CONNECTION_PROVIDERS[number];

export function isApiConnectionProvider(value: unknown): value is ApiConnectionProvider {
  return typeof value === 'string'
    && API_CONNECTION_PROVIDERS.includes(value as ApiConnectionProvider);
}

export function parseApiConnectionProvider(value: unknown): ApiConnectionProvider | null {
  if (typeof value !== 'string') return null;
  const normalized = value.trim().toLowerCase();
  return isApiConnectionProvider(normalized) ? normalized : null;
}
