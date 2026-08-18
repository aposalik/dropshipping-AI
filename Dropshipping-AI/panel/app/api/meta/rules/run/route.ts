import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { getCampaigns, enrichCampaign } from '@/lib/meta-ads';

function getSetting(key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? '';
}

function hasOpenAlert(campaignId: string, type: string): boolean {
  return !!db.prepare(
    'SELECT id FROM ad_alerts WHERE campaign_id = ? AND type = ? AND resolved = 0',
  ).get(campaignId, type);
}

function createAlert(type: string, level: string, campaignId: string, message: string) {
  db.prepare(
    'INSERT INTO ad_alerts (type, level, campaign_id, message) VALUES (?, ?, ?, ?)',
  ).run(type, level, campaignId, message);
}

export async function POST(_req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rawAccountId = getSetting('meta_account_id').replace(/^act_/, '').trim();
  const token = getSetting('meta_system_user_token').trim();

  if (!rawAccountId || !token) {
    return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  }

  try {
    const raw = await getCampaigns(rawAccountId, token, 'last_7d');
    const campaigns = raw.map(enrichCampaign);
    let created = 0;

    for (const c of campaigns) {
      const spend = parseFloat(c.spend);
      const roas = parseFloat(c.roas);
      const freq = parseFloat(c.frequency);

      // ROAS Floor: spend > $10 and ROAS < 1.5
      if (spend > 10 && roas > 0 && roas < 1.5 && !hasOpenAlert(c.id, 'roas_floor')) {
        createAlert(
          'roas_floor', 'critical', c.id,
          `"${c.name}" has ROAS ${c.roas}x on $${c.spend} spend — below the 1.5x floor. Consider pausing or changing the creative.`,
        );
        created++;
      }

      // Creative Fatigue: frequency > 3.0
      if (freq > 3.0 && !hasOpenAlert(c.id, 'creative_fatigue')) {
        createAlert(
          'creative_fatigue', 'warning', c.id,
          `"${c.name}" has frequency ${c.frequency} — your audience is seeing this ad too often. Refresh the creative.`,
        );
        created++;
      }

      // Budget Pacing: spent > 80% of daily budget
      if (c.daily_budget) {
        const daily = parseFloat(c.daily_budget);
        if (daily > 0 && spend > daily * 0.8 && !hasOpenAlert(c.id, 'budget_pacing')) {
          createAlert(
            'budget_pacing', 'warning', c.id,
            `"${c.name}" has spent $${c.spend} of $${c.daily_budget} daily budget (${Math.round((spend / daily) * 100)}%). Delivery may slow or stop today.`,
          );
          created++;
        }
      }

      // Zero Delivery: active campaign with no spend and near-zero impressions
      if (c.status === 'ACTIVE' && spend === 0 && c.impressions < 100 && !hasOpenAlert(c.id, 'zero_delivery')) {
        createAlert(
          'zero_delivery', 'critical', c.id,
          `"${c.name}" is ACTIVE but has $0 spend and ${c.impressions} impressions over 7 days — check for delivery issues, payment failures, or policy flags.`,
        );
        created++;
      }
    }

    return NextResponse.json({ ok: true, created, campaigns_checked: campaigns.length });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Rule check failed' },
      { status: 500 },
    );
  }
}
