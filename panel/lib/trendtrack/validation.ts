import type { WinningResearchMode } from './types.ts';

export interface WinningRunInput {
  niche: string;
  market: string;
  month: string;
  monthEnd: string;
  mode: WinningResearchMode;
  creditCap: number;
}

export type ValidationResult =
  | { ok: true; value: WinningRunInput }
  | { ok: false; error: string };

const MARKETS = new Set(['US', 'GB', 'CA', 'AU', 'DE', 'FR', 'IT', 'ES']);
const MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;

function monthIndex(value: string): number {
  const [year, month] = value.split('-').map(Number);
  return year * 12 + month - 1;
}

export function canUseWinningProducts(
  session: { role?: string } | null,
  permissions: string[],
): boolean {
  return Boolean(session && (session.role === 'admin' || permissions.includes('niche-scraper')));
}

export function validateWinningRunInput(payload: unknown): ValidationResult {
  if (payload == null || typeof payload !== 'object' || Array.isArray(payload)) {
    return { ok: false, error: 'A JSON object is required.' };
  }
  const body = payload as Record<string, unknown>;
  const niche = typeof body.niche === 'string' ? body.niche.trim() : '';
  const market = typeof body.market === 'string' ? body.market.trim().toUpperCase() : 'US';
  const month = typeof body.month === 'string' ? body.month.trim() : '';
  const monthEnd = typeof body.monthEnd === 'string' && body.monthEnd.trim()
    ? body.monthEnd.trim() : month;
  const mode: WinningResearchMode = body.mode === 'standard' ? 'standard' : 'deep';
  const defaultCap = mode === 'standard' ? 100 : 250;
  const creditCap = body.creditCap == null ? defaultCap : Number(body.creditCap);
  const maxCap = mode === 'standard' ? 100 : 250;

  if (niche.length < 2 || niche.length > 80) return { ok: false, error: 'Niche must be 2–80 characters.' };
  if (!MARKETS.has(market)) return { ok: false, error: 'Unsupported market.' };
  if (!MONTH.test(month) || !MONTH.test(monthEnd)) return { ok: false, error: 'Months must use YYYY-MM.' };
  const start = monthIndex(month);
  const end = monthIndex(monthEnd);
  if (end < start) return { ok: false, error: 'The through month cannot be before the from month.' };
  if (end - start > 11) return { ok: false, error: 'A research range may cover at most 12 months.' };
  if (!Number.isInteger(creditCap) || creditCap < 1 || creditCap > maxCap) {
    return { ok: false, error: `Credit cap must be an integer from 1 to ${maxCap} for ${mode} mode.` };
  }

  return { ok: true, value: { niche, market, month, monthEnd, mode, creditCap } };
}

export function validateRunId(value: unknown): number | null {
  const id = Number(value);
  return Number.isInteger(id) && id > 0 ? id : null;
}
