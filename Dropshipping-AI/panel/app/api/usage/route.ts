import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  // Weekly total (last 7 days)
  const weekly = db.prepare(`
    SELECT
      provider,
      SUM(cost_usd) as total,
      SUM(tokens_in) as tokens_in,
      SUM(tokens_out) as tokens_out,
      SUM(images) as images,
      COUNT(*) as calls
    FROM api_usage
    WHERE created_at >= datetime('now', '-7 days')
    GROUP BY provider
  `).all() as { provider: string; total: number; tokens_in: number; tokens_out: number; images: number; calls: number }[];

  // Monthly total (last 30 days)
  const monthly = db.prepare(`
    SELECT
      provider,
      SUM(cost_usd) as total,
      COUNT(*) as calls
    FROM api_usage
    WHERE created_at >= datetime('now', '-30 days')
    GROUP BY provider
  `).all() as { provider: string; total: number; calls: number }[];

  // Daily breakdown (last 30 days) for chart
  const daily = db.prepare(`
    SELECT
      date(created_at) as day,
      provider,
      SUM(cost_usd) as total
    FROM api_usage
    WHERE created_at >= datetime('now', '-30 days')
    GROUP BY day, provider
    ORDER BY day ASC
  `).all() as { day: string; provider: string; total: number }[];

  // Per-feature breakdown this month
  const byFeature = db.prepare(`
    SELECT
      feature,
      provider,
      SUM(cost_usd) as total,
      COUNT(*) as calls
    FROM api_usage
    WHERE created_at >= datetime('now', '-30 days')
    GROUP BY feature, provider
    ORDER BY total DESC
  `).all() as { feature: string; provider: string; total: number; calls: number }[];

  // Merge daily into chart format: [{ day, claude, openai }]
  const dayMap: Record<string, { day: string; claude: number; openai: number }> = {};
  for (const row of daily) {
    if (!dayMap[row.day]) dayMap[row.day] = { day: row.day, claude: 0, openai: 0 };
    if (row.provider === 'claude') dayMap[row.day].claude = row.total;
    if (row.provider === 'openai') dayMap[row.day].openai = row.total;
  }
  const dailyChart = Object.values(dayMap);

  const weeklyTotals = { claude: 0, openai: 0 };
  for (const r of weekly) weeklyTotals[r.provider as 'claude' | 'openai'] = r.total ?? 0;

  const monthlyTotals = { claude: 0, openai: 0 };
  for (const r of monthly) monthlyTotals[r.provider as 'claude' | 'openai'] = r.total ?? 0;

  return NextResponse.json({
    weekly: { ...weeklyTotals, total: weeklyTotals.claude + weeklyTotals.openai, details: weekly },
    monthly: { ...monthlyTotals, total: monthlyTotals.claude + monthlyTotals.openai, details: monthly },
    dailyChart,
    byFeature,
  });
}
