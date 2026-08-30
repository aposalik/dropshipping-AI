import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';

export async function GET() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const weekly = db.prepare(`
    SELECT
      provider,
      SUM(cost_usd) as total,
      COUNT(*) as calls
    FROM api_usage
    WHERE created_at >= datetime('now', '-7 days')
    GROUP BY provider
  `).all() as { provider: string; total: number; calls: number }[];

  const monthly = db.prepare(`
    SELECT
      provider,
      SUM(cost_usd) as total,
      COUNT(*) as calls
    FROM api_usage
    WHERE created_at >= datetime('now', '-30 days')
    GROUP BY provider
  `).all() as { provider: string; total: number; calls: number }[];

  const allTime = db.prepare(`
    SELECT SUM(cost_usd) as total, COUNT(*) as calls FROM api_usage
  `).get() as { total: number; calls: number };

  const daily = db.prepare(`
    SELECT
      date(created_at) as day,
      SUM(cost_usd) as total
    FROM api_usage
    WHERE created_at >= datetime('now', '-30 days')
    GROUP BY day
    ORDER BY day ASC
  `).all() as { day: string; total: number }[];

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

  const byProvider = db.prepare(`
    SELECT
      provider,
      SUM(cost_usd) as total,
      COUNT(*) as calls
    FROM api_usage
    WHERE created_at >= datetime('now', '-30 days')
    GROUP BY provider
    ORDER BY total DESC
  `).all() as { provider: string; total: number; calls: number }[];

  const weeklyTotal = weekly.reduce((sum, r) => sum + (r.total || 0), 0);
  const monthlyTotal = monthly.reduce((sum, r) => sum + (r.total || 0), 0);

  return NextResponse.json({
    weeklyTotal,
    monthlyTotal,
    allTimeTotal: allTime?.total || 0,
    allTimeCalls: allTime?.calls || 0,
    dailyChart: daily,
    byFeature,
    byProvider,
  });
}
