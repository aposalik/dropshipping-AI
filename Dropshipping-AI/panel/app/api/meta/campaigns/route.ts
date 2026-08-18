import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { getCampaigns, enrichCampaign, type DatePreset } from '@/lib/meta-ads';

function getSetting(key: string): string {
  const row = db.prepare('SELECT value FROM settings WHERE key = ?').get(key) as { value: string } | undefined;
  return row?.value ?? '';
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const rawAccountId = getSetting('meta_account_id').replace(/^act_/, '').trim();
  const token = getSetting('meta_system_user_token').trim();

  if (!rawAccountId || !token) {
    return NextResponse.json(
      { error: 'Meta Ads not configured. Add your Account ID and System User Token in Settings.' },
      { status: 400 },
    );
  }

  const datePreset = (req.nextUrl.searchParams.get('date_preset') ?? 'last_7d') as DatePreset;

  try {
    const raw = await getCampaigns(rawAccountId, token, datePreset);
    const campaigns = raw.map(enrichCampaign);
    return NextResponse.json({ campaigns, date_preset: datePreset });
  } catch (e: unknown) {
    return NextResponse.json(
      { error: e instanceof Error ? e.message : 'Failed to fetch campaigns' },
      { status: 500 },
    );
  }
}
