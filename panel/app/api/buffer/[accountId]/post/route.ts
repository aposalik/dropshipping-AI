import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { bufferQuery, M_CREATE_POST } from '@/lib/buffer';

export async function POST(req: NextRequest, { params }: { params: Promise<{ accountId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { accountId } = await params;
  const account = (await execute('SELECT api_key FROM buffer_accounts WHERE id = ?', [accountId])).rows[0] as unknown as { api_key: string } | undefined;
  if (!account) return NextResponse.json({ error: 'Account not found' }, { status: 404 });

  const { channelIds, text, mediaUrl, scheduledAt } = await req.json();
  if (!channelIds?.length) return NextResponse.json({ error: 'Select at least one channel' }, { status: 400 });
  if (!text?.trim() && !mediaUrl?.trim()) {
    return NextResponse.json({ error: 'Caption or media required' }, { status: 400 });
  }

  // Create one post per channel (Buffer free plan: posts are per-channel)
  const results: unknown[] = [];
  const errors: string[] = [];

  for (const channelId of channelIds) {
    const input: Record<string, unknown> = {
      channelIds: [channelId],
      text: text ?? '',
    };

    if (mediaUrl?.trim()) {
      input.media = [{ url: mediaUrl.trim() }];
    }

    if (scheduledAt) {
      input.scheduledAt = scheduledAt;
    }

    try {
      const result = await bufferQuery<{
        postCreate: {
          post: { id: string; status: string; scheduledAt: string };
          errors: { message: string }[];
        };
      }>(account.api_key, M_CREATE_POST, { input });

      const postErrors = result.data?.postCreate?.errors;
      if (postErrors?.length) {
        errors.push(`Channel ${channelId}: ${postErrors[0].message}`);
      } else {
        results.push(result.data?.postCreate?.post);
      }
    } catch (e: unknown) {
      errors.push(`Channel ${channelId}: ${e instanceof Error ? e.message : 'failed'}`);
    }
  }

  return NextResponse.json({ results, errors });
}
