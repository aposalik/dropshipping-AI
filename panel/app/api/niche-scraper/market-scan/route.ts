import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { hashWithCache } from '@/lib/image-hash';
import { localizeQueries } from '@/lib/localize';
import {
  scanCountry, buildScan, TARGET_COUNTRIES, ADS_PER_GAP_CHECK,
  type CountryVerdict, type ScanTarget,
} from '@/lib/market-gap';
import { USD_PER_AD } from '@/lib/ad-sources/apify';
import type { CountryCode } from '@/lib/ad-sources/types';

/* ═══════════════════════════════════════════════════════════════
   MANUAL MARKET SCAN — "which country should we sell this in?"

   ── Why this is one country per request ────────────────────────
   Vercel Hobby kills a function at 60s. A single country is an Apify
   run polled for up to 40s plus a Trends call; five countries in one
   request is a guaranteed timeout that returns NOTHING, having already
   paid Apify for the countries it did finish.

   So the client loops. Three real benefits beyond not timing out:
     • partial results survive — a failed DE lookup still leaves GB
     • the user watches it fill in rather than staring at a spinner
     • it is the same unit the nightly cron ticks on, so both paths
       exercise the same code

   Actions:
     plan  → resolve localized terms + image hash once, cheaply, and
             tell the client which countries to ask for
     scan  → one country, one verdict
     rank  → assemble the client's collected verdicts into a MarketScan
   ═══════════════════════════════════════════════════════════════ */

export const maxDuration = 55;

interface Body {
  action?: 'plan' | 'scan' | 'rank';
  query?: string;
  name?: string;
  image?: string;
  imageHash?: string | null;
  country?: string;
  sourceCountry?: string;
  terms?: string[];
  verdicts?: CountryVerdict[];
  apifyAds?: number;
}

function isCountry(c: unknown): c is CountryCode {
  return typeof c === 'string' && (TARGET_COUNTRIES as string[]).includes(c);
}

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const body = await req.json() as Body;
  const action = body.action ?? 'plan';

  const query = String(body.query ?? '').trim();
  const name = String(body.name ?? query);
  const sourceCountry = isCountry(body.sourceCountry) ? body.sourceCountry : 'US';

  /* ── rank: no network, just assembly ── */
  if (action === 'rank') {
    const verdicts = Array.isArray(body.verdicts) ? body.verdicts : [];
    if (!verdicts.length) {
      return NextResponse.json({ error: 'No verdicts to rank' }, { status: 400 });
    }
    return NextResponse.json({
      scan: buildScan({ name }, sourceCountry, verdicts, Number(body.apifyAds ?? 0)),
    });
  }

  if (!query) {
    return NextResponse.json({ error: 'query is required' }, { status: 400 });
  }

  /* ── plan: one Haiku call + one image hash, then hand the client
         the work list. Cheap enough to run synchronously. ── */
  if (action === 'plan') {
    const countries = TARGET_COUNTRIES.filter(c => c !== sourceCountry);

    /* Never let localization or hashing fail the scan — both degrade
       into "less precise", not "no answer". */
    let terms: Partial<Record<CountryCode, string[]>> = {};
    try {
      const localized = await localizeQueries([query], countries);
      terms = localized[query.toLowerCase().trim()] ?? {};
    } catch { /* English fallback happens per-country in scanCountry */ }

    let imageHash: string | null = null;
    if (body.image) {
      try { imageHash = await hashWithCache(body.image); } catch { /* text-only match */ }
    }

    return NextResponse.json({
      countries,
      terms,
      imageHash,
      /* Shown before the user commits, per the cost discipline in
         PLAN §6 — this is a real charge, not a free lookup. */
      estimate: {
        maxAds: countries.length * ADS_PER_GAP_CHECK,
        maxUsd: Number((countries.length * ADS_PER_GAP_CHECK * USD_PER_AD).toFixed(3)),
      },
    });
  }

  /* ── scan: exactly one country ── */
  if (action === 'scan') {
    if (!isCountry(body.country)) {
      return NextResponse.json({ error: 'Unsupported country' }, { status: 400 });
    }

    const target: ScanTarget = {
      query,
      name,
      imageHash: body.imageHash ?? null,
    };
    const terms = Array.isArray(body.terms) && body.terms.length
      ? body.terms.map(String)
      : [query];

    try {
      const { verdict, apifyAds } = await scanCountry(target, body.country, terms);
      return NextResponse.json({ verdict, apifyAds });
    } catch (e) {
      /* A thrown error here means something outside the presence check
         broke. Return 500 rather than a fabricated verdict — the client
         renders it as UNKNOWN, which is the honest reading. */
      return NextResponse.json(
        { error: (e as Error).message || 'Scan failed', country: body.country },
        { status: 500 },
      );
    }
  }

  return NextResponse.json({ error: `Unknown action: ${action}` }, { status: 400 });
}
