import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { isApiConnectionProvider, type ApiConnectionProvider } from '@/lib/api-connections/providers';
import { decryptApiConnectionSecret } from '@/lib/api-connections/secrets';
import { TrendTrackClient } from '@/lib/trendtrack/client';

interface ApiConnectionRow {
  provider: string;
  api_key: string;
}

async function fetchBalance(provider: ApiConnectionProvider, storedApiKey: string): Promise<{ balance: number | null; unit: string }> {
  try {
    if (provider === 'trendtrack') {
      const apiKey = decryptApiConnectionSecret(storedApiKey);
      const usage = await new TrendTrackClient({ apiKey }).getUsage();
      return { balance: usage.totalRemaining, unit: 'credits' };
    }

    if (provider === 'elevenlabs') {
      const res = await fetch('https://api.elevenlabs.io/v1/user/subscription', {
        headers: { 'xi-api-key': storedApiKey },
        cache: 'no-store',
      });
      if (!res.ok) return { balance: null, unit: 'characters' };
      const data = await res.json() as { character_limit: number; character_count: number };
      const remaining = (data.character_limit || 0) - (data.character_count || 0);
      return { balance: remaining, unit: 'characters' };
    }

    if (provider === 'openai') {
      // OpenAI has no public balance endpoint — return null to show tracked spend instead.
      return { balance: null, unit: 'usd' };
    }

    return { balance: null, unit: 'usd' };
  } catch {
    return { balance: null, unit: provider === 'trendtrack' ? 'credits' : 'usd' };
  }
}

export async function POST(
  _req: Request,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session || session.role !== 'admin') {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const { id } = await params;
  const numId = parseInt(id, 10);
  if (isNaN(numId)) return NextResponse.json({ error: 'Invalid id' }, { status: 400 });

  const row = (await execute('SELECT provider, api_key FROM api_connections WHERE id = ?', [numId])).rows[0] as unknown as ApiConnectionRow | undefined;
  if (!row) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  if (!isApiConnectionProvider(row.provider)) {
    return NextResponse.json({ error: 'Unsupported API provider.' }, { status: 400 });
  }

  const { balance, unit } = await fetchBalance(row.provider, row.api_key);

  await execute(
    "UPDATE api_connections SET balance = ?, balance_unit = ?, last_checked = datetime('now') WHERE id = ?",
    [balance, unit, numId],
  );

  return NextResponse.json({ balance, unit });
}
