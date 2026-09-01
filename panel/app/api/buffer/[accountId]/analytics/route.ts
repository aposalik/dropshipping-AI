import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { execute } from '@/lib/db';
import { bufferQuery, Q_ACCOUNT } from '@/lib/buffer';
import { cacheGet, cacheSet } from '@/lib/buffer-cache';

// Correct Buffer GraphQL schema:
// - posts() takes organizationId inside PostsInput, channelIds inside filter
// - first/after are top-level query args, not inside input
// - metrics is an array of { type, value } — NOT a statistics object
const Q_CHANNEL_POSTS = `
  query GetChannelPosts($input: PostsInput!, $first: Int) {
    posts(input: $input, first: $first) {
      edges {
        node {
          id
          text
          status
          scheduledAt
          sentAt
          metrics {
            type
            value
          }
        }
      }
    }
  }
`;

type RawMetric = { type: string; value: number };

function pickMetric(metrics: RawMetric[], ...types: string[]): number {
  for (const t of types) {
    const m = metrics.find(m => m.type === t);
    if (m) return m.value ?? 0;
  }
  return 0;
}

export async function GET(req: NextRequest, { params }: { params: Promise<{ accountId: string }> }) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { accountId } = await params;
  const account = (await execute('SELECT api_key FROM buffer_accounts WHERE id = ?', [accountId])).rows[0] as unknown as { api_key: string } | undefined;
  if (!account) return NextResponse.json({ error: 'Account not found' }, { status: 404 });

  const { searchParams } = new URL(req.url);
  const channelId = searchParams.get('channelId');
  if (!channelId) return NextResponse.json({ error: 'channelId required' }, { status: 400 });

  const cacheKey = `analytics:${accountId}:${channelId}`;
  const cached = await cacheGet<{ posts: unknown[]; totals: ReturnType<typeof emptyTotals> }>(cacheKey);
  if (cached) return NextResponse.json({ ...cached, _cached: true });

  try {
    // Step 1 — get org ID (reuse cached value if available)
    const orgCacheKey = `orgid:${accountId}`;
    let orgId = await cacheGet<string>(orgCacheKey);

    if (!orgId) {
      const accResult = await bufferQuery<{
        account: { organizations: { id: string }[] };
      }>(account.api_key, Q_ACCOUNT);
      orgId = accResult.data?.account?.organizations?.[0]?.id ?? null;
      if (orgId) await cacheSet(orgCacheKey, orgId);
    }

    if (!orgId) return NextResponse.json({ posts: [], totals: emptyTotals() });

    // Step 2 — fetch posts with correct schema
    const result = await bufferQuery<{
      posts: {
        edges: {
          node: {
            id: string;
            text: string;
            status: string;
            scheduledAt: string | null;
            sentAt: string | null;
            metrics: RawMetric[] | null;
          };
        }[];
      };
    }>(account.api_key, Q_CHANNEL_POSTS, {
      input: {
        organizationId: orgId,
        filter: { channelIds: [channelId] },
      },
      first: 30,
    });

    const rawPosts = result.data?.posts?.edges?.map(e => e.node) ?? [];

    // Only posts that have metrics (i.e. actually published)
    const posts = rawPosts
      .filter(p => p.metrics && p.metrics.length > 0)
      .map(p => {
        const m = p.metrics ?? [];
        return {
          id: p.id,
          text: p.text,
          status: p.status,
          scheduledAt: p.scheduledAt,
          sentAt: p.sentAt,
          statistics: {
            impressions: pickMetric(m, 'impressions', 'views'),
            engagements: pickMetric(m, 'engagements'),
            likes: pickMetric(m, 'reactions', 'likes'),
            comments: pickMetric(m, 'comments'),
            shares: pickMetric(m, 'shares', 'reposts'),
            clicks: pickMetric(m, 'clicks'),
          },
        };
      });

    const totals = posts.reduce(
      (acc, p) => {
        const s = p.statistics;
        return {
          impressions: acc.impressions + s.impressions,
          engagements: acc.engagements + s.engagements,
          likes: acc.likes + s.likes,
          comments: acc.comments + s.comments,
          shares: acc.shares + s.shares,
          clicks: acc.clicks + s.clicks,
        };
      },
      emptyTotals(),
    );

    const response = { posts, totals };
    await cacheSet(cacheKey, response);
    return NextResponse.json(response);
  } catch (e: unknown) {
    return NextResponse.json({ error: e instanceof Error ? e.message : 'Failed' }, { status: 500 });
  }
}

function emptyTotals() {
  return { impressions: 0, engagements: 0, likes: 0, comments: 0, shares: 0, clicks: 0 };
}
