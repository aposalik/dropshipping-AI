import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { bufferQuery, Q_ACCOUNT, Q_CHANNELS } from '@/lib/buffer';
import { cacheGet, cacheSet, cacheInvalidate } from '@/lib/buffer-cache';

export async function GET(req: NextRequest, { params }: { params: Promise<{ accountId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { accountId } = await params;
  const account = db
    .prepare('SELECT api_key FROM buffer_accounts WHERE id = ?')
    .get(accountId) as { api_key: string } | undefined;
  if (!account) return NextResponse.json({ error: 'Account not found' }, { status: 404 });

  const bust = new URL(req.url).searchParams.get('bust') === '1';
  const cacheKey = `channels:${accountId}`;

  if (bust) {
    cacheInvalidate(`channels:${accountId}%`);
    cacheInvalidate(`analytics:${accountId}:%`);
  } else {
    const cached = cacheGet<{ channels: unknown[] }>(cacheKey);
    if (cached) return NextResponse.json({ ...cached, _cached: true });
  }

  try {
    // Get org ID first (also cached separately so analytics route can reuse)
    const orgCacheKey = `orgid:${accountId}`;
    let orgId = cacheGet<string>(orgCacheKey);

    if (!orgId) {
      const accResult = await bufferQuery<{
        account: { organizations: { id: string; name: string }[] };
      }>(account.api_key, Q_ACCOUNT);
      orgId = accResult.data?.account?.organizations?.[0]?.id ?? null;
      if (orgId) cacheSet(orgCacheKey, orgId);
    }

    if (!orgId) return NextResponse.json({ channels: [] });

    const chResult = await bufferQuery<{
      channels: {
        id: string;
        name: string;
        service: string;
        type: string;
        descriptor: string;
        avatar: string;
        externalLink: string | null;
        isDisconnected: boolean;
        isLocked: boolean;
        timezone: string;
      }[];
    }>(account.api_key, Q_CHANNELS, { input: { organizationId: orgId } });

    const response = { channels: chResult.data?.channels ?? [] };
    cacheSet(cacheKey, response);
    return NextResponse.json(response);
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 500 });
  }
}
