import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';

interface AlertRow {
  id: number;
  type: string;
  level: string;
  campaign_id: string | null;
  adset_id: string | null;
  message: string;
  resolved: number;
  created_at: string;
}

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  if (req.nextUrl.searchParams.get('count') === 'true') {
    const row = (await execute('SELECT COUNT(*) as n FROM ad_alerts WHERE resolved = 0')).rows[0] as unknown as { n: number };
    return NextResponse.json({ count: row.n });
  }

  const alertResult = await execute(
    'SELECT * FROM ad_alerts WHERE resolved = 0 ORDER BY created_at DESC LIMIT 50',
  );
  const alerts = alertResult.rows as unknown as AlertRow[];

  return NextResponse.json({ alerts });
}
