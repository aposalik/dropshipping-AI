'use client';
import { StaticText, useTranslation } from '@/lib/i18n';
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
  scheduledAt: string | null;
  sentAt: string | null;
  statistics: PostStats;
}

interface Analytics {
  posts: Post[];
  totals: PostStats;
}

interface ChannelData {
  channel: Channel;
  posts: Post[];
}

const SVC: Record<string, { icon: string; color: string; grad: string }> = {
  tiktok:    { icon: '♫',  color: '#69c9d0', grad: 'linear-gradient(135deg,#010101,#69c9d0)' },
  instagram: { icon: '◎',  color: '#c13584', grad: 'linear-gradient(135deg,#f09433,#e6683c,#dc2743,#bc1888)' },
  youtube:   { icon: '▶',  color: '#ff4444', grad: 'linear-gradient(135deg,#ff0000,#cc0000)' },
  facebook:  { icon: 'f',  color: '#4096ff', grad: 'linear-gradient(135deg,#1877f2,#0052d4)' },
  twitter:   { icon: 'X',  color: '#aaa',    grad: 'linear-gradient(135deg,#14171a,#333)' },
  linkedin:  { icon: 'in', color: '#0aa',    grad: 'linear-gradient(135deg,#0077b5,#005885)' },
};
const svc = (s: string) => SVC[s?.toLowerCase()] ?? { icon: '◉', color: '#8CB43D', grad: 'linear-gradient(135deg,#8CB43D,#6E9A2E)' };

/* ────────────────────────────────────────────────
   Multi-line "Views Over Time" chart
   ──────────────────────────────────────────────── */
function ViewsOverTimeChart({ data, loading }: { data: ChannelData[]; loading: boolean }) {
  const { locale } = useTranslation();
  if (loading) {
    return (
      <div style={{ height: 180, display: 'flex', alignItems: 'center', justifyContent: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
        <StaticText text={"Loading chart data..."} /></div>
    );
  }

  const postDate = (p: Post) => p.sentAt ?? p.scheduledAt;

  const allPosts = data.flatMap(d =>
    d.posts
      .filter(p => postDate(p))
      .map(p => ({ ...p, channelId: d.channel.id }))
  );

  if (allPosts.length === 0) {
    return (
      <div style={{ height: 160, display: 'flex', alignItems: 'center', justifyContent: 'center', flexDirection: 'column', gap: 8, color: 'var(--text-muted)', fontSize: 13 }}>
        <div style={{ fontSize: 28, opacity: 0.2 }}>◈</div>
        <StaticText text={"No post data yet — impressions will appear here once posts are sent."} /></div>
    );
  }

  const BUCKETS = 10;
  const dates = allPosts.map(p => new Date(postDate(p)!).getTime());
  const minDate = Math.min(...dates);
  const maxDate = Math.max(...dates);
  const span = maxDate - minDate || 7 * 86_400_000;
  const bucketMs = span / BUCKETS;

  const bucketLabels = Array.from({ length: BUCKETS }, (_, i) => {
    const d = new Date(minDate + (i + 0.5) * bucketMs);
    return d.toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-US', { month: 'short', day: 'numeric' });
  });

  const channelLines = data
    .filter(d => d.posts.some(p => postDate(p)))
    .map(d => {
      const buckets = Array<number>(BUCKETS).fill(0);
      d.posts.filter(p => postDate(p)).forEach(p => {
        const bi = Math.min(BUCKETS - 1, Math.floor((new Date(postDate(p)!).getTime() - minDate) / bucketMs));
        buckets[bi] += p.statistics?.impressions ?? 0;
      });
      return { channel: d.channel, buckets };
    });

  const maxVal = Math.max(...channelLines.flatMap(c => c.buckets), 1);

  const W = 600, H = 155;
  const padL = 40, padB = 22, padT = 12, padR = 20;
  const plotW = W - padL - padR;
  const plotH = H - padT - padB;

  const gx = (i: number) => padL + (i / (BUCKETS - 1)) * plotW;
  const gy = (v: number) => padT + plotH - (v / maxVal) * plotH;

  return (
    <div>
      {/* Legend */}
      <div style={{ display: 'flex', gap: 18, flexWrap: 'wrap', marginBottom: 14 }}>
        {channelLines.map(cl => {
          const s = svc(cl.channel.service);
          return (
            <div key={cl.channel.id} style={{ display: 'flex', alignItems: 'center', gap: 7, fontSize: 12 }}>
              <div style={{ width: 22, height: 3, borderRadius: 2, background: s.color, flexShrink: 0 }} />
              <span style={{ color: 'var(--text-muted)' }}>{cl.channel.name}</span>
            </div>
          );
        })}
      </div>

      <svg width="100%" viewBox={`0 0 ${W} ${H}`} style={{ display: 'block', overflow: 'visible' }}>
        <defs>
          {channelLines.map((cl, ci) => {
            const s = svc(cl.channel.service);
            return (
              <linearGradient key={cl.channel.id} id={`vg${ci}`} x1="0" y1="0" x2="0" y2="1">
                <stop offset="0%" stopColor={s.color} stopOpacity="0.28" />
                <stop offset="100%" stopColor={s.color} stopOpacity="0.01" />
              </linearGradient>
            );
          })}
        </defs>

        {/* Grid */}
        {[0.25, 0.5, 0.75, 1].map(pct => (
          <line key={pct}
            x1={padL} y1={padT + plotH - pct * plotH}
            x2={W - padR} y2={padT + plotH - pct * plotH}
            stroke="rgba(255,255,255,0.055)" strokeWidth={1}
          />
        ))}

        {/* Y labels */}
        {[0.5, 1].map(pct => {
          const v = maxVal * pct;
          const lbl = v >= 1_000_000 ? `${(v / 1_000_000).toFixed(1)}M` : v >= 1000 ? `${(v / 1000).toFixed(0)}k` : Math.round(v).toString();
          return (
            <text key={pct} x={padL - 6} y={gy(v) + 4}
              fontSize={9} fill="rgba(255,255,255,0.28)" textAnchor="end">{lbl}</text>
          );
        })}

        {/* X labels */}
        {bucketLabels.map((lbl, i) => (
          <text key={i} x={gx(i)} y={H - 4}
            fontSize={8.5} fill="rgba(255,255,255,0.28)" textAnchor="middle">{lbl}</text>
        ))}

        {/* Baseline */}
        <line x1={padL} y1={padT + plotH} x2={W - padR} y2={padT + plotH}
          stroke="rgba(255,255,255,0.1)" strokeWidth={1} />

        {/* Area + line per channel */}
        {channelLines.map((cl, ci) => {
          const s = svc(cl.channel.service);
          const pts = cl.buckets.map((v, i) => ({ x: gx(i), y: gy(v) }));
          const line = pts.map((p, i) => `${i === 0 ? 'M' : 'L'} ${p.x.toFixed(1)} ${p.y.toFixed(1)}`).join(' ');
          const area = `${line} L ${gx(BUCKETS - 1).toFixed(1)} ${(padT + plotH).toFixed(1)} L ${gx(0).toFixed(1)} ${(padT + plotH).toFixed(1)} Z`;
          return (
            <g key={cl.channel.id}>
              <path d={area} fill={`url(#vg${ci})`} />
              <path d={line} fill="none" stroke={s.color} strokeWidth={2.2}
                strokeLinejoin="round" strokeLinecap="round" />
              {pts.map((p, i) => (
                <circle key={i} cx={p.x} cy={p.y} r={cl.buckets[i] > 0 ? 3.5 : 2}
                  fill={cl.buckets[i] > 0 ? s.color : 'transparent'}
                  stroke={s.color} strokeWidth={1.5} />
              ))}
            </g>
          );
        })}
      </svg>
    </div>
  );
}

/* ────────────────────────────────────────────────
   SVG Bar Chart (per-channel analytics tab)
   ──────────────────────────────────────────────── */
function BarChart({ posts }: { posts: Post[] }) {
  const { locale } = useTranslation();
  if (!posts.length) return (
    <div style={{ fontSize: 13, color: 'var(--text-muted)', textAlign: 'center', padding: '32px 0' }}>
      <StaticText text={"No post data yet."} /></div>
  );
  const data = [...posts].reverse().slice(0, 14);
  const max = Math.max(...data.map(p => p.statistics?.impressions ?? 0), 1);
  const bW = 26, gap = 12, chartH = 110;
  const svgW = data.length * (bW + gap);

  return (
    <svg width="100%" viewBox={`0 0 ${svgW} ${chartH + 28}`} preserveAspectRatio="none" style={{ display: 'block', overflow: 'visible' }}>
      <defs>
        <linearGradient id="bg0" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="#8CB43D" stopOpacity="1" />
          <stop offset="100%" stopColor="#8CB43D" stopOpacity="0.2" />
        </linearGradient>
      </defs>
      {[0.25, 0.5, 0.75, 1].map(pct => (
        <line key={pct} x1={0} y1={chartH - pct * chartH} x2={svgW} y2={chartH - pct * chartH}
          stroke="rgba(255,255,255,0.05)" strokeWidth={1} />
      ))}
      {data.map((post, i) => {
        const val = post.statistics?.impressions ?? 0;
        const bH = Math.max(3, (val / max) * chartH);
        const x = i * (bW + gap);
        const postDateStr = post.sentAt ?? post.scheduledAt;
        const label = postDateStr
          ? new Date(postDateStr).toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-US', { month: 'short', day: 'numeric' })
          : `#${i + 1}`;
        return (
          <g key={post.id}>
            <rect x={x} y={chartH - bH} width={bW} height={bH} rx={5} fill="url(#bg0)" />
            <text x={x + bW / 2} y={chartH + 16} fontSize={8} fill="rgba(255,255,255,0.3)" textAnchor="middle">{label}</text>
            {val > 0 && (
              <text x={x + bW / 2} y={chartH - bH - 5} fontSize={8} fill="rgba(255,255,255,0.45)" textAnchor="middle">
                {val >= 1000 ? `${(val / 1000).toFixed(1)}k` : val}
              </text>
            )}
          </g>
        );
      })}
    </svg>
  );
}

/* ────────────────────────────────────────────────
   Donut chart
   ──────────────────────────────────────────────── */
function DonutChart({ segs }: { segs: { label: string; value: number; color: string }[] }) {
  const { locale, tx } = useTranslation();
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
          <text x={cx} y={cy + 4} textAnchor="middle" fontSize={10} fill="rgba(255,255,255,0.2)"><StaticText text={"no data"} /></text>
        )}
      </svg>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {segs.map((s, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
            <div style={{ width: 9, height: 9, borderRadius: 3, background: s.color, flexShrink: 0 }} />
            <span style={{ color: 'var(--text-muted)', minWidth: 70 }}>{tx(s.label)}</span>
            <span style={{ fontWeight: 700 }}>{s.value.toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-US')}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ────────────────────────────────────────────────
   Stat tile
   ──────────────────────────────────────────────── */
function StatTile({ label, value, color }: { label: string; value: number; color: string }) {
  const { locale, tx } = useTranslation();
  const display = value >= 1_000_000
    ? `${(value / 1_000_000).toFixed(1)}M`
    : value >= 1000
    ? `${(value / 1000).toFixed(1)}k`
    : value.toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-US');
  return (
    <div className="s-stat text-center">
      <div className="s-stat-value text-2xl" style={{ color }}>{display}</div>
      <div className="s-stat-label">{tx(label)}</div>
    </div>
  );
}

/* ════════════════════════════════════════════════
   Main page
   ════════════════════════════════════════════════ */
export default function AccountDashboardPage({ params }: { params: Promise<{ accountId: string }> }) {
  const { locale, tx } = useTranslation();
  const { accountId } = use(params);
  const router = useRouter();

  const [tab, setTab] = useState<'overview' | 'analytics'>('overview');
  const [accountName, setAccountName] = useState('');
  const [bufferEmail, setBufferEmail] = useState('');
  const [channels, setChannels] = useState<Channel[]>([]);
  const [loadingChannels, setLoadingChannels] = useState(true);
  const [loadingOverview, setLoadingOverview] = useState(true);
  const [channelError, setChannelError] = useState('');
  const [allChannelData, setAllChannelData] = useState<ChannelData[]>([]);

  const [selectedCh, setSelectedCh] = useState<Channel | null>(null);
  const [analytics, setAnalytics] = useState<Analytics | null>(null);
  const [loadingA, setLoadingA] = useState(false);
  const [errorA, setErrorA] = useState('');

  useEffect(() => { load(false); }, [accountId]);

  async function load(bust = false) {
    setLoadingChannels(true);
    setLoadingOverview(true);
    setChannelError('');
    const bustParam = bust ? '?bust=1' : '';
    try {
      const [aR, cR] = await Promise.all([
        fetch(`/api/buffer/accounts/${accountId}`),
        fetch(`/api/buffer/${accountId}/channels${bustParam}`),
      ]);
      const aD = await aR.json();
      if (!aR.ok) throw new Error(aD.error);
      setAccountName(aD.name);
      setBufferEmail(aD.bufferAccount?.email ?? '');
      const cD = await cR.json();
      if (!cR.ok) throw new Error(cD.error);
      const chs: Channel[] = cD.channels ?? [];
      setChannels(chs);
      setLoadingChannels(false);

      // Load analytics per channel, two at a time, to avoid 429 from Buffer
      const BATCH = 2;
      const results: { posts: Post[] }[] = [];
      for (let i = 0; i < chs.length; i += BATCH) {
        const batch = chs.slice(i, i + BATCH);
        const batchResults = await Promise.all(
          batch.map(ch =>
            fetch(`/api/buffer/${accountId}/analytics?channelId=${ch.id}`)
              .then(r => r.json())
              .catch(() => ({ posts: [] }))
          )
        );
        results.push(...batchResults);
        if (i + BATCH < chs.length) await new Promise(r => setTimeout(r, 500));
      }
      setAllChannelData(chs.map((ch, i) => ({ channel: ch, posts: results[i]?.posts ?? [] })));
    } catch (e: unknown) {
      setChannelError(e instanceof Error ? e.message : tx('Failed to load'));
      setLoadingChannels(false);
    } finally {
      setLoadingOverview(false);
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

  const initials = accountName ? accountName.charAt(0).toUpperCase() : 'B';

  return (
    <div style={{ maxWidth: 980 }}>

      {/* ── Header ── */}
      <div className="flex items-center gap-4 mb-7">
        <button onClick={() => router.push('/social-media')}
          className="s-btn s-btn-secondary flex-shrink-0 !p-0 w-9 h-9 flex items-center justify-center text-lg">
          ←
        </button>
        <div style={{ width: 48, height: 48, borderRadius: 14, background: 'linear-gradient(135deg,#8CB43D,#00c2a8)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 22, fontWeight: 900, color: '#fff', flexShrink: 0 }}>
          {initials}
        </div>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 800, margin: 0 }}>{accountName || tx("Loading...")}</h1>
          {bufferEmail && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{bufferEmail}</div>}
        </div>
        <div className="ml-auto flex gap-2">
          <div className="s-badge s-badge-muted flex items-center gap-1.5">
            <span style={{ color: '#10b981', fontSize: 9 }}>●</span>
            {channels.length} {' '}<StaticText text={"channel"} />{channels.length !== 1 ? 's' : ''} {' '}<StaticText text={"connected"} /></div>
          <button onClick={() => load(true)} className="s-btn s-btn-secondary s-btn-xs">
            <StaticText text="↺ Refresh" /></button>
        </div>
      </div>

      {/* ── Tabs ── */}
      <div className="flex gap-0.5 mb-7 w-fit">
        {(['overview', 'analytics'] as const).map(t => (
          <button key={t} onClick={() => setTab(t)}
            className="s-pill"
            data-active={tab === t}
            style={tab === t ? { background: 'var(--accent)', color: '#fff', borderColor: 'var(--accent)' } : {}}>
            {t === 'overview' ? tx("◧ Overview") : tx("◈ Analytics")}
          </button>
        ))}
      </div>

      {channelError && (
        <div className="rounded-xl p-4 mb-6 text-[13px]" style={{ background: 'var(--danger-light)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--danger)' }}>
          {channelError}
        </div>
      )}

      {/* ════════ OVERVIEW ════════ */}
      {tab === 'overview' && (
        <div>
          {loadingChannels ? (
            <div className="s-empty"><div className="s-spinner" /><div className="s-empty-desc"><StaticText text={"Loading channels..."} /></div></div>
          ) : channels.length === 0 ? (
            <div className="s-empty mb-8">
              <div className="s-empty-icon">◑</div>
              <div className="s-empty-title"><StaticText text={"No channels connected"} /></div>
              <div className="s-empty-desc">
                <StaticText text={"Go to"} />{' '}<strong>publish.buffer.com</strong> {' '}<StaticText text={"→ Connect channels, then click Refresh."} /></div>
            </div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(290px, 1fr))', gap: 16, marginBottom: 32 }}>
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

                      <div className="flex gap-1.5 flex-wrap mb-4">
                        {ch.isDisconnected
                          ? <span className="s-badge s-badge-danger"><StaticText text={"● Disconnected"} /></span>
                          : ch.isLocked
                          ? <span className="s-badge s-badge-warning"><StaticText text={"● Locked"} /></span>
                          : <span className="s-badge s-badge-success"><StaticText text={"● Active"} /></span>
                        }
                        {ch.timezone && (
                          <span className="s-badge s-badge-muted">
                            {ch.timezone.replace(/_/g, ' ')}
                          </span>
                        )}
                      </div>

                      <button onClick={() => { setTab('analytics'); loadAnalytics(ch); }}
                        style={{ width: '100%', padding: '9px 0', borderRadius: 8, border: 'none', background: s.grad, color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer' }}>
                        <StaticText text={"View Analytics"} /></button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Views Over Time chart */}
          {!loadingChannels && channels.length > 0 && (
            <div className="s-card" style={{ padding: '22px 26px' }}>
              <div className="flex items-baseline gap-2.5 mb-1.5">
                <div className="text-[15px] font-bold"><StaticText text={"Views Over Time"} /></div>
                <div className="text-xs" style={{ color: 'var(--text-muted)' }}><StaticText text={"impressions across all channels"} /></div>
              </div>
              <ViewsOverTimeChart data={allChannelData} loading={loadingOverview} />
            </div>
          )}
        </div>
      )}

      {/* ════════ ANALYTICS ════════ */}
      {tab === 'analytics' && (
        <div>
          {/* Channel pills */}
          {channels.length > 0 && (
            <div className="flex gap-2 flex-wrap mb-6">
              {channels.map(ch => {
                const s = svc(ch.service);
                const isSel = selectedCh?.id === ch.id;
                return (
                  <button key={ch.id} onClick={() => loadAnalytics(ch)}
                    className="s-pill flex items-center gap-2"
                    data-active={isSel}
                    style={isSel ? { borderColor: s.color, background: `${s.color}1a`, color: s.color } : {}}>
                    <span>{s.icon}</span> {ch.name}
                  </button>
                );
              })}
              {!selectedCh && (
                <span className="self-center text-[13px] ml-1" style={{ color: 'var(--text-muted)' }}><StaticText text={"← pick a channel"} /></span>
              )}
            </div>
          )}

          {loadingA && <div className="s-empty"><div className="s-spinner" /><div className="s-empty-desc"><StaticText text={"Loading analytics..."} /></div></div>}
          {errorA && <div className="rounded-xl p-4 text-[13px]" style={{ background: 'var(--danger-light)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--danger)' }}>{errorA}</div>}

          {analytics && selectedCh && (() => {
            const t = analytics.totals;
            const engRate = t.impressions > 0 ? ((t.engagements / t.impressions) * 100).toFixed(2) : '0.00';
            return (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 10, marginBottom: 18 }}>
                  <StatTile label={tx("Impressions")} value={t.impressions} color="#8CB43D" />
                  <StatTile label={tx("Engagements")} value={t.engagements} color="#00c2a8" />
                  <StatTile label={tx("Likes")}        value={t.likes}       color="#e91e8c" />
                  <StatTile label={tx("Comments")}     value={t.comments}    color="#f59e0b" />
                  <StatTile label={tx("Shares")}       value={t.shares}      color="#10b981" />
                  <StatTile label={tx("Clicks")}       value={t.clicks}      color="#3b82f6" />
                </div>

                <div style={{ display: 'inline-flex', alignItems: 'center', gap: 8, padding: '8px 16px', borderRadius: 24, background: 'rgba(140,180,61,0.1)', border: '1px solid rgba(140,180,61,0.25)', fontSize: 13, fontWeight: 700, color: 'var(--accent)', marginBottom: 20 }}>
                  <StaticText text={"◈ Engagement rate:"} />{' '}{engRate}%
                  <span style={{ fontWeight: 400, color: 'var(--text-muted)', fontSize: 11 }}><StaticText text={"across"} />{' '}{analytics.posts.length} {' '}<StaticText text={"posts"} /></span>
                </div>

                <div className="grid gap-4 mb-5" style={{ gridTemplateColumns: '1fr 260px' }}>
                  <div className="s-card" style={{ padding: '20px 22px' }}>
                    <div className="text-[13px] font-bold mb-1.5">
                      <StaticText text={"Impressions per Post"} /><span className="font-normal text-[11px] ml-2" style={{ color: 'var(--text-muted)' }}><StaticText text={"last"} />{' '}{Math.min(analytics.posts.length, 14)}</span>
                    </div>
                    <BarChart posts={analytics.posts} />
                  </div>

                  <div className="s-card" style={{ padding: '20px 22px' }}>
                    <div className="text-[13px] font-bold mb-3.5"><StaticText text={"Engagement Mix"} /></div>
                    <DonutChart segs={[
                      { label: 'Likes',    value: t.likes,    color: '#e91e8c' },
                      { label: 'Comments', value: t.comments, color: '#f59e0b' },
                      { label: 'Shares',   value: t.shares,   color: '#10b981' },
                      { label: 'Clicks',   value: t.clicks,   color: '#3b82f6' },
                    ]} />
                  </div>
                </div>

                <div className="s-info mb-5.5 text-xs">
                  <StaticText text={"Geographic breakdown, story views, and saves → view directly in TikTok Studio / Instagram Insights / YouTube Studio."} /></div>

                <div className="s-label mb-3"><StaticText text={"Recent Posts"} /></div>
                {analytics.posts.length === 0 ? (
                  <div className="s-empty"><div className="s-empty-desc"><StaticText text={"No sent posts found yet."} /></div></div>
                ) : (
                  <div className="flex flex-col gap-2">
                    {analytics.posts.slice(0, 10).map(post => {
                      const s = post.statistics ?? {} as PostStats;
                      return (
                        <div key={post.id} className="s-card flex gap-4 items-center" style={{ padding: '13px 16px' }}>
                          <div className="flex-1 min-w-0">
                            <div className="text-[13px] truncate mb-0.5">
                              {post.text || <em className="opacity-40"><StaticText text={"No caption"} /></em>}
                            </div>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                              {(post.sentAt ?? post.scheduledAt)
                                ? new Date((post.sentAt ?? post.scheduledAt)!).toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-US', { dateStyle: 'medium' })
                                : post.status}
                            </div>
                          </div>
                          <div style={{ display: 'flex', gap: 20, flexShrink: 0 }}>
                            {[
                              { label: 'Views',    val: s.impressions ?? 0, c: '#8CB43D' },
                              { label: 'Likes',    val: s.likes ?? 0,       c: '#e91e8c' },
                              { label: 'Comments', val: s.comments ?? 0,    c: '#f59e0b' },
                              { label: 'Shares',   val: s.shares ?? 0,      c: '#10b981' },
                            ].map(st => (
                              <div key={st.label} style={{ textAlign: 'center' }}>
                                <div style={{ fontWeight: 700, fontSize: 13, color: st.c }}>{st.val.toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-US')}</div>
                                <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{tx(st.label)}</div>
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

          {!selectedCh && !loadingA && (
            <div className="s-empty">
              <div className="s-empty-desc"><StaticText text={"Select a channel above to see its analytics."} /></div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
