import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { bufferQuery, Q_ACCOUNT, Q_CHANNELS } from '@/lib/buffer';

export async function GET(_req: NextRequest, { params }: { params: Promise<{ accountId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { accountId } = await params;
  const account = db
    .prepare('SELECT api_key FROM buffer_accounts WHERE id = ?')
    .get(accountId) as { api_key: string } | undefined;
  if (!account) return NextResponse.json({ error: 'Account not found' }, { status: 404 });

  try {
    // Get org ID first
    const accResult = await bufferQuery<{
      account: { organizations: { id: string; name: string }[] };
    }>(account.api_key, Q_ACCOUNT);

    const orgId = accResult.data?.account?.organizations?.[0]?.id;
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

    return NextResponse.json({ channels: chResult.data?.channels ?? [] });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 500 });
  }
}
