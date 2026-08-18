import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import db from '@/lib/db';
import { bufferQuery } from '@/lib/buffer';

const Q_CHANNEL_ANALYTICS = `
  query GetChannelPosts($input: PostsInput!) {
    posts(input: $input) {
      edges {
        node {
          id
          text
          status
          scheduledAt
          sentAt
          statistics {
            impressions
            engagements
            clicks
            reach
            likes
            comments
            shares
          }
        }
      }
    }
  }
`;

export async function GET(req: NextRequest, { params }: { params: Promise<{ accountId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { accountId } = await params;
  const account = db
    .prepare('SELECT api_key FROM buffer_accounts WHERE id = ?')
    .get(accountId) as { api_key: string } | undefined;
  if (!account) return NextResponse.json({ error: 'Account not found' }, { status: 404 });

  const { searchParams } = new URL(req.url);
  const channelId = searchParams.get('channelId');
  if (!channelId) return NextResponse.json({ error: 'channelId required' }, { status: 400 });

  try {
    const result = await bufferQuery<{
      posts: {
        edges: {
          node: {
            id: string;
            text: string;
            status: string;
            scheduledAt: string | null;
            sentAt: string | null;
            statistics: {
              impressions: number;
              engagements: number;
              clicks: number;
              reach: number;
              likes: number;
              comments: number;
              shares: number;
            };
          };
        }[];
      };
    }>(account.api_key, Q_CHANNEL_ANALYTICS, {
      input: { channelId, status: 'sent', limit: 20 },
    });

    const posts = result.data?.posts?.edges?.map(e => e.node) ?? [];

    // Aggregate totals
    const totals = posts.reduce(
      (acc, p) => {
        const s = p.statistics ?? {};
        return {
          impressions: acc.impressions + (s.impressions ?? 0),
          engagements: acc.engagements + (s.engagements ?? 0),
          likes: acc.likes + (s.likes ?? 0),
          comments: acc.comments + (s.comments ?? 0),
          shares: acc.shares + (s.shares ?? 0),
          clicks: acc.clicks + (s.clicks ?? 0),
        };
      },
      { impressions: 0, engagements: 0, likes: 0, comments: 0, shares: 0, clicks: 0 },
    );

    return NextResponse.json({ posts, totals });
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 500 });
  }
}
