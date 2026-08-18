import { NextRequest, NextResponse } from 'next/server';
import { cacheGet, cacheSet } from '@/lib/buffer-cache';

const EXPLORE_URL = 'https://trends.google.com/trends/api/explore';
const MULTILINE_URL = 'https://trends.google.com/trends/api/widgetdata/multiline';

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/125.0.0.0 Safari/537.36';

function stripPrefix(text: string): string {
  return text.replace(/^\)\]\}'\n/, '').trim();
}

interface TimelineData {
  formattedTime: string;
  value: number[];
}

interface TrendResult {
  score: number;
  direction: 'rising' | 'stable' | 'declining' | 'unknown';
  data: number[];
  peak: number;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const keyword = (searchParams.get('q') ?? '').trim();
  if (!keyword) return NextResponse.json({ score: 50, direction: 'unknown', data: [], peak: 50 } satisfies TrendResult);

  const cacheKey = `trends:${keyword.toLowerCase().slice(0, 80)}`;
  const cached = cacheGet<TrendResult>(cacheKey);
  if (cached) return NextResponse.json({ ...cached, _cached: true });

  try {
    // Step 1: get widget token
    const exploreParams = new URLSearchParams({
      hl: 'en-US',
      tz: '0',
      req: JSON.stringify({
        comparisonItem: [{ keyword, geo: 'US', time: 'today 3-m' }],
        category: 0,
        property: '',
      }),
      tz: '0',
    });

    const exploreRes = await fetch(`${EXPLORE_URL}?${exploreParams}`, {
      headers: { 'User-Agent': UA, Accept: 'application/json, text/plain, */*', Referer: 'https://trends.google.com/' },
      signal: AbortSignal.timeout(8000),
    });

    if (!exploreRes.ok) throw new Error(`explore ${exploreRes.status}`);
    const exploreText = await exploreRes.text();
    const exploreData = JSON.parse(stripPrefix(exploreText));

    const widget = (exploreData.widgets ?? []).find((w: { id: string }) => w.id === 'TIMESERIES');
    if (!widget?.token) throw new Error('no timeseries widget');

    // Step 2: fetch time series values
    const mlParams = new URLSearchParams({
      hl: 'en-US',
      tz: '0',
      req: JSON.stringify(widget.request),
      token: widget.token,
      tz: '0',
    });

    const mlRes = await fetch(`${MULTILINE_URL}?${mlParams}`, {
      headers: { 'User-Agent': UA, Referer: 'https://trends.google.com/' },
      signal: AbortSignal.timeout(8000),
    });

    if (!mlRes.ok) throw new Error(`multiline ${mlRes.status}`);
    const mlText = await mlRes.text();
    const mlData = JSON.parse(stripPrefix(mlText));

    const timeline: TimelineData[] = mlData.default?.timelineData ?? [];
    const values = timeline.map((d) => d.value?.[0] ?? 0);

    if (values.length < 4) throw new Error('not enough data');

    const peak = Math.max(...values);
    const latest = values.slice(-4);
    const earlier = values.slice(-8, -4);
    const latestAvg = latest.reduce((s, v) => s + v, 0) / latest.length;
    const earlierAvg = earlier.length ? earlier.reduce((s, v) => s + v, 0) / earlier.length : latestAvg;

    const direction: TrendResult['direction'] =
      latestAvg > earlierAvg * 1.1 ? 'rising' :
      latestAvg < earlierAvg * 0.9 ? 'declining' :
      'stable';

    const score = Math.round(latestAvg);
    const result: TrendResult = { score, direction, data: values, peak };
    cacheSet(cacheKey, result);
    return NextResponse.json(result);
  } catch {
    // Return neutral fallback — don't surface errors to UI
    return NextResponse.json({ score: 50, direction: 'unknown', data: [], peak: 50 } satisfies TrendResult);
  }
}
