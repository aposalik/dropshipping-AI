'use client';
import { useState, useEffect, use } from 'react';
import { useRouter } from 'next/navigation';

interface Channel {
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
}

interface PostStats {
  impressions: number;
  engagements: number;
  likes: number;
  comments: number;
  shares: number;
  clicks: number;
}

interface Post {
  id: string;
  text: string;
  status: string;
  scheduledAt: string;
  statistics: PostStats;
}

interface Analytics {
  posts: Post[];
  totals: PostStats;
}

const SERVICE_ICONS: Record<string, string> = {
  tiktok: '♪',
  instagram: '◎',
  youtube: '▶',
  facebook: 'f',
  twitter: 'X',
  linkedin: 'in',
};

const SERVICE_COLORS: Record<string, string> = {
  tiktok: '#010101',
  instagram: '#c13584',
  youtube: '#ff0000',
  facebook: '#1877f2',
  twitter: '#000',
  linkedin: '#0077b5',
};

export default function AccountDashboardPage({ params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = use(params);
  const router = useRouter();

  const [accountName, setAccountName] = useState('');
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(true);
  const [channelError, setChannelError] = useState('');

  const [selectedAnalyticsChannel, setSelectedAnalyticsChannel] = useState('');
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [loadingAnalytics, setLoadingAnalytics] = useState(false);

  // Composer state
  const [caption, setCaption] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [selectedChannels, setSelectedChannels] = useState<string[]>([]);
  const [scheduleMode, setScheduleMode] = useState<'now' | 'schedule'>('now');
  const [scheduledAt, setScheduledAt] = useState('');
  const [posting, setPosting] = useState(false);
  const [postResult, setPostResult] = useState<{ results: unknown[]; errors: string[] } | null>(null);

  useEffect(() => {
    loadChannels();
  }, [accountId]);

  async function loadChannels() {
    setLoadingChannels(true);
    setChannelError('');
    try {
      // Get account name
      const accRes = await fetch(`/api/buffer/accounts/${accountId}`);
      const accData = await accRes.json();
      if (!accRes.ok) throw new Error(accData.error);
      setAccountName(accData.name);

      const res = await fetch(`/api/buffer/${accountId}/channels`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setChannels(data.channels ?? []);
    } catch (e: unknown) {
      setChannelError(e instanceof Error ? e.message : 'Failed to load channels');
    } finally {
      setLoadingChannels(false);
    }
  }

  async function loadAnalytics(channelId: string) {
    setSelectedAnalyticsChannel(channelId);
    setLoadingAnalytics(true);
    setAnalytics(null);
    try {
      const res = await fetch(`/api/buffer/${accountId}/analytics?channelId=${channelId}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setAnalytics(data);
    } finally {
      setLoadingAnalytics(false);
    }
  }

  function toggleChannel(id: string) {
    setSelectedChannels(prev =>
      prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id],
    );
  }

  async function submitPost() {
    if (!selectedChannels.length || (!caption.trim() && !mediaUrl.trim())) return;
    setPosting(true);
    setPostResult(null);
    try {
      const body: Record<string, unknown> = {
        channelIds: selectedChannels,
        text: caption,
        mediaUrl: mediaUrl || undefined,
      };
      if (scheduleMode === 'schedule' && scheduledAt) {
        body.scheduledAt = new Date(scheduledAt).toISOString();
      }
      const res = await fetch(`/api/buffer/${accountId}/post`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      setPostResult(data);
      if (!data.errors?.length) {
        setCaption('');
        setMediaUrl('');
        setSelectedChannels([]);
      }
    } finally {
      setPosting(false);
    }
  }

  return (
    <div style={{ maxWidth: 900 }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 32 }}>
        <button
          onClick={() => router.push('/social-media')}
          style={{ padding: '8px 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', fontSize: 13, cursor: 'pointer' }}
        >
          ← Back
        </button>
        <div>
          <h1 style={{ fontSize: 24, fontWeight: 700, margin: 0 }}>{accountName || 'Loading...'}</h1>
          <p style={{ color: 'var(--text-muted)', margin: '4px 0 0', fontSize: 13 }}>Buffer account dashboard</p>
        </div>
      </div>

      {/* Connected Channels */}
      <section style={{ marginBottom: 32 }}>
        <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 14 }}>Connected Channels</h2>
        {loadingChannels ? (
          <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading channels...</div>
        ) : channelError ? (
          <div style={{ color: '#ef4444', fontSize: 13 }}>{channelError}</div>
        ) : channels.length === 0 ? (
          <div style={{ background: 'var(--surface)', border: '1px dashed var(--border)', borderRadius: 12, padding: 24, textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
            No channels connected. Connect channels in your Buffer account at publish.buffer.com, then refresh.
          </div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
            {channels.map(ch => {
              const svc = ch.service?.toLowerCase() ?? '';
              const color = SERVICE_COLORS[svc] ?? '#555';
              const icon = SERVICE_ICONS[svc] ?? '◉';
              return (
                <div key={ch.id} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 16 }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 10 }}>
                    <div style={{ width: 36, height: 36, borderRadius: 8, background: color, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 700, fontSize: 14, flexShrink: 0 }}>
                      {icon}
                    </div>
                    {ch.avatar && (
                      <img src={ch.avatar} alt="" style={{ width: 32, height: 32, borderRadius: '50%', objectFit: 'cover' }} />
                    )}
                    <div style={{ minWidth: 0 }}>
                      <div style={{ fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ch.name}</div>
                      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{ch.descriptor}</div>
                    </div>
                  </div>
                  <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 10 }}>
                    {ch.isDisconnected && <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 4, background: 'rgba(239,68,68,0.1)', color: '#ef4444' }}>Disconnected</span>}
                    {ch.isLocked && <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 4, background: 'rgba(245,158,11,0.1)', color: '#f59e0b' }}>Locked</span>}
                    {!ch.isDisconnected && !ch.isLocked && <span style={{ fontSize: 10, fontWeight: 600, padding: '2px 6px', borderRadius: 4, background: 'rgba(16,185,129,0.1)', color: '#10b981' }}>Active</span>}
                  </div>
                  <button
                    onClick={() => loadAnalytics(ch.id)}
                    style={{ width: '100%', padding: '7px 0', borderRadius: 6, border: '1px solid var(--border)', background: selectedAnalyticsChannel === ch.id ? 'var(--accent)' : 'transparent', color: selectedAnalyticsChannel === ch.id ? '#fff' : 'var(--text-muted)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}
                  >
                    View Analytics
                  </button>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Analytics */}
      {(analytics || loadingAnalytics) && (
        <section style={{ marginBottom: 32 }}>
          <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 14 }}>
            Analytics — {channels.find(c => c.id === selectedAnalyticsChannel)?.name ?? 'Channel'}
          </h2>
          {loadingAnalytics ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading analytics...</div>
          ) : analytics ? (
            <>
              {/* Totals row */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 10, marginBottom: 20 }}>
                {[
                  { label: 'Impressions', value: analytics.totals.impressions },
                  { label: 'Engagements', value: analytics.totals.engagements },
                  { label: 'Likes', value: analytics.totals.likes },
                  { label: 'Comments', value: analytics.totals.comments },
                  { label: 'Shares', value: analytics.totals.shares },
                  { label: 'Clicks', value: analytics.totals.clicks },
                ].map(stat => (
                  <div key={stat.label} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, padding: '14px 10px', textAlign: 'center' }}>
                    <div style={{ fontSize: 20, fontWeight: 700 }}>{stat.value.toLocaleString()}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{stat.label}</div>
                  </div>
                ))}
              </div>

              {/* Note about country data */}
              <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '8px 12px', background: 'rgba(124,106,247,0.06)', borderRadius: 8, border: '1px solid rgba(124,106,247,0.15)', marginBottom: 16 }}>
                Country/geographic breakdown is not available through Buffer's API — view it directly in TikTok Studio, Instagram Insights, or YouTube Studio.
              </div>

              {/* Recent posts */}
              {analytics.posts.length > 0 && (
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10, color: 'var(--text-muted)' }}>RECENT POSTS</div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {analytics.posts.slice(0, 10).map(post => (
                      <div key={post.id} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, padding: '12px 16px', display: 'grid', gridTemplateColumns: '1fr auto', gap: 16, alignItems: 'center' }}>
                        <div>
                          <div style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 4 }}>{post.text || '(no caption)'}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{post.scheduledAt ? new Date(post.scheduledAt).toLocaleDateString() : post.status}</div>
                        </div>
                        <div style={{ display: 'flex', gap: 16, fontSize: 12, color: 'var(--text-muted)', flexShrink: 0 }}>
                          <span>{(post.statistics?.impressions ?? 0).toLocaleString()} views</span>
                          <span>{(post.statistics?.likes ?? 0).toLocaleString()} likes</span>
                          <span>{(post.statistics?.comments ?? 0).toLocaleString()} comments</span>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}
              {analytics.posts.length === 0 && (
                <div style={{ fontSize: 13, color: 'var(--text-muted)', textAlign: 'center', padding: '20px 0' }}>No sent posts found for this channel yet.</div>
              )}
            </>
          ) : null}
        </section>
      )}

      {/* Composer */}
      <section>
        <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 14 }}>Post to Channels</h2>
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24 }}>

          {/* Channel selector */}
          {channels.length > 0 && (
            <div style={{ marginBottom: 18 }}>
              <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 10, letterSpacing: '0.06em' }}>POST TO</div>
              <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                {channels.filter(c => !c.isDisconnected && !c.isLocked).map(ch => {
                  const selected = selectedChannels.includes(ch.id);
                  const svc = ch.service?.toLowerCase() ?? '';
                  const color = SERVICE_COLORS[svc] ?? '#555';
                  return (
                    <button
                      key={ch.id}
                      onClick={() => toggleChannel(ch.id)}
                      style={{
                        padding: '8px 14px',
                        borderRadius: 8,
                        border: `2px solid ${selected ? color : 'var(--border)'}`,
                        background: selected ? `${color}18` : 'transparent',
                        color: selected ? color : 'var(--text-muted)',
                        fontSize: 13,
                        fontWeight: 600,
                        cursor: 'pointer',
                        display: 'flex',
                        alignItems: 'center',
                        gap: 6,
                        transition: 'all 0.15s',
                      }}
                    >
                      <span>{SERVICE_ICONS[svc] ?? '◉'}</span>
                      {ch.name}
                      {selected && <span style={{ fontSize: 11 }}>✓</span>}
                    </button>
                  );
                })}
              </div>
            </div>
          )}

          {/* Caption */}
          <div style={{ marginBottom: 14 }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', display: 'block', marginBottom: 6, letterSpacing: '0.06em' }}>CAPTION</label>
            <textarea
              value={caption}
              onChange={e => setCaption(e.target.value)}
              placeholder="Write your caption here..."
              rows={4}
              style={{ width: '100%', padding: '12px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, resize: 'vertical', outline: 'none', boxSizing: 'border-box', lineHeight: 1.6 }}
            />
          </div>

          {/* Media URL */}
          <div style={{ marginBottom: 18 }}>
            <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', display: 'block', marginBottom: 6, letterSpacing: '0.06em' }}>MEDIA URL (optional)</label>
            <input
              value={mediaUrl}
              onChange={e => setMediaUrl(e.target.value)}
              placeholder="https://... paste a hosted video or image URL"
              style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, boxSizing: 'border-box', outline: 'none' }}
            />
            <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '5px 0 0' }}>Paste a publicly accessible URL to a video or image. Must be hosted online — not a local file.</p>
          </div>

          {/* Schedule toggle */}
          <div style={{ marginBottom: 18 }}>
            <div style={{ display: 'flex', gap: 8, marginBottom: scheduleMode === 'schedule' ? 12 : 0 }}>
              {(['now', 'schedule'] as const).map(mode => (
                <button
                  key={mode}
                  onClick={() => setScheduleMode(mode)}
                  style={{
                    padding: '8px 18px',
                    borderRadius: 8,
                    border: `1px solid ${scheduleMode === mode ? 'var(--accent)' : 'var(--border)'}`,
                    background: scheduleMode === mode ? 'rgba(124,106,247,0.1)' : 'transparent',
                    color: scheduleMode === mode ? 'var(--accent)' : 'var(--text-muted)',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  {mode === 'now' ? 'Add to Queue' : 'Schedule'}
                </button>
              ))}
            </div>
            {scheduleMode === 'schedule' && (
              <input
                type="datetime-local"
                value={scheduledAt}
                onChange={e => setScheduledAt(e.target.value)}
                style={{ padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none' }}
              />
            )}
          </div>

          {/* Post result */}
          {postResult && (
            <div style={{ marginBottom: 14 }}>
              {postResult.results.length > 0 && (
                <div style={{ fontSize: 13, color: '#10b981', padding: '8px 12px', background: 'rgba(16,185,129,0.08)', borderRadius: 6, marginBottom: 6 }}>
                  Posted successfully to {postResult.results.length} channel{postResult.results.length > 1 ? 's' : ''}.
                </div>
              )}
              {postResult.errors.map((err, i) => (
                <div key={i} style={{ fontSize: 13, color: '#ef4444', padding: '8px 12px', background: 'rgba(239,68,68,0.08)', borderRadius: 6, marginBottom: 4 }}>{err}</div>
              ))}
            </div>
          )}

          <button
            onClick={submitPost}
            disabled={posting || !selectedChannels.length || (!caption.trim() && !mediaUrl.trim())}
            style={{
              padding: '11px 28px',
              borderRadius: 8,
              border: 'none',
              background: 'var(--accent)',
              color: '#fff',
              fontWeight: 700,
              fontSize: 14,
              cursor: posting ? 'wait' : 'pointer',
              opacity: (posting || !selectedChannels.length || (!caption.trim() && !mediaUrl.trim())) ? 0.5 : 1,
            }}
          >
            {posting ? 'Posting...' : scheduleMode === 'schedule' ? 'Schedule Post' : 'Add to Queue'}
          </button>
        </div>
      </section>
    </div>
  );
}
