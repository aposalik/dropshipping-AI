'use client';
import { useState, useCallback } from 'react';
import { useTranslation } from '@/lib/i18n';
import TopBar from '@/components/TopBar';

/* ─── Types ─────────────────────────────────────────────────── */
type SourceId = 'tiktok_shop' | 'meta_ads' | 'tiktok_search' | 'reddit' | 'instagram_reels';
type ClassLabel = 'test' | 'investigate' | 'watch' | 'reject' | 'all';
type ViewMode = 'clusters' | 'grid';

interface TikTokVideo {
  id: string;
  webVideoUrl: string;
  coverUrl: string;
  text: string;
  createTimeISO: string;
  authorName: string;
  authorAvatar: string;
  authorNickname: string;
  authorUniqueId?: string;
  playCount: number;
  diggCount: number;
  shareCount: number;
  commentCount: number;
  collectCount: number;
  duration: number;
  musicName: string;
  musicAuthor: string;
  hashtags: string[];
  engagement?: number;
  productRelevance?: number;
  signal?: ClassLabel;
}

interface ProductCluster {
  id: string;
  tag: string | null;
  videoIds: string[];
  videos: TikTokVideo[];
  uniqueAuthors: number;
  totalPlays: number;
  avgEngagement: number;
  bestEngagement: number;
  signal: string;
  clusterScore: number;
}

interface RunStats {
  tiktok_search: number;
  tiktok_shop: number;
  meta_ads: number;
  instagram_reels: number;
  total_candidates: number;
  test: number;
  investigate: number;
  watch: number;
  reject: number;
}

/* ─── Constants ─────────────────────────────────────────────── */
const NICHES = [
  'All Niches', 'Pet Care', 'Baby & New Parents', 'Home Gadgets', 'Kitchen',
  'Beauty & Wellness', 'Fitness', 'Car Accessories', 'Travel',
  'Cleaning & Organization', 'Garden & Outdoor', 'Pain Relief & Comfort',
  'Kids & Education', 'Personal Safety',
];

const SIGNAL_CONFIG: Record<ClassLabel, { color: string; bg: string; border: string; emoji: string; label: string; explain: string }> = {
  test: {
    color: '#34d399', bg: 'rgba(52,211,153,0.15)', border: 'rgba(52,211,153,0.4)',
    emoji: '🔥', label: 'Test Now',
    explain: 'Strong signal. Multiple validation points. Low competition. Worth spending ad budget on this.',
  },
  investigate: {
    color: '#5b9af5', bg: 'rgba(91,154,245,0.15)', border: 'rgba(91,154,245,0.4)',
    emoji: '🔍', label: 'Investigate',
    explain: 'Interesting signal but missing some validation. Research the product more before testing.',
  },
  watch: {
    color: '#fbbf24', bg: 'rgba(251,191,36,0.15)', border: 'rgba(251,191,36,0.4)',
    emoji: '👁', label: 'Watch',
    explain: 'Too early or not enough data. Keep an eye on it — could develop into a real opportunity.',
  },
  reject: {
    color: '#f87171', bg: 'rgba(248,113,113,0.12)', border: 'rgba(248,113,113,0.3)',
    emoji: '✕', label: 'Skip',
    explain: 'Failed a hard gate: too many sellers, declining trend, brand-owned, or bad economics.',
  },
  all: { color: 'var(--accent)', bg: 'rgba(140,180,61,0.1)', border: 'rgba(140,180,61,0.3)', emoji: '◈', label: 'All', explain: '' },
};

/* ─── Helpers ────────────────────────────────────────────────── */
function formatCount(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${(n / 1_000).toFixed(1)}K`;
  return String(n);
}

function timeAgo(iso: string): string {
  if (!iso) return '';
  const ms = Date.now() - new Date(iso).getTime();
  const mins = Math.floor(ms / 60000);
  const hrs = Math.floor(mins / 60);
  const days = Math.floor(hrs / 24);
  if (days >= 30) return `${Math.floor(days / 30)}mo ago`;
  if (days >= 1) return `${days}d ago`;
  if (hrs >= 1) return `${hrs}h ago`;
  return `${mins}m ago`;
}

function formatDate(iso: string): string {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

/* ─── Signal Legend Modal ────────────────────────────────────── */
function SignalLegend({ onClose }: { onClose: () => void }) {
  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, background: 'rgba(0,0,0,0.6)',
        zIndex: 300, display: 'flex', alignItems: 'center', justifyContent: 'center',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          background: 'var(--surface)', border: '1px solid var(--border)',
          borderRadius: 16, padding: 28, maxWidth: 460, width: '90%',
        }}
      >
        <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 20 }}>What do the signals mean?</div>
        {(['test', 'investigate', 'watch', 'reject'] as ClassLabel[]).map(k => {
          const s = SIGNAL_CONFIG[k];
          return (
            <div key={k} style={{
              display: 'flex', gap: 14, marginBottom: 18, alignItems: 'flex-start',
            }}>
              <div style={{
                width: 36, height: 36, borderRadius: 8, flexShrink: 0,
                background: s.bg, border: `1px solid ${s.border}`,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                fontSize: 18,
              }}>{s.emoji}</div>
              <div>
                <div style={{ fontWeight: 700, color: s.color, marginBottom: 3 }}>{s.label}</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.5 }}>{s.explain}</div>
              </div>
            </div>
          );
        })}
        <button onClick={onClose} className="s-btn s-btn-secondary w-full mt-1">Got it</button>
      </div>
    </div>
  );
}

/* ─── TikTok Video Card ──────────────────────────────────────── */
function TikTokCard({ video }: { video: TikTokVideo }) {
  const [hovered, setHovered] = useState(false);
  const [imgErr, setImgErr] = useState(false);
  const signal = video.signal ? SIGNAL_CONFIG[video.signal] : null;
  const dateStr = formatDate(video.createTimeISO);
  const agoStr = timeAgo(video.createTimeISO);

  return (
    <div
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        position: 'relative', borderRadius: 12, overflow: 'hidden',
        aspectRatio: '9/16', background: '#111',
        border: hovered ? '2px solid var(--accent)' : '2px solid transparent',
        cursor: 'pointer', transition: 'border-color 0.15s',
        boxShadow: hovered ? '0 0 0 1px rgba(140,180,61,0.3)' : 'none',
      }}
    >
      {/* Thumbnail */}
      {video.coverUrl && !imgErr ? (
        <img
          src={video.coverUrl}
          alt=""
          onError={() => setImgErr(true)}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
      ) : (
        <div style={{
          width: '100%', height: '100%',
          background: 'linear-gradient(160deg, #1a1a2e, #16213e)',
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          fontSize: 40, color: 'var(--border)',
        }}>
          ▶
        </div>
      )}

      {/* Dark gradient overlay */}
      <div style={{
        position: 'absolute', inset: 0,
        background: 'linear-gradient(to top, rgba(0,0,0,0.9) 0%, rgba(0,0,0,0.3) 50%, rgba(0,0,0,0.1) 100%)',
      }} />

      {/* Signal badge top-left */}
      {signal && (
        <div style={{
          position: 'absolute', top: 8, left: 8,
          background: signal.bg, border: `1px solid ${signal.border}`,
          borderRadius: 6, padding: '3px 8px',
          fontSize: 10, fontWeight: 700, color: signal.color,
          backdropFilter: 'blur(4px)',
        }}>
          {signal.emoji} {signal.label}
        </div>
      )}

      {/* Date top-right */}
      {agoStr && (
        <div style={{
          position: 'absolute', top: 8, right: 8,
          background: 'rgba(0,0,0,0.6)', borderRadius: 6,
          padding: '3px 7px', fontSize: 10, color: 'rgba(255,255,255,0.8)',
          backdropFilter: 'blur(4px)',
        }}>
          {agoStr}
        </div>
      )}

      {/* Right side stats */}
      <div style={{
        position: 'absolute', right: 8, bottom: 100,
        display: 'flex', flexDirection: 'column', gap: 14, alignItems: 'center',
      }}>
        {[
          { icon: '❤️', val: video.diggCount },
          { icon: '💬', val: video.commentCount },
          { icon: '↗', val: video.shareCount },
          { icon: '🔖', val: video.collectCount },
        ].map(s => (
          <div key={s.icon} style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 18, lineHeight: 1 }}>{s.icon}</div>
            <div style={{ fontSize: 10, color: '#fff', fontWeight: 700, marginTop: 2 }}>
              {formatCount(s.val)}
            </div>
          </div>
        ))}
      </div>

      {/* Bottom info */}
      <div style={{ position: 'absolute', bottom: 0, left: 0, right: 0, padding: '0 10px 10px' }}>
        {/* Author row */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
          {video.authorAvatar ? (
            <img
              src={video.authorAvatar}
              alt=""
              style={{ width: 26, height: 26, borderRadius: '50%', border: '1.5px solid #fff', flexShrink: 0 }}
            />
          ) : (
            <div style={{
              width: 26, height: 26, borderRadius: '50%', background: 'var(--accent)',
              display: 'flex', alignItems: 'center', justifyContent: 'center',
              fontSize: 11, fontWeight: 700, color: '#fff', flexShrink: 0,
            }}>
              {(video.authorName?.[0] ?? '?').toUpperCase()}
            </div>
          )}
          <span style={{ fontSize: 12, fontWeight: 600, color: '#fff' }}>
            @{video.authorNickname || video.authorName}
          </span>
          <span style={{ fontSize: 10, color: 'rgba(255,255,255,0.5)', marginLeft: 'auto' }}>
            {formatCount(video.playCount)} plays
          </span>
        </div>

        {/* Caption */}
        <div style={{
          fontSize: 11, color: 'rgba(255,255,255,0.9)', lineHeight: 1.4,
          display: '-webkit-box', WebkitLineClamp: hovered ? 4 : 2,
          WebkitBoxOrient: 'vertical', overflow: 'hidden',
          marginBottom: 8, transition: 'all 0.2s',
        }}>
          {video.text}
        </div>

        {/* On hover: date + product relevance score */}
        {hovered && (
          <div style={{ display: 'flex', gap: 8, marginBottom: 6, flexWrap: 'wrap' }}>
            {dateStr && (
              <span style={{ fontSize: 10, color: 'rgba(255,255,255,0.5)' }}>📅 {dateStr}</span>
            )}
            {video.productRelevance !== undefined && (
              <span style={{
                fontSize: 10, fontWeight: 700,
                color: video.productRelevance >= 20 ? '#34d399' : video.productRelevance < 0 ? '#f87171' : '#fbbf24',
              }}>
                🛒 relevance {video.productRelevance > 0 ? '+' : ''}{video.productRelevance}
              </span>
            )}
            {video.engagement !== undefined && (
              <span style={{ fontSize: 10, color: 'rgba(255,255,255,0.5)' }}>
                📊 {(video.engagement * 100).toFixed(1)}% eng
              </span>
            )}
          </div>
        )}

        {/* Music */}
        {video.musicName && (
          <div style={{
            fontSize: 10, color: 'rgba(255,255,255,0.6)',
            display: 'flex', alignItems: 'center', gap: 4, marginBottom: 8,
            whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
          }}>
            <span>♪</span>
            <span style={{ overflow: 'hidden', textOverflow: 'ellipsis' }}>
              {video.musicName} · {video.musicAuthor}
            </span>
          </div>
        )}

        {/* Action buttons */}
        <div style={{ display: 'flex', gap: 6 }}>
          <a
            href={video.webVideoUrl}
            target="_blank"
            rel="noopener noreferrer"
            onClick={e => e.stopPropagation()}
            style={{
              flex: 1, padding: '7px 0', textAlign: 'center',
              background: 'rgba(255,255,255,0.15)', backdropFilter: 'blur(6px)',
              border: '1px solid rgba(255,255,255,0.2)', borderRadius: 7,
              color: '#fff', fontSize: 11, fontWeight: 600, textDecoration: 'none',
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 4,
            }}
          >
            ▶ Watch
          </a>
          <button
            onClick={e => e.stopPropagation()}
            style={{
              flex: 1, padding: '7px 0',
              background: 'rgba(140,180,61,0.7)', backdropFilter: 'blur(6px)',
              border: '1px solid rgba(140,180,61,0.5)', borderRadius: 7,
              color: '#fff', fontSize: 11, fontWeight: 600, cursor: 'pointer',
            }}
          >
            + Save
          </button>
        </div>
      </div>
    </div>
  );
}

/* ─── Cluster Card ───────────────────────────────────────────── */
function ClusterCard({ cluster }: { cluster: ProductCluster }) {
  const [expanded, setExpanded] = useState(false);
  const s = SIGNAL_CONFIG[cluster.signal as ClassLabel] ?? SIGNAL_CONFIG.watch;
  const previews = cluster.videos.slice(0, 4);
  const extraCount = cluster.videos.length - 4;

  return (
    <div style={{
      background: 'var(--surface)', border: `1px solid ${expanded ? s.border : 'var(--border)'}`,
      borderRadius: 14, overflow: 'hidden', transition: 'border-color 0.15s',
    }}>
      {/* Header */}
      <div
        onClick={() => setExpanded(e => !e)}
        style={{ padding: '14px 16px', cursor: 'pointer', display: 'flex', gap: 12, alignItems: 'flex-start' }}
      >
        {/* 2×2 thumbnail grid */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 2, width: 80, height: 80, flexShrink: 0, borderRadius: 8, overflow: 'hidden' }}>
          {previews.map((v, i) => (
            <div key={i} style={{ background: '#1a1a2e', position: 'relative', overflow: 'hidden' }}>
              {v.coverUrl ? (
                <img src={v.coverUrl} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
              ) : (
                <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 14, color: 'var(--border)' }}>▶</div>
              )}
            </div>
          ))}
          {previews.length < 4 && Array.from({ length: 4 - previews.length }).map((_, i) => (
            <div key={`empty_${i}`} style={{ background: 'var(--surface-2)' }} />
          ))}
        </div>

        {/* Info */}
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 5, flexWrap: 'wrap' }}>
            {cluster.tag ? (
              <span style={{ fontWeight: 700, fontSize: 14 }}>#{cluster.tag}</span>
            ) : (
              <span style={{ fontWeight: 600, fontSize: 13, color: 'var(--text-muted)' }}>Unclustered video</span>
            )}
            <span style={{
              background: s.bg, border: `1px solid ${s.border}`,
              borderRadius: 6, padding: '1px 7px', fontSize: 10, fontWeight: 700, color: s.color,
            }}>
              {s.emoji} {s.label}
            </span>
          </div>

          {/* Metric pills */}
          <div style={{ display: 'flex', gap: 6, flexWrap: 'wrap' }}>
            {[
              { icon: '👥', val: `${cluster.uniqueAuthors} creator${cluster.uniqueAuthors !== 1 ? 's' : ''}` },
              { icon: '🎬', val: `${cluster.videos.length} video${cluster.videos.length !== 1 ? 's' : ''}` },
              { icon: '📊', val: `${(cluster.avgEngagement * 100).toFixed(1)}% eng.` },
              { icon: '▶', val: formatCount(cluster.totalPlays) + ' plays' },
            ].map(p => (
              <span key={p.icon} style={{
                background: 'var(--surface-2)', borderRadius: 6,
                padding: '2px 7px', fontSize: 11, color: 'var(--text-muted)',
                display: 'flex', alignItems: 'center', gap: 3,
              }}>
                {p.icon} {p.val}
              </span>
            ))}
          </div>

          {/* Why this cluster */}
          {cluster.uniqueAuthors >= 2 && (
            <div style={{ marginTop: 6, fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.4 }}>
              {cluster.uniqueAuthors} independent creators posted about this →{' '}
              {cluster.uniqueAuthors >= 3 ? 'strong product signal' : 'early signal, worth watching'}
            </div>
          )}
        </div>

        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
          {expanded ? '▲' : '▼'}
        </div>
      </div>

      {/* Expanded video grid */}
      {expanded && (
        <div style={{ borderTop: '1px solid var(--border)', padding: 12 }}>
          <div style={{
            display: 'grid',
            gridTemplateColumns: 'repeat(auto-fill, minmax(150px, 1fr))',
            gap: 10,
          }}>
            {cluster.videos.map(v => (
              <TikTokCard key={v.id} video={v} />
            ))}
          </div>
          {extraCount > 0 && (
            <div style={{ textAlign: 'center', marginTop: 10, fontSize: 12, color: 'var(--text-muted)' }}>
              + {extraCount} more
            </div>
          )}
        </div>
      )}
    </div>
  );
}

/* ─── Main Page ──────────────────────────────────────────────── */
export default function NicheScraperPage() {
  const { t } = useTranslation();
  const [activeSources, setActiveSources] = useState<Set<SourceId>>(new Set(['tiktok_search']));
  const [selectedNiche, setSelectedNiche] = useState('All Niches');
  const [signal, setSignal] = useState<ClassLabel>('all');
  const [viewMode, setViewMode] = useState<ViewMode>('clusters');
  const [search, setSearch] = useState('');
  const [videos, setVideos] = useState<TikTokVideo[]>([]);
  const [clusters, setClusters] = useState<ProductCluster[]>([]);
  const [stats, setStats] = useState<RunStats | null>(null);
  const [running, setRunning] = useState(false);
  const [loadingBackup, setLoadingBackup] = useState(false);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [lastRun, setLastRun] = useState<string | null>(null);
  const [backupMeta, setBackupMeta] = useState<{ niche: string; created_at: string; video_count: number } | null>(null);
  const [showLegend, setShowLegend] = useState(false);

  const SOURCES: { id: SourceId; label: string; icon: string; desc: string }[] = [
    { id: 'tiktok_search', label: 'TikTok Videos', icon: '🎵', desc: 'Hashtags + problem queries' },
    { id: 'tiktok_shop', label: 'TikTok Shop', icon: '🛒', desc: 'Rising listings, low sellers' },
    { id: 'meta_ads', label: 'Meta Ad Library', icon: '📢', desc: 'Fresh active ecommerce ads' },
    { id: 'instagram_reels', label: 'Instagram Reels', icon: '📸', desc: 'Cross-platform confirmation' },
    { id: 'reddit', label: 'Reddit', icon: '💬', desc: 'Problem discovery' },
  ];

  const toggleSource = (id: SourceId) => {
    setActiveSources(prev => {
      const next = new Set(prev);
      if (next.has(id)) { if (next.size > 1) next.delete(id); }
      else next.add(id);
      return next;
    });
  };

  const handleRun = useCallback(async () => {
    setRunning(true);
    setErrors({});
    try {
      const res = await fetch('/api/niche-scraper/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sources: Array.from(activeSources),
          niche: selectedNiche === 'All Niches' ? 'all' : selectedNiche.toLowerCase(),
          market: 'US',
        }),
      });
      const data = await res.json() as {
        tiktok_videos?: TikTokVideo[];
        tiktok_clusters?: ProductCluster[];
        candidates?: { classification: string; canonical_name: string }[];
        stats?: RunStats;
        errors?: Record<string, string>;
        error?: string;
      };

      if (!res.ok) {
        setErrors({ api: data.error ?? 'Run failed' });
        return;
      }

      const enrichedVideos = (data.tiktok_videos ?? []).map(v => ({
        ...v,
        signal: (v.signal ?? 'watch') as ClassLabel,
      }));

      setVideos(enrichedVideos);
      setClusters(data.tiktok_clusters ?? []);
      setStats(data.stats ?? null);
      if (data.errors) setErrors(data.errors);
      setLastRun(new Date().toLocaleTimeString());
    } catch (e) {
      setErrors({ api: (e as Error).message });
    } finally {
      setRunning(false);
    }
  }, [activeSources, selectedNiche]);

  const handleLoadBackup = useCallback(async () => {
    setLoadingBackup(true);
    setErrors({});
    try {
      const res = await fetch('/api/niche-scraper/sessions?latest=1');
      if (!res.ok) {
        const d = await res.json() as { error?: string };
        setErrors({ backup: d.error ?? 'No backup found' });
        return;
      }
      const data = await res.json() as {
        meta?: { niche: string; created_at: string; video_count: number };
        tiktok_videos?: TikTokVideo[];
        tiktok_clusters?: ProductCluster[];
        stats?: RunStats;
      };
      const enriched = (data.tiktok_videos ?? []).map(v => ({ ...v, signal: (v.signal ?? 'watch') as ClassLabel }));
      setVideos(enriched);
      setClusters(data.tiktok_clusters ?? []);
      setStats(data.stats ?? null);
      setBackupMeta(data.meta ?? null);
      setLastRun(null); // clear "last run" — this is a backup load
    } catch (e) {
      setErrors({ backup: (e as Error).message });
    } finally {
      setLoadingBackup(false);
    }
  }, []);

  // Filter for grid view
  const filteredVideos = videos.filter(v => {
    if (signal !== 'all' && v.signal !== signal) return false;
    if (search && !v.text.toLowerCase().includes(search.toLowerCase()) && !v.authorName.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  // Filter for cluster view — exclude solo entries when filtering by signal
  const filteredClusters = clusters.filter(c => {
    if (signal !== 'all' && c.signal !== signal) return false;
    if (search && c.tag && !c.tag.includes(search.toLowerCase())) return false;
    return true;
  });

  const counts = {
    all: viewMode === 'clusters' ? clusters.length : videos.length,
    test: viewMode === 'clusters'
      ? clusters.filter(c => c.signal === 'test').length
      : videos.filter(v => v.signal === 'test').length,
    investigate: viewMode === 'clusters'
      ? clusters.filter(c => c.signal === 'investigate').length
      : videos.filter(v => v.signal === 'investigate').length,
    watch: viewMode === 'clusters'
      ? clusters.filter(c => c.signal === 'watch').length
      : videos.filter(v => v.signal === 'watch').length,
    reject: viewMode === 'clusters'
      ? clusters.filter(c => c.signal === 'reject').length
      : videos.filter(v => v.signal === 'reject').length,
  };

  const hasData = videos.length > 0 || clusters.length > 0;

  return (
    <div>
      <TopBar title={t('nicheScraper.title')} subtitle={t('nicheScraper.subtitle')} />
      <div style={{ padding: 24 }}>
      {showLegend && <SignalLegend onClose={() => setShowLegend(false)} />}

      {/* Config row */}
      <div className="s-card flex gap-4 flex-wrap items-center mb-4" style={{ padding: '16px 20px' }}>
        {/* Source toggles */}
        <div className="flex gap-1.5 flex-wrap">
          {SOURCES.map(s => (
            <button
              key={s.id}
              onClick={() => toggleSource(s.id)}
              title={s.desc}
              className="s-pill flex items-center gap-1.5"
              data-active={activeSources.has(s.id)}
            >
              <span>{s.icon}</span> {s.label}
            </button>
          ))}
        </div>

        {/* Niche */}
        <select
          value={selectedNiche}
          onChange={e => setSelectedNiche(e.target.value)}
          className="s-input" style={{ width: 'auto' }}
        >
          {NICHES.map(n => <option key={n}>{n}</option>)}
        </select>

        {/* Run */}
        <button onClick={handleRun} disabled={running} className="s-btn s-btn-primary">
          {running ? '⟳ Scraping...' : '▶ Run'}
        </button>

        {/* Load Backup */}
        <button
          onClick={handleLoadBackup}
          disabled={loadingBackup || running}
          title="Load the last saved scrape — free, no API calls"
          className="s-btn s-btn-secondary s-btn-sm"
        >
          {loadingBackup ? '⟳' : '💾'} Load Backup
        </button>

        {lastRun && (
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Live · {lastRun}</span>
        )}
        {backupMeta && !lastRun && (
          <span className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
            Backup · {backupMeta.niche} · {new Date(backupMeta.created_at).toLocaleDateString('en-US', { month: 'short', day: 'numeric', hour: '2-digit', minute: '2-digit' })}
          </span>
        )}
      </div>

      {/* Errors */}
      {Object.keys(errors).length > 0 && (
        <div className="rounded-xl p-4 mb-4 text-[13px]" style={{ background: 'var(--danger-light)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--danger)' }}>
          {Object.entries(errors).map(([k, v]) => (
            <div key={k}><strong>{k}:</strong> {v}</div>
          ))}
          {errors.api?.includes('token not configured') && (
            <div className="mt-1.5 text-xs">
              Go to <a href="/settings" style={{ color: 'var(--accent)' }}>Settings</a> → Niche Scraper (Apify) and add your API token.
            </div>
          )}
        </div>
      )}

      {/* Stats row */}
      {stats && (
        <div className="flex gap-2.5 mb-4 flex-wrap">
          {[
            { label: 'Raw scraped', value: stats.tiktok_search + stats.tiktok_shop + stats.meta_ads + stats.instagram_reels, color: 'var(--text)' },
            { label: 'TikTok Videos', value: stats.tiktok_search },
            { label: 'Shop Listings', value: stats.tiktok_shop },
            { label: 'Meta Ads', value: stats.meta_ads },
          ].map(s => (
            <div key={s.label} className="s-stat" style={{ padding: '8px 14px' }}>
              <div className="s-stat-label" style={{ marginBottom: 2 }}>{s.label}</div>
              <div className="s-stat-value" style={{ fontSize: 18, color: s.color ?? 'var(--text)' }}>{s.value}</div>
            </div>
          ))}
        </div>
      )}

      {/* Filter + search bar */}
      {hasData && (
        <div className="flex gap-2 mb-4 flex-wrap items-center">
          {/* View mode toggle */}
          <div className="flex gap-1">
            {([
              { id: 'clusters' as ViewMode, label: '◈ By Product', title: 'Group videos by hashtag cluster — shows creator independence' },
              { id: 'grid' as ViewMode, label: '⊞ All Videos', title: 'Raw TikTok grid view' },
            ]).map(v => (
              <button key={v.id} onClick={() => setViewMode(v.id)} title={v.title} className="s-pill" data-active={viewMode === v.id}>
                {v.label}
              </button>
            ))}
          </div>

          {/* Signal filters */}
          <div className="flex gap-1 flex-wrap">
            {(['all', 'test', 'investigate', 'watch', 'reject'] as ClassLabel[]).map(k => {
              const s = SIGNAL_CONFIG[k];
              const count = counts[k];
              return (
                <button
                  key={k}
                  onClick={() => setSignal(k)}
                  className="s-pill flex items-center gap-1"
                  data-active={signal === k}
                  style={signal === k ? { borderColor: s.border, background: s.bg, color: s.color } : {}}
                >
                  {s.emoji} {k === 'all' ? 'All' : s.label}
                  {count > 0 && (
                    <span className="rounded-full px-1.5 min-w-4 text-center" style={{ background: 'var(--surface-2)' }}>
                      {count}
                    </span>
                  )}
                </button>
              );
            })}
          </div>

          <button onClick={() => setShowLegend(true)} className="s-btn s-btn-ghost s-btn-xs">? Signals</button>

          <input
            value={search}
            onChange={e => setSearch(e.target.value)}
            placeholder={viewMode === 'clusters' ? 'Search by hashtag...' : 'Search caption or creator...'}
            className="s-input" style={{ flex: 1, minWidth: 160, maxWidth: 260 }}
          />

          <span className="text-[11px] ml-auto" style={{ color: 'var(--text-muted)' }}>
            {viewMode === 'clusters'
              ? `${filteredClusters.filter(c => c.tag).length} clusters · ${filteredClusters.filter(c => !c.tag).length} solo`
              : `${filteredVideos.length} of ${videos.length} videos`}
          </span>
        </div>
      )}

      {/* Results */}
      {running ? (
        <div className="s-empty" style={{ padding: '80px 32px' }}>
          <div className="flex justify-center mb-4"><div className="s-spinner" style={{ width: 32, height: 32 }} /></div>
          <div className="s-empty-title">
            Scraping {[...activeSources].map(s => {
              const found = SOURCES.find(x => x.id === s);
              return found ? found.label : s;
            }).join(', ')}...
          </div>
          <div className="s-empty-desc">
            {activeSources.has('meta_ads') && !activeSources.has('tiktok_search')
              ? 'Searching Meta Ad Library for active ecommerce ads. Takes 60–120 seconds.'
              : activeSources.has('meta_ads')
              ? 'Searching TikTok + Meta Ad Library. Meta takes longer — 60–120 seconds total.'
              : 'Searching hashtags and problem queries. Clustering by creator overlap. 30–60 seconds.'}
          </div>
        </div>
      ) : !hasData ? (
        <div className="s-empty" style={{ padding: '80px 32px' }}>
          <div className="s-empty-icon" style={{ fontSize: 48 }}>🎵</div>
          <div className="s-empty-title" style={{ fontSize: 17 }}>Find your next winning product</div>
          <div className="s-empty-desc" style={{ maxWidth: 440, marginBottom: 24, fontSize: 14 }}>
            Select a niche, hit <strong style={{ color: 'var(--text)' }}>Run</strong>. The algorithm clusters videos by shared product hashtags
            and scores each cluster by <strong style={{ color: 'var(--text)' }}>creator independence</strong> — 3+ creators posting
            about the same product = real signal.
          </div>
          <div className="flex gap-2 justify-center flex-wrap">
            {(['test', 'investigate', 'watch'] as ClassLabel[]).map(k => {
              const s = SIGNAL_CONFIG[k];
              return (
                <div key={k} className="rounded-lg py-2 px-3.5 text-xs font-semibold" style={{ background: s.bg, border: `1px solid ${s.border}`, color: s.color }}>
                  {s.emoji} {s.label} — {s.explain.slice(0, 45)}...
                </div>
              );
            })}
          </div>
        </div>
      ) : viewMode === 'clusters' ? (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
          {filteredClusters.length === 0 ? (
            <div className="s-empty">
              <div className="s-empty-desc">No clusters match the current filter.</div>
            </div>
          ) : (
            filteredClusters.map(c => <ClusterCard key={c.id} cluster={c} />)
          )}
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12 }}>
          {filteredVideos.map(v => <TikTokCard key={v.id} video={v} />)}
        </div>
      )}
      </div>
    </div>
  );
}
