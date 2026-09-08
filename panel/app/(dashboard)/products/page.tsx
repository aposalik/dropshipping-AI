'use client';
import { useState, useCallback, useRef } from 'react';
import { LineChart, Line, ResponsiveContainer, Tooltip } from 'recharts';
import { useTranslation, StaticText } from '@/lib/i18n';
import TopBar from '@/components/TopBar';

const NICHES = [
  { id: 'recommended', label: 'Recommended', icon: '★' },
  { id: 'all',         label: 'All',          icon: '◈' },
  { id: 'pet',         label: 'Pet',          icon: '🐾' },
  { id: 'home',        label: 'Home',         icon: '⌂' },
  { id: 'cosmetics',   label: 'Cosmetics',    icon: '✦' },
  { id: 'gym',         label: 'Gym',          icon: '◉' },
  { id: 'tech',        label: 'Tech',         icon: '◧' },
  { id: 'kids',        label: 'Kids',         icon: '◑' },
  { id: 'outdoor',     label: 'Outdoor',      icon: '◎' },
];

interface TrendData {
  score: number;
  direction: 'rising' | 'stable' | 'declining' | 'unknown';
  data: number[];
  peak: number;
  failed?: boolean;
}

interface Product {
  id: string;
  title: string;
  category: string;
  cjPrice: number;
  sellPrice: number;
  margin: number;
  weight: number;
  image: string;
  url: string;
  score: number;
  redFlags: string[];
  niche: string;
  weeklyOrders: number;
  reviewCount: number;
  reviewStar: number;
  trend?: TrendData;
  trendLoading?: boolean;
}

function ScoreInfoTooltip() {
  const { tx } = useTranslation();
  const [visible, setVisible] = useState(false);
  const rows = [
    { label: 'High profit margin (≥65%)', points: '+20', good: true },
    { label: 'Good profit margin (50–64%)', points: '+10', good: true },
    { label: 'Price in sweet spot ($10–$50)', points: '+10', good: true },
    { label: 'Lightweight product (<300g)', points: '+5', good: true },
    { label: 'Low margin (<35%)', points: '−15', good: false },
    { label: 'Too cheap to sell (<$5)', points: '−10', good: false },
    { label: 'Heavy to ship (>2kg)', points: '−10', good: false },
    { label: 'Fragile material (glass, ceramic)', points: '−10', good: false },
    { label: 'Contains battery (customs risk)', points: '−10', good: false },
    { label: 'Liquid or spray product', points: '−5', good: false },
    { label: 'Brand name detected (legal risk)', points: '−30', good: false },
  ];
  return (
    <div style={{ position: 'relative', display: 'inline-flex', alignItems: 'center', flexShrink: 0 }}>
      <div
        onMouseEnter={() => setVisible(true)}
        onMouseLeave={() => setVisible(false)}
        style={{
          width: 17, height: 17, borderRadius: '50%',
          border: '1px solid var(--border)',
          background: 'var(--surface-2)',
          color: 'var(--text-muted)',
          fontSize: 10, fontWeight: 700,
          display: 'flex', alignItems: 'center', justifyContent: 'center',
          cursor: 'help', userSelect: 'none',
        }}
      >?</div>
      {visible && (
        <div style={{
          position: 'absolute', bottom: 'calc(100% + 8px)', left: '50%',
          transform: 'translateX(-50%)',
          width: 270, background: 'var(--surface)',
          border: '1px solid var(--border)', borderRadius: 10,
          padding: '14px 16px', zIndex: 200,
          boxShadow: '0 8px 32px rgba(0,0,0,0.35)',
          pointerEvents: 'none',
        }}>
          <div style={{ fontWeight: 700, fontSize: 13, color: 'var(--text)', marginBottom: 6 }}>
            <StaticText text={"How Products Are Scored"} /></div>
          <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 10, lineHeight: 1.5 }}>
            <StaticText text={"Every product starts at"} />{' '}<strong style={{ color: 'var(--text)' }}><StaticText text={"50 pts"} /></strong><StaticText text={". Points are added or removed based on profitability, weight, and risk."} /></div>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 5 }}>
            {rows.map(r => (
              <div key={r.label} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <span style={{ fontSize: 11, color: 'var(--text-muted)', lineHeight: 1.3 }}>{tx(r.label)}</span>
                <span style={{
                  fontSize: 11, fontWeight: 700, whiteSpace: 'nowrap',
                  color: r.good ? 'var(--success)' : 'var(--danger)',
                }}>{r.points}</span>
              </div>
            ))}
          </div>
          <div style={{
            marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border)',
            fontSize: 10, color: 'var(--text-muted)', lineHeight: 1.4,
          }}>
            <StaticText text={"Sell price = CJ cost × 3 (3× markup). Margin = profit / sell price."} /></div>
        </div>
      )}
    </div>
  );
}

function ScoreBadge({ score }: { score: number }) {
  const { tx } = useTranslation();
  const color = score >= 75 ? 'var(--success)' : score >= 50 ? 'var(--warning)' : 'var(--danger)';
  const bg = score >= 75 ? 'rgba(52,211,153,0.12)' : score >= 50 ? 'rgba(251,191,36,0.12)' : 'rgba(248,113,113,0.12)';
  const label = score >= 75 ? 'HOT' : score >= 60 ? 'GOOD' : score >= 40 ? 'MAYBE' : 'SKIP';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <div style={{
        background: bg, color, border: `1px solid ${color}`,
        borderRadius: 99, padding: '2px 8px', fontSize: 10, fontWeight: 700, letterSpacing: '0.06em',
      }}>{tx(label)}</div>
      <span style={{ color, fontWeight: 700, fontSize: 13 }}>{score}</span>
    </div>
  );
}

function TrendBadge({ trend }: { trend?: TrendData; loading?: boolean }) {
  const { tx } = useTranslation();
  if (!trend) return null;
  const map = {
    rising: { color: 'var(--success)', bg: 'rgba(52,211,153,0.12)', icon: '↑', label: 'Rising' },
    stable: { color: 'var(--accent-2)', bg: 'rgba(91,154,245,0.12)', icon: '→', label: 'Stable' },
    declining: { color: 'var(--danger)', bg: 'rgba(248,113,113,0.12)', icon: '↓', label: 'Declining' },
    unknown: { color: 'var(--text-muted)', bg: 'var(--surface-2)', icon: '?', label: 'Unknown' },
  };
  const t = map[trend.direction] ?? map.unknown;
  return (
    <div style={{
      display: 'inline-flex', alignItems: 'center', gap: 4,
      background: t.bg, color: t.color, border: `1px solid ${t.color}`,
      borderRadius: 99, padding: '2px 7px', fontSize: 10, fontWeight: 700,
    }}>
      {t.icon} {tx(t.label)} {trend.score > 0 && <span style={{ opacity: 0.7 }}>({trend.score})</span>}
    </div>
  );
}

function MiniTrendChart({ data }: { data: number[] }) {
  if (!data.length) return null;
  const chartData = data.map((v, i) => ({ i, v }));
  return (
    <ResponsiveContainer width="100%" height={32}>
      <LineChart data={chartData} margin={{ top: 2, bottom: 2, left: 0, right: 0 }}>
        <Line type="monotone" dataKey="v" dot={false} strokeWidth={1.5} stroke="var(--accent)" />
        <Tooltip
          content={({ active, payload }) =>
            active && payload?.length ? (
              <div style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 6, padding: '2px 8px', fontSize: 11 }}>
                {payload[0].value}
              </div>
            ) : null
          }
        />
      </LineChart>
    </ResponsiveContainer>
  );
}

function ProductCard({
  product, onCheckTrend,
}: {
  product: Product;
  onCheckTrend: (id: string, keyword: string) => void;
}) {
  const { locale, tx } = useTranslation();
  const [imgErr, setImgErr] = useState(false);
  const margin = product.margin;
  const marginColor = margin >= 60 ? 'var(--success)' : margin >= 40 ? 'var(--warning)' : 'var(--danger)';

  return (
    <div style={{
      background: 'var(--surface)', border: '1px solid var(--border)',
      borderRadius: 12, overflow: 'hidden', display: 'flex', flexDirection: 'column',
      transition: 'border-color 0.15s',
    }}>
      {/* Image */}
      <div style={{ position: 'relative', height: 160, background: 'var(--surface-2)', overflow: 'hidden', flexShrink: 0 }}>
        {product.image && !imgErr ? (
          <img
            src={product.image} alt={product.title}
            onError={() => setImgErr(true)}
            style={{ width: '100%', height: '100%', objectFit: 'cover' }}
          />
        ) : (
          <div style={{ width: '100%', height: '100%', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 40, color: 'var(--border)' }}>◈</div>
        )}
        {/* Score overlay */}
        <div style={{ position: 'absolute', top: 8, right: 8 }}>
          <ScoreBadge score={product.score} />
        </div>
      </div>

      {/* Content */}
      <div style={{ padding: '12px 14px', flex: 1, display: 'flex', flexDirection: 'column', gap: 8 }}>
        {/* Category */}
        {product.category && (
          <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            {product.category}
          </div>
        )}

        {/* Title */}
        <div style={{ fontSize: 13, fontWeight: 600, lineHeight: 1.35, color: 'var(--text)',
          display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical', overflow: 'hidden' }}>
          {product.title}
        </div>

        {/* Pricing row */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12, flexWrap: 'wrap' }}>
          <span style={{ color: 'var(--text-muted)' }}>CJ: <strong style={{ color: 'var(--text)' }}>${product.cjPrice.toFixed(2)}</strong></span>
          <span style={{ color: 'var(--text-muted)' }}><StaticText text={"Sell:"} />{' '}<strong style={{ color: 'var(--success)' }}>${product.sellPrice.toFixed(2)}</strong></span>
          <span style={{ background: 'rgba(52,211,153,0.1)', color: marginColor, border: `1px solid ${marginColor}`, borderRadius: 99, padding: '1px 6px', fontSize: 10, fontWeight: 700 }}>
            {margin}<StaticText text={"% margin"} /></span>
        </div>

        {/* CJ Stats — populated from product detail API */}
        <div style={{
          background: 'var(--surface-2)', borderRadius: 8,
          padding: '8px 10px', display: 'grid',
          gridTemplateColumns: '1fr 1fr 1fr', gap: 6,
        }}>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 9, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 3 }}><StaticText text={"Weekly Orders"} /></div>
            {product.weeklyOrders > 0 ? (() => {
              const hot = product.weeklyOrders >= 100;
              const good = product.weeklyOrders >= 20;
              const color = hot ? 'var(--success)' : good ? 'var(--warning)' : 'var(--text-muted)';
              return <div style={{ fontSize: 13, fontWeight: 700, color }}>{hot ? '↑ ' : good ? '→ ' : '↓ '}{product.weeklyOrders}</div>;
            })() : <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>—</div>}
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 9, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 3 }}><StaticText text={"Reviews"} /></div>
            {product.reviewCount > 0
              ? <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)' }}>{product.reviewCount.toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-US')}</div>
              : <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>—</div>}
          </div>
          <div style={{ textAlign: 'center' }}>
            <div style={{ fontSize: 9, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 3 }}><StaticText text={"Rating"} /></div>
            {product.reviewStar > 0
              ? <div style={{ fontSize: 13, fontWeight: 700, color: product.reviewStar >= 4.5 ? 'var(--success)' : product.reviewStar >= 3.5 ? 'var(--warning)' : 'var(--danger)' }}>{product.reviewStar.toFixed(1)} ★</div>
              : <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>—</div>}
          </div>
        </div>

        {/* Weight */}
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          <StaticText text={"Weight:"} />{' '}{product.weight > 0 ? `${product.weight < 1 ? `${Math.round(product.weight * 1000)}g` : `${product.weight.toFixed(2)}kg`}` : tx("unknown")}
        </div>

        {/* Trends row */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {product.trendLoading ? (
            <div style={{ fontSize: 10, color: 'var(--text-muted)' }}><StaticText text={"Checking trends..."} /></div>
          ) : product.trend && !product.trend.failed ? (
            <>
              <TrendBadge trend={product.trend} />
              {product.trend.data.length > 0 && (
                <div style={{ flex: 1, minWidth: 80 }}>
                  <MiniTrendChart data={product.trend.data} />
                </div>
              )}
            </>
          ) : (
            <button
              onClick={() => onCheckTrend(product.id, product.title.split(' ').slice(0, 3).join(' '))}
              style={{
                background: 'transparent',
                border: `1px solid ${product.trend?.failed ? 'rgba(248,113,113,0.4)' : 'var(--border)'}`,
                color: product.trend?.failed ? 'var(--danger)' : 'var(--text-muted)',
                borderRadius: 6, padding: '3px 8px',
                fontSize: 10, cursor: 'pointer', fontWeight: 600,
              }}
            >
              {product.trend?.failed ? tx("Trends unavailable — configure SerpAPI") : tx("Check Trends")}
            </button>
          )}
        </div>

        {/* Red flags */}
        {(product.redFlags?.length ?? 0) > 0 && (
          <div className="flex gap-1 flex-wrap">
            {(product.redFlags ?? []).map(f => (
              <span key={f} className="s-badge s-badge-danger" style={{ fontSize: 9, padding: '1px 6px' }}>{f}</span>
            ))}
          </div>
        )}

        {/* Actions */}
        <div className="flex gap-1.5 mt-auto pt-1">
          <a href={product.url} target="_blank" rel="noopener noreferrer" className="s-btn s-btn-secondary s-btn-xs flex-1 justify-center no-underline">
            <StaticText text={"View on CJ"} /></a>
          <button className="s-btn s-btn-accent-outline s-btn-xs flex-1 justify-center">
            <StaticText text={"Add to Store"} /></button>
        </div>
      </div>
    </div>
  );
}

export default function ProductsPage() {
  const { tx } = useTranslation();
  const { t } = useTranslation();
  const [source, setSource] = useState<'cj' | 'zendrop'>('cj');
  const [niche, setNiche] = useState('all');
  const [search, setSearch] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const [hasMore, setHasMore] = useState(false);
  const abortRef = useRef<AbortController | null>(null);

  const fetchProducts = useCallback(async (n: string, q: string, p: number, refresh = false, src?: 'cj' | 'zendrop') => {
    if (abortRef.current) abortRef.current.abort();
    abortRef.current = new AbortController();

    setLoading(true);
    setError('');

    try {
      const activeSrc = src ?? source;

      if (activeSrc === 'zendrop') {
        // Zendrop's API is Cloudflare-protected and only works from the browser.
        // We fetch the token from our server, then call Zendrop directly.
        const tokenRes = await fetch('/api/zendrop/token', { signal: abortRef.current.signal });
        if (!tokenRes.ok) {
          const d = await tokenRes.json().catch(() => ({}));
          setError((d as { error?: string }).error ?? 'Zendrop token not configured');
          setProducts([]); setHasMore(false); return;
        }
        const { token, base } = await tokenRes.json() as { token: string; base: string };
        const params = new URLSearchParams({ limit: '30', page: String(p) });
        if (q.trim()) params.set('query', q.trim());
        const zdRes = await fetch(`${base}/catalog?${params}`, {
          headers: { 'Authorization': `Bearer ${token}`, 'Accept': 'application/json' },
          signal: abortRef.current.signal,
        });
        const ct = zdRes.headers.get('content-type') ?? '';
        if (!ct.includes('application/json')) {
          setError(tx("Zendrop API returned HTML — check your API base URL in Settings."));
          setProducts([]); setHasMore(false); return;
        }
        const data = await zdRes.json();
        if (!zdRes.ok) {
          setError((data as { message?: string }).message ?? `Zendrop error ${zdRes.status}`);
          setProducts([]); setHasMore(false); return;
        }
        const raw = ((data as Record<string, unknown>)?.data ?? (data as Record<string, unknown>)?.products ?? (data as Record<string, unknown>)?.items ?? []) as Product[];
        const total = Number((data as Record<string, unknown>)?.total ?? raw.length);
        setProducts(p === 1 ? raw : prev => [...prev, ...raw]);
        setHasMore(p * 30 < total);
        return;
      }

      let url: string;
      if (n === 'recommended') {
        url = `/api/cj/recommended${refresh ? '?refresh=1' : ''}`;
      } else {
        const params = new URLSearchParams({ niche: n, page: String(p) });
        if (q.trim()) params.set('q', q.trim());
        if (refresh) params.set('refresh', '1');
        url = `/api/cj/products?${params}`;
      }

      const res = await fetch(url, { signal: abortRef.current.signal });
      const data = await res.json();

      if ((data as { error?: string }).error && !((data as { products?: Product[] }).products?.length)) {
        setError((data as { error: string }).error);
        setProducts([]);
        setHasMore(false);
      } else {
        const incoming: Product[] = (data as { products?: Product[] }).products ?? [];
        setProducts(p === 1 || n === 'recommended' ? incoming : prev => [...prev, ...incoming]);
        setHasMore(n === 'recommended' ? false : ((data as { hasMore?: boolean }).hasMore ?? incoming.length >= 50));
      }
    } catch (e: unknown) {
      if ((e as Error).name !== 'AbortError') setError(tx("Failed to fetch products."));
    } finally {
      setLoading(false);
    }
  }, [source, tx]);

  const handleSearch = () => {
    setPage(1);
    fetchProducts(niche, search, 1);
  };

  const handleRefresh = () => {
    setPage(1);
    setProducts([]);
    fetchProducts(niche, search, 1, true);
  };

  const handleNiche = (n: string) => {
    setNiche(n);
    setSearch('');
    setPage(1);
    fetchProducts(n, '', 1);
  };

  const handleLoadMore = () => {
    const next = page + 1;
    setPage(next);
    fetchProducts(niche, search, next);
  };

  const checkTrend = async (id: string, keyword: string) => {
    setProducts(prev => prev.map(p => p.id === id ? { ...p, trendLoading: true, trend: undefined } : p));
    try {
      const res = await fetch(`/api/trends?q=${encodeURIComponent(keyword)}`);
      const trend = await res.json();
      setProducts(prev => prev.map(p => p.id === id ? { ...p, trend, trendLoading: false } : p));
    } catch {
      setProducts(prev => prev.map(p => p.id === id ? { ...p, trendLoading: false } : p));
    }
  };

  const checkAllTrends = async () => {
    const unscored = products.filter(p => !p.trend && !p.trendLoading).slice(0, 6);
    for (const p of unscored) {
      const keyword = p.title.split(' ').slice(0, 3).join(' ');
      await checkTrend(p.id, keyword);
      await new Promise(r => setTimeout(r, 800));
    }
  };

  const hotCount = products.filter(p => p.score >= 75).length;
  const avgMargin = products.length ? Math.round(products.reduce((s, p) => s + p.margin, 0) / products.length) : 0;

  return (
    <div>
      <TopBar title={t('viralTracker.title')} subtitle={t('viralTracker.subtitle')} />
      <div style={{ padding: 24 }}>
      {/* Header */}
      <div style={{ marginBottom: 24 }}>
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 12 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 7 }}>
            <ScoreInfoTooltip />
          </div>

          {/* Source toggle */}
          <div className="flex gap-1 p-1 rounded-[10px]" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
            {([
              { id: 'cj', label: 'CJ Dropshipping' },
              { id: 'zendrop', label: 'Zendrop' },
            ] as const).map(s => (
              <button
                key={s.id}
                onClick={() => {
                  setSource(s.id);
                  setProducts([]);
                  setPage(1);
                  setNiche('all');
                  setSearch('');
                  fetchProducts('all', '', 1, false, s.id);
                }}
                className="s-pill" data-active={source === s.id}
                style={{ border: 'none', borderRadius: 7 }}
              >
                {tx(s.label)}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Stats row (shown when products loaded) */}
      {products.length > 0 && (
        <div className="flex gap-3 mb-5 flex-wrap">
          {[
            { label: 'Products', value: products.length },
            { label: 'Hot Products', value: hotCount, color: 'var(--success)' },
            { label: 'Avg Margin', value: `${avgMargin}%`, color: avgMargin >= 50 ? 'var(--success)' : 'var(--warning)' },
          ].map(s => (
            <div key={s.label} className="s-stat" style={{ padding: '10px 16px' }}>
              <div className="s-stat-label" style={{ marginBottom: 2 }}>{tx(s.label)}</div>
              <div className="s-stat-value" style={{ fontSize: 18, color: s.color ?? 'var(--text)' }}>{s.value}</div>
            </div>
          ))}
        </div>
      )}

      {/* Niche tabs — CJ only */}
      {source === 'cj' && <div className="flex gap-1.5 mb-4 flex-wrap">
        {NICHES.map(n => (
          <button key={n.id} onClick={() => handleNiche(n.id)} className="s-pill flex items-center gap-1.5" data-active={niche === n.id}>
            <span>{n.icon}</span> {tx(n.label)}
          </button>
        ))}
      </div>}

      {/* Search bar */}
      <div className="flex gap-2 mb-6">
        <input
          placeholder={tx("Search specific product (e.g. posture corrector)...")}
          value={search}
          onChange={e => setSearch(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleSearch()}
          className="s-input" style={{ flex: 1, maxWidth: 420 }}
        />
        <button onClick={handleSearch} disabled={loading} className="s-btn s-btn-primary">
          {loading ? tx("Fetching...") : source === 'zendrop' ? tx("Search Zendrop") : tx("Search CJ")}
        </button>
        {products.length > 0 && (
          <button onClick={handleRefresh} disabled={loading} title={tx("Bypass cache and fetch fresh results from CJ")} className="s-btn s-btn-secondary">
            <StaticText text={"Refresh"} /></button>
        )}
      </div>

      {/* Error */}
      {error && (
        <div className="rounded-xl p-4 mb-5 text-[13px]" style={{ background: 'var(--danger-light)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--danger)' }}>
          <strong><StaticText text={"Error:"} /></strong> {error}
          {error.includes('cj_email') && (
            <div className="mt-1.5 text-xs" style={{ color: 'var(--text-muted)' }}>
              <StaticText text={"Go to"} />{' '}<a href="/settings" style={{ color: 'var(--accent)' }}><StaticText text={"Settings"} /></a> {' '}<StaticText text={"and add your CJ Dropshipping email and password."} /></div>
          )}
        </div>
      )}

      {/* Sorting key */}
      {products.length > 0 && (
        <div style={{ marginBottom: 12, fontSize: 11, color: 'var(--text-muted)', display: 'flex', gap: 16 }}>
          <span><StaticText text={"Sorted by score (highest first)"} /></span>
          <span style={{ color: 'var(--success)' }}><StaticText text={"GREEN = 75+"} /></span>
          <span style={{ color: 'var(--warning)' }}><StaticText text={"YELLOW = 50–74"} /></span>
          <span style={{ color: 'var(--danger)' }}><StaticText text={"RED = below 50"} /></span>
        </div>
      )}

      {/* Product grid */}
      {products.length > 0 ? (
        <>
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 14 }}>
            {products.map(p => (
              <ProductCard key={p.id} product={p} onCheckTrend={checkTrend} />
            ))}
          </div>
          <div className="text-center mt-6">
            {hasMore ? (
              <button onClick={handleLoadMore} disabled={loading} className="s-btn s-btn-secondary">
                {loading ? tx("Loading...") : tx("Load More")}
              </button>
            ) : (
              <div className="text-xs py-2.5" style={{ color: 'var(--text-muted)' }}>
                <StaticText text={"All"} />{' '}{products.length} {' '}<StaticText text={"products shown — try a different keyword for more results"} /></div>
            )}
          </div>
        </>
      ) : !loading && !error ? (
        <div className="s-empty">
          <div className="s-empty-icon" style={{ color: 'var(--accent)' }}>◈</div>
          <div className="s-empty-title"><StaticText text={"Find Niche Products"} /></div>
          <div className="s-empty-desc" style={{ marginBottom: 12 }}>
            <StaticText text={"Select a niche tab or type a keyword, then click Search CJ to find scored products."} /></div>
          <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
            <StaticText text={"Hover the"} />{' '}<strong style={{ color: 'var(--text)' }}>?</strong> {' '}<StaticText text={"next to the page title to see how products are scored."} /></div>
        </div>
      ) : loading && products.length === 0 ? (
        <div className="s-empty">
          <div className="flex items-center justify-center gap-3 mb-2" style={{ color: 'var(--text-muted)' }}>
            <div className="s-spinner" />
          </div>
          <div className="s-empty-desc"><StaticText text={"Fetching products from CJ Dropshipping..."} /></div>
        </div>
      ) : null}

      {/* Vendor info footer */}
      <div className="s-card mt-10" style={{ padding: '16px 20px' }}>
        <div className="s-label mb-2.5"><StaticText text={"VENDOR ROADMAP"} /></div>
        <div className="flex gap-4 flex-wrap">
          {[
            { name: 'CJ Dropshipping', status: 'active', detail: '5–12 day US shipping, no MOQ' },
            { name: 'AliExpress', status: 'coming', detail: 'Research & discovery' },
            { name: 'Zendrop', status: 'coming', detail: '3–7 day US, custom branding' },
          ].map(v => (
            <div key={v.name} className="flex items-center gap-2">
              <div className="w-1.5 h-1.5 rounded-full flex-shrink-0" style={{ background: v.status === 'active' ? 'var(--success)' : 'var(--border)' }} />
              <div>
                <div className="text-xs font-semibold" style={{ color: v.status === 'active' ? 'var(--text)' : 'var(--text-muted)' }}>
                  {v.name} {v.status === 'active' && <span className="s-badge s-badge-success ml-1" style={{ fontSize: 9 }}><StaticText text={"LIVE"} /></span>}
                </div>
                <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>{v.detail}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
      </div>
    </div>
  );
}
