'use client';
import { useState, useEffect } from 'react';

interface Product {
  id: string;
  title: string;
  platform: string;
  score: number;
  price: string;
  orders: number;
  trend: string;
  image?: string;
  url?: string;
  niche?: string;
  shipping?: string;
}

export default function ProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [filter, setFilter] = useState('all');
  const [search, setSearch] = useState('');

  useEffect(() => {
    // Load from viral tracker's products.json
    fetch('/api/viral-products')
      .then(r => r.ok ? r.json() : [])
      .then(d => setProducts(Array.isArray(d) ? d : []))
      .catch(() => setProducts([]));
  }, []);

  const filtered = products.filter(p => {
    if (filter !== 'all' && p.platform !== filter) return false;
    if (search && !p.title.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  return (
    <div>
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, margin: '0 0 4px' }}>Viral Product Tracker</h1>
        <p style={{ color: 'var(--text-muted)', fontSize: 14, margin: 0 }}>Trending products from AliExpress, TikTok, Amazon, CJ</p>
      </div>

      {/* Filters */}
      <div style={{ display: 'flex', gap: 12, marginBottom: 24, alignItems: 'center' }}>
        <input
          placeholder="Search products..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={{
            background: 'var(--surface)', border: '1px solid var(--border)',
            color: 'var(--text)', borderRadius: 8, padding: '8px 14px',
            fontSize: 13, outline: 'none', width: 260,
          }}
        />
        {['all', 'aliexpress', 'amazon', 'tiktok', 'cj'].map(p => (
          <button
            key={p}
            onClick={() => setFilter(p)}
            style={{
              padding: '7px 14px', borderRadius: 8, border: '1px solid var(--border)',
              background: filter === p ? 'var(--accent)' : 'var(--surface)',
              color: filter === p ? '#fff' : 'var(--text-muted)',
              fontSize: 13, cursor: 'pointer', fontWeight: filter === p ? 600 : 400,
              textTransform: 'capitalize',
            }}
          >{p}</button>
        ))}
      </div>

      {filtered.length === 0 ? (
        <div style={{
          background: 'var(--surface)', border: '1px solid var(--border)',
          borderRadius: 12, padding: '64px 32px', textAlign: 'center',
        }}>
          <div style={{ fontSize: 40, marginBottom: 16 }}>◈</div>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>No products yet</div>
          <div style={{ color: 'var(--text-muted)', fontSize: 14 }}>
            Run the scraper to populate viral products.<br />
            <code style={{ background: 'var(--surface-2)', padding: '2px 6px', borderRadius: 4, fontSize: 12 }}>
              python scraper/main.py
            </code>
          </div>
        </div>
      ) : (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(280px, 1fr))', gap: 16 }}>
          {filtered.map((p, i) => (
            <div key={p.id || i} style={{
              background: 'var(--surface)', border: '1px solid var(--border)',
              borderRadius: 12, overflow: 'hidden',
            }}>
              {p.image && (
                <img src={p.image} alt={p.title} style={{ width: '100%', height: 180, objectFit: 'cover' }} />
              )}
              <div style={{ padding: 16 }}>
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{
                    fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 99,
                    background: 'rgba(124,106,247,0.15)', color: 'var(--accent)',
                    textTransform: 'capitalize',
                  }}>{p.platform}</span>
                  {p.score && (
                    <span style={{
                      fontSize: 12, fontWeight: 700, color: 'var(--success)',
                    }}>Score: {p.score}</span>
                  )}
                </div>
                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 8, lineHeight: 1.4 }}>{p.title}</div>
                {p.niche && (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 6 }}>{p.niche}</div>
                )}
                <div style={{ display: 'flex', gap: 12, fontSize: 13, color: 'var(--text-muted)', marginBottom: 12, flexWrap: 'wrap' }}>
                  {p.price && <span style={{ fontWeight: 700, color: 'var(--success)' }}>{p.price}</span>}
                  {p.trend && <span style={{ fontSize: 12 }}>{p.trend}</span>}
                  {p.shipping && <span style={{ fontSize: 12 }}>Ships {p.shipping}d</span>}
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {p.url && (
                    <a href={p.url} target="_blank" rel="noopener noreferrer" style={{
                      flex: 1, padding: '8px', background: 'var(--surface-2)',
                      border: '1px solid var(--border)', borderRadius: 6,
                      textAlign: 'center', fontSize: 12, color: 'var(--text-muted)',
                      textDecoration: 'none',
                    }}>View Source</a>
                  )}
                  <button style={{
                    flex: 1, padding: '8px', background: 'rgba(124,106,247,0.15)',
                    border: '1px solid rgba(124,106,247,0.3)', borderRadius: 6,
                    color: 'var(--accent)', fontSize: 12, cursor: 'pointer', fontWeight: 600,
                  }}>Add to Store</button>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
