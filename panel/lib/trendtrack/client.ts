import type { TrendTrackUsageSnapshot } from './types.ts';

const OFFICIAL_BASE_URL = 'https://api.trendtrack.io';
// Vercel serverless caps this route at 55s. TrendTrack's /v1/usage has been
// observed at 15-25s from Vercel cold starts, so 45s leaves headroom for a
// single retry without exceeding the route budget.
const DEFAULT_TIMEOUT_MS = 45_000;

type JsonObject = Record<string, unknown>;

export class MissingTrendTrackKeyError extends Error {
  constructor() {
    super('TrendTrack is not configured. Add a key in Admin → API Connections or configure TRENDTRACK_API_KEY on the server.');
    this.name = 'MissingTrendTrackKeyError';
  }
}

export class TrendTrackUsageError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'TrendTrackUsageError';
  }
}

export interface MeteredResult<T> {
  ok: boolean;
  status: number;
  data: T | null;
  error: string | null;
  requestId: string | null;
  before: TrendTrackUsageSnapshot;
  after: TrendTrackUsageSnapshot;
  actualCredits: number;
}

function finiteNumber(value: unknown): number | null {
  const n = Number(value);
  return Number.isFinite(n) ? n : null;
}

function object(value: unknown): JsonObject {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonObject
    : {};
}

export function normalizeUsage(payload: unknown): TrendTrackUsageSnapshot {
  const root = object(payload);
  const data = object(root.data);
  const credits = object(root.credits);
  const dataTotal = object(data.total);
  const included = object(root.includedQuota);
  const recurring = object(credits.recurring);
  const topup = object(credits.topup);
  const dataMonthly = object(data.monthly);
  const dataTopup = object(data.topUp);

  const totalRemaining = finiteNumber(credits.totalRemaining)
    ?? finiteNumber(dataTotal.remaining)
    ?? finiteNumber(credits.balance)
    ?? ((finiteNumber(recurring.remaining) ?? finiteNumber(dataMonthly.remaining) ?? 0)
      + (finiteNumber(topup.balance) ?? finiteNumber(dataTopup.remaining) ?? 0));

  return {
    totalRemaining,
    includedRemaining: finiteNumber(included.remaining)
      ?? finiteNumber(recurring.remaining)
      ?? finiteNumber(dataMonthly.remaining),
    topupRemaining: finiteNumber(topup.balance) ?? finiteNumber(dataTopup.remaining),
    requestId: typeof root.requestId === 'string' ? root.requestId : null,
    raw: payload,
  };
}

function errorMessage(payload: unknown, fallback: string): string {
  const root = object(payload);
  const nested = object(root.error);
  if (typeof nested.message === 'string') return nested.message;
  if (typeof root.message === 'string') return root.message;
  if (typeof root.error === 'string') return root.error;
  return fallback;
}

export class TrendTrackClient {
  private readonly apiKey: string;
  private readonly fetcher: typeof fetch;
  private readonly baseUrl: string;
  private readonly timeoutMs: number;

  constructor(options: {
    apiKey: string | undefined;
    fetcher?: typeof fetch;
    baseUrl?: string;
    timeoutMs?: number;
  }) {
    this.apiKey = options.apiKey?.trim() ?? '';
    this.fetcher = options.fetcher ?? fetch;
    this.baseUrl = (options.baseUrl ?? OFFICIAL_BASE_URL).replace(/\/$/, '');
    this.timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  }

  private async request(path: string, init: RequestInit = {}): Promise<Response> {
    if (!this.apiKey) throw new MissingTrendTrackKeyError();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), this.timeoutMs);
    try {
      return await this.fetcher(`${this.baseUrl}${path}`, {
        ...init,
        headers: {
          accept: 'application/json',
          Authorization: `Bearer ${this.apiKey}`,
          ...(init.body ? { 'content-type': 'application/json' } : {}),
          ...init.headers,
        },
        body: init.body != null && typeof init.body !== 'string'
          ? JSON.stringify(init.body)
          : init.body,
        cache: 'no-store',
        signal: controller.signal,
      });
    } finally {
      clearTimeout(timer);
    }
  }

  async getUsage(): Promise<TrendTrackUsageSnapshot> {
    const response = await this.request('/v1/usage');
    const payload = await response.json().catch(() => null);
    if (!response.ok) {
      throw new TrendTrackUsageError(errorMessage(payload, `TrendTrack usage check failed (${response.status})`));
    }
    return normalizeUsage(payload);
  }

  async meteredRequest<T>(path: string, options: { method?: 'GET' | 'POST'; body?: unknown } = {}): Promise<MeteredResult<T>> {
    const before = await this.getUsage();
    let response: Response | null = null;
    let payload: unknown = null;
    let requestError: unknown = null;

    try {
      response = await this.request(path, {
        method: options.method ?? 'GET',
        body: options.body == null ? undefined : JSON.stringify(options.body),
      });
      payload = await response.json().catch(() => null);
    } catch (error) {
      requestError = error;
    }

    // This check is deliberately unconditional. Empty and failed paid calls can
    // still consume credits, so billing is reconciled before any error returns.
    const after = await this.getUsage();
    const actualCredits = Math.max(0, before.totalRemaining - after.totalRemaining);

    if (requestError) {
      return {
        ok: false,
        status: 502,
        data: null,
        error: requestError instanceof Error ? requestError.message : 'TrendTrack request failed',
        requestId: after.requestId,
        before,
        after,
        actualCredits,
      };
    }

    const root = object(payload);
    const requestId = typeof root.requestId === 'string' ? root.requestId : null;
    return {
      ok: Boolean(response?.ok),
      status: response?.status ?? 502,
      data: response?.ok ? payload as T : null,
      error: response?.ok ? null : errorMessage(payload, `TrendTrack request failed (${response?.status ?? 502})`),
      requestId,
      before,
      after,
      actualCredits,
    };
  }
}
