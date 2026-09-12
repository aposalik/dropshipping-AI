import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { getSetting } from '@/lib/db';

const META_API = 'https://graph.facebook.com/v21.0';

// GET /api/meta/insights-by-country?date_preset=last_7d
// Hits Meta Marketing API with breakdowns=country and aggregates rows.
// Response: { rows: [{ country: 'US', impressions, clicks, spend, purchases, purchase_value }, ...] }
export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const accountId = ((await getSetting('meta_account_id')) ?? '').replace(/^act_/, '').trim();
  const token = ((await getSetting('meta_system_user_token')) ?? '').trim();
  if (!accountId || !token) {
    return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });
  }

  const datePreset = req.nextUrl.searchParams.get('date_preset')?.trim() || 'last_7d';

  const url = new URL(`${META_API}/act_${accountId}/insights`);
  url.searchParams.set('access_token', token);
  url.searchParams.set('level', 'account');
  url.searchParams.set('date_preset', datePreset);
  url.searchParams.set('breakdowns', 'country');
  url.searchParams.set('fields', 'impressions,clicks,inline_link_clicks,spend,actions,action_values');
  url.searchParams.set('limit', '250');

  let res: Response;
  try {
    res = await fetch(url.toString(), { cache: 'no-store' });
  } catch (e) {
    return NextResponse.json({ error: `Meta API network error: ${e instanceof Error ? e.message : e}` }, { status: 500 });
  }
  const data = await res.json();
  if (!res.ok) {
    return NextResponse.json({ error: data?.error?.message ?? `Meta API error ${res.status}` }, { status: res.status });
  }

  interface Action { action_type: string; value: string }
  interface Row {
    country?: string;
    impressions?: string; clicks?: string; inline_link_clicks?: string; spend?: string;
    actions?: Action[]; action_values?: Action[];
  }

  const rows = ((data?.data ?? []) as Row[]).map(r => {
    const purchases = actionSum(r.actions, ['purchase', 'omni_purchase', 'offsite_conversion.fb_pixel_purchase']);
    const revenue = actionSum(r.action_values, ['purchase', 'omni_purchase', 'offsite_conversion.fb_pixel_purchase']);
    return {
      country: r.country ?? '??',
      impressions: parseInt(r.impressions ?? '0', 10),
      clicks: parseInt(r.inline_link_clicks ?? r.clicks ?? '0', 10),
      spend: parseFloat(r.spend ?? '0'),
      purchases,
      purchase_value: revenue,
    };
  });

  // Sort DESC by spend so the leaderboard beneath the map is useful.
  rows.sort((a, b) => b.spend - a.spend);

  return NextResponse.json({ rows });
}

function actionSum(actions: { action_type: string; value: string }[] | undefined, types: string[]): number {
  if (!actions?.length) return 0;
  const wanted = new Set(types);
  return actions
    .filter(a => wanted.has(a.action_type))
    .reduce((sum, a) => sum + parseFloat(a.value ?? '0'), 0);
}
