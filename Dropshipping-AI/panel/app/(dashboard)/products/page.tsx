'use client';
import { useState, useCallback, useRef } from 'react';
import { LineChart, Line, ResponsiveContainer, Tooltip } from 'recharts';

const NICHES = [
  { id: 'all',       label: 'All',          icon: '◈' },
  { id: 'pet',       label: 'Pet',          icon: '🐾' },
  { id: 'home',      label: 'Home',         icon: '⌂' },
  { id: 'cosmetics', label: 'Cosmetics',    icon: '✦' },
  { id: 'gym',       label: 'Gym',          icon: '◉' },
  { id: 'tech',      label: 'Tech',         icon: '◧' },
  { id: 'kids',      label: 'Kids',         icon: '◑' },
  { id: 'outdoor',   label: 'Outdoor',      icon: '◎' },
];

interface TrendData {
  score: number;
  direction: 'rising' | 'stable' | 'declining' | 'unknown';
  data: number[];
  peak: number;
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
  trend?: TrendData;
  trendLoading?: boolean;
}

function ScoreBadge({ score }: { score: number }) {
  const color = score >= 75 ? 'var(--success)' : score >= 50 ? 'var(--warning)' : 'var(--danger)';
  const bg = score >= 75 ? 'rgba(52,211,153,0.12)' : score >= 50 ? 'rgba(251,191,36,0.12)' : 'rgba(248,113,113,0.12)';
  const label = score >= 75 ? 'HOT' : score >= 60 ? 'GOOD' : score >= 40 ? 'MAYBE' : 'SKIP';
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
      <div style={{
        background: bg, color, border: `1px solid ${color}`,
        borderRadius: 99, padding: '2px 8px', fontSize: 10, fontWeight: 700, letterSpacing: '0.06em',
      }}>{label}</div>
      <span style={{ color, fontWeight: 700, fontSize: 13 }}>{score}</span>
    </div>
  );
}

function TrendBadge({ trend }: { trend?: TrendData; loading?: boolean }) {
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
      {t.icon} {t.label} {trend.score > 0 && <span style={{ opacity: 0.7 }}>({trend.score})</span>}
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
          <span style={{ color: 'var(--text-muted)' }}>Sell: <strong style={{ color: 'var(--success)' }}>${product.sellPrice.toFixed(2)}</strong></span>
          <span style={{ background: 'rgba(52,211,153,0.1)', color: marginColor, border: `1px solid ${marginColor}`, borderRadius: 99, padding: '1px 6px', fontSize: 10, fontWeight: 700 }}>
            {margin}% margin
          </span>
        </div>

        {/* Weight */}
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          Weight: {product.weight > 0 ? `${product.weight}kg` : 'unknown'}
        </div>

        {/* Trend */}
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          {product.trendLoading ? (
            <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>Checking trends...</div>
          ) : product.trend ? (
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
                background: 'transparent', border: '1px solid var(--border)',
                color: 'var(--text-muted)', borderRadius: 6, padding: '3px 8px',
                fontSize: 10, cursor: 'pointer', fontWeight: 600,
              }}
            >
              Check Trends
            </button>
          )}
        </div>

        {/* Red flags */}
        {product.redFlags.length > 0 && (
          <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap' }}>
            {product.redFlags.map(f => (
              <span key={f} style={{
                background: 'rgba(248,113,113,0.1)', color: 'var(--danger)',
                border: '1px solid rgba(248,113,113,0.25)', borderRadius: 99,
                padding: '1px 6px', fontSize: 9, fontWeight: 600,
              }}>
                {f}
              </span>
            ))}
          </div>
        )}

        {/* Actions */}
        <div style={{ display: 'flex', gap: 6, marginTop: 'auto', paddingTop: 4 }}>
          <a href={product.url} target="_blank" rel="noopener noreferrer" style={{
            flex: 1, padding: '7px', background: 'var(--surface-2)',
            border: '1px solid var(--border)', borderRadius: 6,
            textAlign: 'center', fontSize: 11, color: 'var(--text-muted)',
            textDecoration: 'none', fontWeight: 600,
          }}>View on CJ</a>
          <button style={{
            flex: 1, padding: '7px', background: 'rgba(124,106,247,0.12)',
            border: '1px solid rgba(124,106,247,0.3)', borderRadius: 6,
            color: 'var(--accent)', fontSize: 11, cursor: 'pointer', fontWeight: 600,
          }}>Add to Store</button>
        </div>
      </div>
    </div>
  );
}

export default function ProductsPage() {
  const [niche, setNiche] = useState('all');
  const [search, setSearch] = useState('');
  const [products, setProducts] = useState<Product[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [page, setPage] = useState(1);
  const abortRef = useRef<AbortController | null>(null);

  const fetchProducts = useCallback(async (n: string, q: string, p: number) => {
    if (abortRef.current) abortRef.current.abort();
    abortRef.current = new AbortController();

    setLoading(true);
    setError('');

    try {
      const params = new URLSearchParams({ niche: n, page: String(p) });
      if (q.trim()) params.set('q', q.trim());

      const res = await fetch(`/api/cj/products?${params}`, { signal: abortRef.current.signal });
      const data = await res.json();

      if (data.error && !data.products?.length) {
        setError(data.error);
        setProducts([]);
      } else {
        setProducts(p === 1 ? (data.products ?? []) : prev => [...prev, ...(data.products ?? [])]);
      }
    } catch (e: unknown) {
      if ((e as Error).name !== 'AbortError') setError('Failed to fetch products.');
    } finally {
      setLoading(false);
    }
  }, []);

  const handleSearch = () => {
    setPage(1);
    fetchProducts(niche, search, 1);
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
    setProducts(prev => prev.map(p => p.id === id ? { ...p, trendLoading: true } : p));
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
      {/* Header */}
      <div style={{ marginBottom: 24 }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, margin: '0 0 4px' }}>Viral Product Tracker</h1>
        <p style={{ color: 'var(--text-muted)', fontSize: 14, margin: 0 }}>
          Find niche products from CJ Dropshipping. Scored by margin, weight, and risk.
        </p>
      </div>

      {/* Stats row (shown when products loaded) */}
      {products.length > 0 && (
        <div style={{ display: 'flex', gap: 12, marginBottom: 20, flexWrap: 'wrap' }}>
          {[
            { label: 'Products', value: products.length },
            { label: 'Hot Products', value: hotCount, color: 'var(--success)' },
            { label: 'Avg Margin', value: `${avgMargin}%`, color: avgMargin >= 50 ? 'var(--success)' : 'var(--warning)' },
          ].map(s => (
            <div key={s.label} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 10, padding: '10px 16px' }}>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 2 }}>{s.label}</div>
              <div style={{ fontSize: 18, fontWeight: 700, color: s.color ?? 'var(--text)' }}>{s.value}</div>
            </div>
          ))}
          <button
            onClick={checkAllTrends}
            style={{
              padding: '10px 16px', background: 'rgba(91,154,245,0.1)',
              border: '1px solid rgba(91,154,245,0.3)', borderRadius: 10,
              color: 'var(--accent-2)', fontSize: 13, cursor: 'pointer', fontWeight: 600,
              alignSelf: 'center',
            }}
          >
            Check Trends (Top 6)
          </button>
        </div>
      )}

      {/* Niche tabs */}
      <div style={{ display: 'flex', gap: 6, marginBottom: 16, flexWrap: 'wrap' }}>
        {NICHES.map(n => (
          <button
            key={n.id}
            onClick={() => handleNiche(n.id)}
            style={{
              padding: '7px 14px', borderRadius: 8,
              border: niche === n.id ? '1px solid var(--accent)' : '1px solid var(--border)',
              background: niche === n.id ? 'rgba(124,106,247,0.15)' : 'var(--surface)',
              color: niche === n.id ? '#fff' : 'var(--text-muted)',
              fontSize: 13, cursor: 'pointer', fontWeight: niche === n.id ? 600 : 400,
              display: 'flex', alignItems: 'center', gap: 5,
            }}
          >
            <span>{n.icon}</span> {n.label}
          </button>
        ))}
      </div>

      {/* Search bar */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 24 }}>
        <input
          placeholder="Search specific product (e.g. posture corrector)..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          onKeyDown={e => e.key === 'Enter' && handleSearch()}
          style={{
            flex: 1, background: 'var(--surface)', border: '1px solid var(--border)',
            color: 'var(--text)', borderRadius: 8, padding: '9px 14px',
            fontSize: 13, outline: 'none', maxWidth: 420,
          }}
        />
        <button
          onClick={handleSearch}
          disabled={loading}
          style={{
            padding: '9px 20px', background: 'var(--accent)', border: 'none',
            borderRadius: 8, color: '#fff', fontSize: 13, fontWeight: 600,
            cursor: loading ? 'not-allowed' : 'pointer', opacity: loading ? 0.6 : 1,
          }}
        >
          {loading ? 'Fetching...' : 'Search CJ'}
        </button>
      </div>

      {/* Error */}
      {error && (
        <div style={{
          background: 'rgba(248,113,113,0.08)', border: '1px solid rgba(248,113,113,0.25)',
          borderRadius: 10, padding: '14px 16px', marginBottom: 20, color: 'var(--danger)', fontSize: 13,
        }}>
          <strong>Error:</strong> {error}
          {error.includes('cj_email') && (
            <div style={{ marginTop: 6, fontSize: 12, color: 'var(--text-muted)' }}>
              Go to <a href="/settings" style={{ color: 'var(--accent)' }}>Settings</a> and add your CJ Dropshipping email and password.
            </div>
          )}
        </div>
      )}

      {/* Sorting key */}
      {products.length > 0 && (
        <div style={{ marginBottom: 12, fontSize: 11, color: 'var(--text-muted)', display: 'flex', gap: 16 }}>
          <span>Sorted by score (highest first)</span>
          <span style={{ color: 'var(--success)' }}>GREEN = 75+</span>
          <span style={{ color: 'var(--warning)' }}>YELLOW = 50–74</span>
          <span style={{ color: 'var(--danger)' }}>RED = below 50</span>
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
          <div style={{ textAlign: 'center', marginTop: 24 }}>
            <button
              onClick={handleLoadMore}
              disabled={loading}
              style={{
                padding: '10px 28px', background: 'var(--surface)',
                border: '1px solid var(--border)', borderRadius: 8,
                color: 'var(--text-muted)', fontSize: 13, cursor: loading ? 'not-allowed' : 'pointer',
              }}
            >
              {loading ? 'Loading...' : 'Load More'}
            </button>
          </div>
        </>
      ) : !loading && !error ? (
        <div style={{
          background: 'var(--surface)', border: '1px solid var(--border)',
          borderRadius: 12, padding: '64px 32px', textAlign: 'center',
        }}>
          <div style={{ fontSize: 40, marginBottom: 16, color: 'var(--accent)' }}>◈</div>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>Find Niche Products</div>
          <div style={{ color: 'var(--text-muted)', fontSize: 14, marginBottom: 20 }}>
            Select a niche tab or type a keyword, then click Search CJ to find scored products.
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', background: 'var(--surface-2)', borderRadius: 8, padding: '12px 16px', display: 'inline-block', textAlign: 'left' }}>
            <div style={{ fontWeight: 600, marginBottom: 6 }}>Score Algorithm:</div>
            <div>Start: 50 pts</div>
            <div>Margin &ge;65%: +20 pts</div>
            <div>Sell price $10–$50: +10 pts</div>
            <div>Weight &lt;300g: +5 pts</div>
            <div>Red flags (fragile/battery/branded): -5 to -30 pts</div>
          </div>
        </div>
      ) : loading && products.length === 0 ? (
        <div style={{
          background: 'var(--surface)', border: '1px solid var(--border)',
          borderRadius: 12, padding: '64px 32px', textAlign: 'center',
          color: 'var(--text-muted)', fontSize: 14,
        }}>
          Fetching products from CJ Dropshipping...
        </div>
      ) : null}

      {/* Vendor info footer */}
      <div style={{
        marginTop: 40, background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 12, padding: '16px 20px',
      }}>
        <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 10 }}>VENDOR ROADMAP</div>
        <div style={{ display: 'flex', gap: 16, flexWrap: 'wrap' }}>
          {[
            { name: 'CJ Dropshipping', status: 'active', detail: '5–12 day US shipping, no MOQ' },
            { name: 'AliExpress', status: 'coming', detail: 'Research & discovery' },
            { name: 'Zendrop', status: 'coming', detail: '3–7 day US, custom branding' },
          ].map(v => (
            <div key={v.name} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
              <div style={{
                width: 7, height: 7, borderRadius: '50%',
                background: v.status === 'active' ? 'var(--success)' : 'var(--border)',
              }} />
              <div>
                <div style={{ fontSize: 12, fontWeight: 600, color: v.status === 'active' ? 'var(--text)' : 'var(--text-muted)' }}>
                  {v.name} {v.status === 'active' && <span style={{ color: 'var(--success)', fontSize: 10 }}>LIVE</span>}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{v.detail}</div>
              </div>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
