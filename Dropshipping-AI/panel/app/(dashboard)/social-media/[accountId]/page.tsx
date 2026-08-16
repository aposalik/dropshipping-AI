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

const SVC: Record<string, { icon: string; color: string; grad: string }> = {
  tiktok:    { icon: '♫',  color: '#010101', grad: 'linear-gradient(135deg,#010101,#69c9d0)' },
  instagram: { icon: '◎',  color: '#c13584', grad: 'linear-gradient(135deg,#f09433,#e6683c,#dc2743,#bc1888)' },
  youtube:   { icon: '▶',  color: '#ff0000', grad: 'linear-gradient(135deg,#ff0000,#cc0000)' },
  facebook:  { icon: 'f',  color: '#1877f2', grad: 'linear-gradient(135deg,#1877f2,#0052d4)' },
  twitter:   { icon: 'X',  color: '#14171a', grad: 'linear-gradient(135deg,#14171a,#333)' },
  linkedin:  { icon: 'in', color: '#0077b5', grad: 'linear-gradient(135deg,#0077b5,#005885)' },
};
const svc = (s: string) => SVC[s?.toLowerCase()] ?? { icon: '◉', color: '#555', grad: 'linear-gradient(135deg,#555,#333)' };

/* ── SVG Bar Chart ── */
function BarChart({ posts }: { posts: Post[] }) {
  if (!posts.length) return (
    <div style={{ fontSize: 13, color: 'var(--text-muted)', textAlign: 'center', padding: '32px 0' }}>
      No post data yet.
    </div>
  );
  const data = [...posts].reverse().slice(0, 14);
  const max = Math.max(...data.map(p => p.statistics?.impressions ?? 0), 1);
  const bW = 26, gap = 12, chartH = 110;
  const svgW = data.length * (bW + gap);

  return (
    <svg width="100%" viewBox={`0 0 ${svgW} ${chartH + 26}`} preserveAspectRatio="none" style={{ display: 'block', overflow: 'visible' }}>
      <defs>
        <linearGradient id="bg0" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#7c6af7" stopOpacity="1" />
          <stop offset="100%" stopColor="#7c6af7" stopOpacity="0.25" />
        </linearGradient>
      </defs>
      {/* Horizontal gridlines */}
      {[0.25, 0.5, 0.75, 1].map(pct => (
        <line key={pct} x1={0} y1={chartH - pct * chartH} x2={svgW} y2={chartH - pct * chartH}
          stroke="rgba(255,255,255,0.05)" strokeWidth={1} />
      ))}
      {data.map((post, i) => {
        const val = post.statistics?.impressions ?? 0;
        const bH = Math.max(3, (val / max) * chartH);
        const x = i * (bW + gap);
        const label = post.scheduledAt
          ? new Date(post.scheduledAt).toLocaleDateString('en', { month: 'short', day: 'numeric' })
          : `#${i + 1}`;
        return (
          <g key={post.id}>
            <rect x={x} y={chartH - bH} width={bW} height={bH} rx={5} fill="url(#bg0)" />
            <text x={x + bW / 2} y={chartH + 16} fontSize={8} fill="rgba(255,255,255,0.35)" textAnchor="middle">{label}</text>
            {val > 0 && (
              <text x={x + bW / 2} y={chartH - bH - 4} fontSize={8} fill="rgba(255,255,255,0.5)" textAnchor="middle">
                {val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/* ── SVG Donut Chart ── */
function DonutChart({ segs }: { segs: { label: string; value: number; color: string }[] }) {
  const total = Math.max(segs.reduce((s, x) => s + x.value, 0), 1);
  const r = 34, cx = 48, cy = 48, sw = 11;
  const circ = 2 * Math.PI * r;
  const hasData = segs.some(s => s.value > 0);
  let cum = 0;

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 18 }}>
      <svg width={96} height={96} viewBox="0 0 96 96" style={{ flexShrink: 0 }}>
        <circle cx={cx} cy={cy} r={r} fill="none" stroke="rgba(255,255,255,0.06)" strokeWidth={sw} />
        {hasData && segs.filter(s => s.value > 0).map((s, i) => {
          const len = (s.value / total) * circ;
          const off = cum;
          cum += len;
          return (
            <circle key={i} cx={cx} cy={cy} r={r} fill="none"
              stroke={s.color} strokeWidth={sw}
              strokeDasharray={`${len} ${circ}`}
              strokeDashoffset={off}
              transform={`rotate(-90 ${cx} ${cy})`}
            />
          );
        })}
        {!hasData && (
          <text x={cx} y={cy + 4} textAnchor="middle" fontSize={10} fill="rgba(255,255,255,0.2)">no data</text>
        )}
      </svg>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {segs.map((s, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
            <div style={{ width: 9, height: 9, borderRadius: 3, background: s.color, flexShrink: 0 }} />
            <span style={{ color: 'var(--text-muted)', minWidth: 72 }}>{s.label}</span>
            <span style={{ fontWeight: 700 }}>{s.value.toLocaleString()}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── Stat Tile ── */
function StatTile({ label, value, color }: { label: string; value: number; color: string }) {
  const display = value >= 1_000_000
    ? `${(value / 1_000_000).toFixed(1)}M`
    : value >= 1000
    ? `${(value / 1000).toFixed(1)}k`
    : value.toLocaleString();
  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: '16px 10px', textAlign: 'center' }}>
      <div style={{ fontSize: 24, fontWeight: 800, color }}>{display}</div>
      <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 4, fontWeight: 700, letterSpacing: '0.07em' }}>{label.toUpperCase()}</div>
    </div>
  );
}

/* ── Main Page ── */
export default function AccountDashboardPage({ params }: { params: Promise<{ accountId: string }> }) {
  const { accountId } = use(params);
  const router = useRouter();

  const [tab, setTab] = useState<'overview' | 'analytics' | 'compose'>('overview');
  const [accountName, setAccountName] = useState('');
  const [bufferEmail, setBufferEmail] = useState('');
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(true);
  const [channelError, setChannelError] = useState('');

  const [selectedCh, setSelectedCh] = useState<Channel | null>(null);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [loadingA, setLoadingA] = useState(false);
  const [errorA, setErrorA] = useState('');

  const [caption, setCaption] = useState('');
  const [mediaUrl, setMediaUrl] = useState('');
  const [composerChs, setComposerChs] = useState<string[]>([]);
  const [scheduleMode, setScheduleMode] = useState<'now' | 'schedule'>('now');
  const [scheduledAt, setScheduledAt] = useState('');
  const [posting, setPosting] = useState(false);
  const [postResult, setPostResult] = useState<{ results: unknown[]; errors: string[] } | null>(null);

  useEffect(() => { load(); }, [accountId]);

  async function load() {
    setLoadingChannels(true);
    setChannelError('');
    try {
      const [aR, cR] = await Promise.all([
        fetch(`/api/buffer/accounts/${accountId}`),
        fetch(`/api/buffer/${accountId}/channels`),
      ]);
      const aD = await aR.json();
      if (!aR.ok) throw new Error(aD.error);
      setAccountName(aD.name);
      setBufferEmail(aD.bufferAccount?.email ?? '');
      const cD = await cR.json();
      if (!cR.ok) throw new Error(cD.error);
      setChannels(cD.channels ?? []);
    } catch (e: unknown) {
      setChannelError(e instanceof Error ? e.message : 'Failed to load');
    } finally {
      setLoadingChannels(false);
    }
  }

  async function loadAnalytics(ch: Channel) {
    setSelectedCh(ch);
    setLoadingA(true);
    setErrorA('');
    setAnalytics(null);
    try {
      const res = await fetch(`/api/buffer/${accountId}/analytics?channelId=${ch.id}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setAnalytics(data);
    } catch (e: unknown) {
      setErrorA(e instanceof Error ? e.message : 'Failed');
    } finally {
      setLoadingA(false);
    }
  }

  function toggleComposerCh(id: string) {
    setComposerChs(prev => prev.includes(id) ? prev.filter(c => c !== id) : [...prev, id]);
  }

  async function submitPost() {
    if (!composerChs.length || (!caption.trim() && !mediaUrl.trim())) return;
    setPosting(true);
    setPostResult(null);
    try {
      const body: Record<string, unknown> = { channelIds: composerChs, text: caption, mediaUrl: mediaUrl || undefined };
      if (scheduleMode === 'schedule' && scheduledAt) body.scheduledAt = new Date(scheduledAt).toISOString();
      const res = await fetch(`/api/buffer/${accountId}/post`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      const data = await res.json();
      setPostResult(data);
      if (!data.errors?.length) { setCaption(''); setMediaUrl(''); setComposerChs([]); }
    } finally {
      setPosting(false);
    }
  }

  const activeChannels = channels.filter(c => !c.isDisconnected && !c.isLocked);
  const initials = accountName ? accountName.charAt(0).toUpperCase() : 'B';

  return (
    <div style={{ maxWidth: 980 }}>

      {/* ── Header ── */}
      <div style={{ display: 'flex', alignItems: 'center', gap: 16, marginBottom: 28 }}>
        <button onClick={() => router.push('/social-media')}
          style={{ width: 36, height: 36, display: 'flex', alignItems: 'center', justifyContent: 'center', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 18, flexShrink: 0 }}>
          ←
        </button>
        <div style={{ width: 48, height: 48, borderRadius: 14, background: 'linear-gradient(135deg,#7c6af7,#00c2a8)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 900, color: '#fff', flexShrink: 0 }}>
          {initials}
        </div>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 800, margin: 0 }}>{accountName || 'Loading...'}</h1>
          {bufferEmail && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{bufferEmail}</div>}
        </div>
        <div style={{ marginLeft: 'auto', display: 'flex', gap: 8 }}>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '6px 14px', borderRadius: 20, border: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 6 }}>
            <span style={{ color: '#10b981', fontSize: 9 }}>●</span>
            {channels.length} channel{channels.length !== 1 ? 's' : ''} connected
          </div>
          <button onClick={load}
            style={{ fontSize: 12, color: 'var(--text-muted)', padding: '6px 14px', borderRadius: 20, border: '1px solid var(--border)', background: 'transparent', cursor: 'pointer' }}>
            ↺ Refresh
          </button>
        </div>
      </div>

      {/* ── Tab bar ── */}
      <div style={{ display: 'flex', gap: 2, marginBottom: 28, background: 'var(--surface)', borderRadius: 12, padding: 4, width: 'fit-content', border: '1px solid var(--border)' }}>
        {(['overview', 'analytics', 'compose'] as const).map(t => (
          <button key={t} onClick={() => setTab(t)}
            style={{ padding: '9px 22px', borderRadius: 9, border: 'none', background: tab === t ? 'var(--accent)' : 'transparent', color: tab === t ? '#fff' : 'var(--text-muted)', fontWeight: tab === t ? 700 : 500, fontSize: 13, cursor: 'pointer', textTransform: 'capitalize', transition: 'all 0.15s' }}>
            {t === 'overview' ? '◧ Overview' : t === 'analytics' ? '◈ Analytics' : '✦ Compose'}
          </button>
        ))}
      </div>

      {channelError && (
        <div style={{ fontSize: 13, color: '#ef4444', padding: '12px 16px', background: 'rgba(239,68,68,0.08)', borderRadius: 10, marginBottom: 24, border: '1px solid rgba(239,68,68,0.2)' }}>
          {channelError}
        </div>
      )}

      {/* ════════════════ OVERVIEW TAB ════════════════ */}
      {tab === 'overview' && (
        <div>
          {loadingChannels ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>Loading channels...</div>
          ) : channels.length === 0 ? (
            <div style={{ background: 'var(--surface)', border: '1px dashed var(--border)', borderRadius: 14, padding: '48px 24px', textAlign: 'center', marginBottom: 32 }}>
              <div style={{ fontSize: 40, opacity: 0.2, marginBottom: 12 }}>◑</div>
              <div style={{ fontWeight: 700, marginBottom: 6 }}>No channels connected</div>
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                Go to <strong>publish.buffer.com</strong> → Connect channels, then click Refresh above.
              </div>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 16, marginBottom: 36 }}>
              {channels.map(ch => {
                const s = svc(ch.service);
                return (
                  <div key={ch.id} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 14, overflow: 'hidden' }}>
                    <div style={{ background: s.grad, height: 5 }} />
                    <div style={{ padding: '18px 20px' }}>
                      <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 14 }}>
                        <div style={{ width: 42, height: 42, borderRadius: 10, background: s.grad, display: 'flex', alignItems: 'center', justifyContent: 'center', color: '#fff', fontWeight: 800, fontSize: 17, flexShrink: 0 }}>
                          {s.icon}
                        </div>
                        {ch.avatar && (
                          <img src={ch.avatar} alt="" style={{ width: 38, height: 38, borderRadius: '50%', objectFit: 'cover', border: '2px solid var(--border)' }} />
                        )}
                        <div style={{ minWidth: 0 }}>
                          <div style={{ fontWeight: 700, fontSize: 14, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>{ch.name}</div>
                          <div style={{ fontSize: 11, color: 'var(--text-muted)', textTransform: 'capitalize' }}>
                            {ch.service} · {ch.type ?? ch.descriptor}
                          </div>
                        </div>
                      </div>

                      <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap', marginBottom: 16 }}>
                        {ch.isDisconnected
                          ? <span style={{ fontSize: 10, fontWeight: 700, padding: '3px 9px', borderRadius: 20, background: 'rgba(239,68,68,0.12)', color: '#ef4444' }}>● Disconnected</span>
                          : ch.isLocked
                          ? <span style={{ fontSize: 10, fontWeight: 700, padding: '3px 9px', borderRadius: 20, background: 'rgba(245,158,11,0.12)', color: '#f59e0b' }}>● Locked</span>
                          : <span style={{ fontSize: 10, fontWeight: 700, padding: '3px 9px', borderRadius: 20, background: 'rgba(16,185,129,0.12)', color: '#10b981' }}>● Active</span>
                        }
                        {ch.timezone && (
                          <span style={{ fontSize: 10, fontWeight: 600, padding: '3px 9px', borderRadius: 20, background: 'var(--bg)', color: 'var(--text-muted)', maxWidth: 140, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                            {ch.timezone.replace(/_/g, ' ')}
                          </span>
                        )}
                      </div>

                      <div style={{ display: 'flex', gap: 8 }}>
                        <button onClick={() => { setTab('analytics'); loadAnalytics(ch); }}
                          style={{ flex: 1, padding: '9px 0', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', fontSize: 12, fontWeight: 600, cursor: 'pointer' }}>
                          Analytics
                        </button>
                        <button onClick={() => { setTab('compose'); if (!composerChs.includes(ch.id)) toggleComposerCh(ch.id); }}
                          style={{ flex: 1, padding: '9px 0', borderRadius: 8, border: 'none', background: s.grad, color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                          Post Here
                        </button>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Feature grid */}
          <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 14 }}>
            What you can do
          </div>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 10 }}>
            {[
              { ok: true,  icon: '◑', title: 'Post to multiple channels',   desc: 'TikTok, Instagram, YouTube at once' },
              { ok: true,  icon: '⏰', title: 'Schedule posts',              desc: 'Pick exact date and time' },
              { ok: true,  icon: '↗', title: 'Add to Buffer queue',         desc: 'Auto time slots in your schedule' },
              { ok: true,  icon: '◈', title: 'Analytics per channel',       desc: 'Views, likes, comments, shares' },
              { ok: true,  icon: '▤', title: 'Recent post history',         desc: 'Last 20 sent posts with stats' },
              { ok: true,  icon: '⊕', title: 'Multiple brand accounts',     desc: 'Add as many accounts as you need' },
              { ok: false, icon: '⊗', title: 'Direct video upload',         desc: 'Must use a public hosted URL' },
              { ok: false, icon: '⊗', title: 'Follower count / stats',      desc: 'Not exposed by Buffer API' },
              { ok: false, icon: '⊗', title: 'Comments / DM inbox',         desc: 'Buffer is publish-only' },
              { ok: false, icon: '⊗', title: 'Geographic breakdown',        desc: 'View in TikTok/Instagram Studio' },
            ].map((f, i) => (
              <div key={i} style={{ background: 'var(--surface)', border: `1px solid ${f.ok ? 'var(--border)' : 'rgba(239,68,68,0.15)'}`, borderRadius: 10, padding: '12px 14px', display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <div style={{ fontSize: 16, color: f.ok ? '#10b981' : '#ef4444', flexShrink: 0, marginTop: 1 }}>{f.icon}</div>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{f.title}</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{f.desc}</div>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {/* ════════════════ ANALYTICS TAB ════════════════ */}
      {tab === 'analytics' && (
        <div>
          {/* Channel pills */}
          {channels.length > 0 && (
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 24 }}>
              {channels.map(ch => {
                const s = svc(ch.service);
                const isSel = selectedCh?.id === ch.id;
                return (
                  <button key={ch.id} onClick={() => loadAnalytics(ch)}
                    style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '8px 18px', borderRadius: 24, border: `2px solid ${isSel ? s.color : 'var(--border)'}`, background: isSel ? `${s.color}1a` : 'transparent', color: isSel ? s.color : 'var(--text-muted)', fontSize: 13, fontWeight: 600, cursor: 'pointer', transition: 'all 0.12s' }}>
                    <span>{s.icon}</span> {ch.name}
                  </button>
                );
              })}
              {!selectedCh && (
                <span style={{ alignSelf: 'center', fontSize: 13, color: 'var(--text-muted)', marginLeft: 4 }}>← pick a channel</span>
              )}
            </div>
          )}

          {loadingA && <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Loading analytics...</div>}
          {errorA && <div style={{ fontSize: 13, color: '#ef4444', padding: '10px 14px', background: 'rgba(239,68,68,0.08)', borderRadius: 8 }}>{errorA}</div>}

          {analytics && selectedCh && (() => {
            const t = analytics.totals;
            const engagementRate = t.impressions > 0
              ? ((t.engagements / t.impressions) * 100).toFixed(2)
              : '0.00';
            return (
              <>
                {/* Stat tiles */}
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 10, marginBottom: 20 }}>
                  <StatTile label="Impressions" value={t.impressions} color="#7c6af7" />
                  <StatTile label="Engagements" value={t.engagements} color="#00c2a8" />
                  <StatTile label="Likes" value={t.likes} color="#e91e8c" />
                  <StatTile label="Comments" value={t.comments} color="#f59e0b" />
                  <StatTile label="Shares" value={t.shares} color="#10b981" />
                  <StatTile label="Clicks" value={t.clicks} color="#3b82f6" />
                </div>

                {/* Engagement rate badge */}
                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 16px', borderRadius: 24, background: 'rgba(124,106,247,0.1)', border: '1px solid rgba(124,106,247,0.25)', fontSize: 13, fontWeight: 700, color: 'var(--accent)', marginBottom: 20 }}>
                  ◈ Engagement rate: {engagementRate}%
                  <span style={{ fontWeight: 400, color: 'var(--text-muted)', fontSize: 11 }}>across {analytics.posts.length} posts</span>
                </div>

                {/* Charts row */}
                <div style={{ display: 'grid', gridTemplateColumns: '1fr 260px', gap: 16, marginBottom: 20 }}>
                  <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: '20px 22px' }}>
                    <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 6 }}>
                      Impressions per Post
                      <span style={{ fontWeight: 400, color: 'var(--text-muted)', fontSize: 11, marginLeft: 8 }}>
                        last {Math.min(analytics.posts.length, 14)} posts
                      </span>
                    </div>
                    <BarChart posts={analytics.posts} />
                  </div>

                  <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: '20px 22px' }}>
                    <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 14 }}>Engagement Mix</div>
                    <DonutChart segs={[
                      { label: 'Likes',    value: t.likes,    color: '#e91e8c' },
                      { label: 'Comments', value: t.comments, color: '#f59e0b' },
                      { label: 'Shares',   value: t.shares,   color: '#10b981' },
                      { label: 'Clicks',   value: t.clicks,   color: '#3b82f6' },
                    ]} />
                  </div>
                </div>

                {/* Limitation note */}
                <div style={{ fontSize: 12, color: 'var(--text-muted)', padding: '10px 14px', background: 'rgba(124,106,247,0.05)', borderRadius: 8, border: '1px solid rgba(124,106,247,0.12)', marginBottom: 22 }}>
                  Geographic breakdown, story views, and saves are not available through Buffer's API — view them in TikTok Studio / Instagram Insights / YouTube Studio.
                </div>

                {/* Recent posts table */}
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', letterSpacing: '0.08em', textTransform: 'uppercase', marginBottom: 12 }}>Recent Posts</div>
                {analytics.posts.length === 0 ? (
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', textAlign: 'center', padding: '32px 0' }}>No sent posts found for this channel yet.</div>
                ) : (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {analytics.posts.slice(0, 10).map(post => {
                      const s = post.statistics ?? {} as PostStats;
                      return (
                        <div key={post.id} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, padding: '13px 16px', display: 'flex', gap: 16, alignItems: 'center' }}>
                          <div style={{ flex: 1, minWidth: 0 }}>
                            <div style={{ fontSize: 13, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', marginBottom: 3 }}>
                              {post.text || <em style={{ opacity: 0.4 }}>No caption</em>}
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                              {post.scheduledAt ? new Date(post.scheduledAt).toLocaleDateString('en', { dateStyle: 'medium' }) : post.status}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 20, flexShrink: 0 }}>
                            {[
                              { label: 'Views',    val: s.impressions ?? 0, c: '#7c6af7' },
                              { label: 'Likes',    val: s.likes ?? 0,       c: '#e91e8c' },
                              { label: 'Comments', val: s.comments ?? 0,    c: '#f59e0b' },
                              { label: 'Shares',   val: s.shares ?? 0,      c: '#10b981' },
                            ].map(st => (
                              <div key={st.label} style={{ textAlign: 'center' }}>
                                <div style={{ fontWeight: 700, fontSize: 13, color: st.c }}>{st.val.toLocaleString()}</div>
                                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{st.label}</div>
                              </div>
                            ))}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            );
          })()}

          {!selectedCh && !loadingA && !errorA && (
            <div style={{ background: 'var(--surface)', border: '1px dashed var(--border)', borderRadius: 12, padding: '48px 24px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
              Select a channel above to see its analytics.
            </div>
          )}
        </div>
      )}

      {/* ════════════════ COMPOSE TAB ════════════════ */}
      {tab === 'compose' && (
        <div style={{ maxWidth: 640 }}>
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: 30 }}>

            {/* Channel toggles */}
            <div style={{ marginBottom: 24 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 10, letterSpacing: '0.08em' }}>POST TO</div>
              {activeChannels.length === 0 ? (
                <div style={{ fontSize: 13, color: '#ef4444', padding: '10px 14px', background: 'rgba(239,68,68,0.06)', borderRadius: 8, border: '1px solid rgba(239,68,68,0.15)' }}>
                  No active channels. Connect channels in Buffer at publish.buffer.com first.
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                  {activeChannels.map(ch => {
                    const s = svc(ch.service);
                    const selected = composerChs.includes(ch.id);
                    return (
                      <button key={ch.id} onClick={() => toggleComposerCh(ch.id)}
                        style={{ display: 'flex', alignItems: 'center', gap: 7, padding: '9px 16px', borderRadius: 24, border: `2px solid ${selected ? s.color : 'var(--border)'}`, background: selected ? `${s.color}1a` : 'transparent', color: selected ? s.color : 'var(--text-muted)', fontSize: 13, fontWeight: 600, cursor: 'pointer', transition: 'all 0.12s' }}>
                        <span>{s.icon}</span> {ch.name}
                        {selected && <span style={{ fontSize: 11 }}>✓</span>}
                      </button>
                    );
                  })}
                </div>
              )}
            </div>

            {/* Caption */}
            <div style={{ marginBottom: 16 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 8, letterSpacing: '0.08em' }}>CAPTION</label>
              <textarea
                value={caption}
                onChange={e => setCaption(e.target.value)}
                placeholder="Write your caption here..."
                rows={5}
                style={{ width: '100%', padding: '13px 15px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, resize: 'vertical', outline: 'none', boxSizing: 'border-box', lineHeight: 1.65, fontFamily: 'inherit' }}
              />
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4, textAlign: 'right' }}>{caption.length} chars</div>
            </div>

            {/* Media URL */}
            <div style={{ marginBottom: 22 }}>
              <label style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', display: 'block', marginBottom: 8, letterSpacing: '0.08em' }}>
                MEDIA URL <span style={{ fontWeight: 400, textTransform: 'none' }}>(optional)</span>
              </label>
              <input
                value={mediaUrl}
                onChange={e => setMediaUrl(e.target.value)}
                placeholder="https://... paste a public video or image URL"
                style={{ width: '100%', padding: '12px 15px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, boxSizing: 'border-box', outline: 'none', fontFamily: 'inherit' }}
              />
              <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '6px 0 0' }}>
                Video or image must be at a publicly accessible URL — not a local file path.
              </p>
            </div>

            {/* Timing */}
            <div style={{ marginBottom: 24 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', marginBottom: 10, letterSpacing: '0.08em' }}>TIMING</div>
              <div style={{ display: 'flex', gap: 8 }}>
                {(['now', 'schedule'] as const).map(mode => (
                  <button key={mode} onClick={() => setScheduleMode(mode)}
                    style={{ padding: '10px 20px', borderRadius: 10, border: `1px solid ${scheduleMode === mode ? 'var(--accent)' : 'var(--border)'}`, background: scheduleMode === mode ? 'rgba(124,106,247,0.12)' : 'transparent', color: scheduleMode === mode ? 'var(--accent)' : 'var(--text-muted)', fontSize: 13, fontWeight: 600, cursor: 'pointer', transition: 'all 0.12s' }}>
                    {mode === 'now' ? '↗ Add to Queue' : '⏰ Schedule for later'}
                  </button>
                ))}
              </div>
              {scheduleMode === 'schedule' && (
                <input type="datetime-local" value={scheduledAt} onChange={e => setScheduledAt(e.target.value)}
                  style={{ marginTop: 12, padding: '11px 14px', borderRadius: 10, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, outline: 'none', fontFamily: 'inherit' }} />
              )}
            </div>

            {/* Result */}
            {postResult && (
              <div style={{ marginBottom: 18 }}>
                {postResult.results.length > 0 && (
                  <div style={{ fontSize: 13, color: '#10b981', padding: '11px 15px', background: 'rgba(16,185,129,0.08)', borderRadius: 8, marginBottom: 6, fontWeight: 600, border: '1px solid rgba(16,185,129,0.2)' }}>
                    Posted to {postResult.results.length} channel{postResult.results.length > 1 ? 's' : ''} successfully.
                  </div>
                )}
                {postResult.errors.map((err, i) => (
                  <div key={i} style={{ fontSize: 13, color: '#ef4444', padding: '11px 15px', background: 'rgba(239,68,68,0.08)', borderRadius: 8, marginBottom: 4 }}>{err}</div>
                ))}
              </div>
            )}

            <button onClick={submitPost}
              disabled={posting || !composerChs.length || (!caption.trim() && !mediaUrl.trim())}
              style={{ width: '100%', padding: '13px 0', borderRadius: 10, border: 'none', background: 'linear-gradient(135deg,var(--accent),#00c2a8)', color: '#fff', fontWeight: 700, fontSize: 15, cursor: posting ? 'wait' : 'pointer', opacity: (posting || !composerChs.length || (!caption.trim() && !mediaUrl.trim())) ? 0.45 : 1, transition: 'opacity 0.15s' }}>
              {posting ? 'Posting...' : scheduleMode === 'schedule' ? '⏰ Schedule Post' : '↗ Add to Queue'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
