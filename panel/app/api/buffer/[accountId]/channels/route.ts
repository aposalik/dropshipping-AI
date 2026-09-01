import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { bufferQuery, Q_ACCOUNT, Q_CHANNELS } from '@/lib/buffer';
import { cacheGet, cacheSet, cacheInvalidate } from '@/lib/buffer-cache';

export async function GET(req: NextRequest, { params }: { params: Promise<{ accountId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { accountId } = await params;
  const account = (await execute('SELECT api_key FROM buffer_accounts WHERE id = ?', [accountId])).rows[0] as unknown as { api_key: string } | undefined;
  if (!account) return NextResponse.json({ error: 'Account not found' }, { status: 404 });

  const bust = new URL(req.url).searchParams.get('bust') === '1';
  const cacheKey = `channels:${accountId}`;

  if (bust) {
    await cacheInvalidate(`channels:${accountId}%`);
    await cacheInvalidate(`analytics:${accountId}:%`);
  } else {
    const cached = await cacheGet<{ channels: unknown[] }>(cacheKey);
    if (cached) return NextResponse.json({ ...cached, _cached: true });
  }

  try {
    // Get org ID first (also cached separately so analytics route can reuse)
    const orgCacheKey = `orgid:${accountId}`;
    let orgId = await cacheGet<string>(orgCacheKey);

    if (!orgId) {
      const accResult = await bufferQuery<{
        account: { organizations: { id: string; name: string }[] };
      }>(account.api_key, Q_ACCOUNT);
      orgId = accResult.data?.account?.organizations?.[0]?.id ?? null;
      if (orgId) await cacheSet(orgCacheKey, orgId);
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
    await cacheSet(cacheKey, response);
    return NextResponse.json(response);
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 500 });
  }
}
