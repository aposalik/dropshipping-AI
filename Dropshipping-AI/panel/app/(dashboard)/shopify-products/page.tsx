'use client';
import { useEffect, useState } from 'react';

interface Store {
  id: number;
  name: string;
  domain: string;
}

interface Product {
  id: number;
  shopifyId: number;
  title: string;
  vendor: string;
  productType: string;
  status: string;
  tags: string[];
  price: string;
  compareAtPrice: string | null;
  inventory: number;
  variantCount: number;
  image: string | null;
  createdAt: string;
  updatedAt: string;
  publishedAt: string | null;
  storeName: string;
  storeDomain: string;
  storeId: number;
}

const STATUS_COLOR: Record<string, { bg: string; color: string }> = {
  active:   { bg: 'rgba(52,211,153,0.15)',  color: '#34d399' },
  draft:    { bg: 'rgba(251,191,36,0.15)',   color: '#fbbf24' },
  archived: { bg: 'rgba(156,163,175,0.15)',  color: '#9ca3af' },
};

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}

function fmtTime(iso: string) {
  return new Date(iso).toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit' });
}

export default function ShopifyProductsPage() {
  const [products, setProducts] = useState<Product[]>([]);
  const [stores, setStores] = useState<Store[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');

  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState('any');
  const [storeFilter, setStoreFilter] = useState('any');
  const [view, setView] = useState<'grid' | 'table'>('grid');
  const [selected, setSelected] = useState<Product | null>(null);

  useEffect(() => {
    load();
  }, [statusFilter, storeFilter]);

  async function load() {
    setLoading(true);
    setError('');
    try {
      const params = new URLSearchParams({ status: statusFilter });
      if (storeFilter !== 'any') params.set('store_id', storeFilter);
      const res = await fetch(`/api/shopify/products?${params}`);
      if (!res.ok) throw new Error('Failed to load');
      const data = await res.json();
      setProducts(data.products || []);
      setStores(data.stores || []);
      setTotal(data.total || 0);
    } catch {
      setError('Failed to load products. Make sure a Shopify store is connected in Settings.');
    } finally {
      setLoading(false);
    }
  }

  const filtered = search
    ? products.filter(p =>
        p.title.toLowerCase().includes(search.toLowerCase()) ||
        p.vendor.toLowerCase().includes(search.toLowerCase()) ||
        p.productType.toLowerCase().includes(search.toLowerCase())
      )
    : products;

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>My Shopify Products</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: 14, margin: '4px 0 0' }}>
            {loading ? 'Loading...' : `${total} products across ${stores.length} store${stores.length !== 1 ? 's' : ''}`}
          </p>
        </div>
        {/* View toggle */}
        <div style={{ display: 'flex', gap: 6 }}>
          {(['grid', 'table'] as const).map(v => (
            <button
              key={v}
              onClick={() => setView(v)}
              style={{
                padding: '7px 14px',
                borderRadius: 8,
                border: '1px solid var(--border)',
                background: view === v ? 'rgba(124,106,247,0.2)' : 'var(--surface)',
                color: view === v ? '#fff' : 'var(--text-muted)',
                cursor: 'pointer',
                fontSize: 13,
                fontWeight: view === v ? 600 : 400,
              }}
            >
              {v === 'grid' ? '⊞ Grid' : '☰ Table'}
            </button>
          ))}
        </div>
      </div>

      {/* Filters bar */}
      <div style={{ display: 'flex', gap: 10, marginBottom: 20, flexWrap: 'wrap' }}>
        <input
          placeholder="Search products, vendors, types..."
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={{
            flex: 1,
            minWidth: 220,
            padding: '9px 14px',
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 8,
            color: 'var(--text)',
            fontSize: 13,
          }}
        />
        <select
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value)}
          style={{ padding: '9px 12px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: 13 }}
        >
          <option value="any">All statuses</option>
          <option value="active">Active</option>
          <option value="draft">Draft</option>
          <option value="archived">Archived</option>
        </select>
        <select
          value={storeFilter}
          onChange={e => setStoreFilter(e.target.value)}
          style={{ padding: '9px 12px', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, color: 'var(--text)', fontSize: 13 }}
        >
          <option value="any">All stores</option>
          {stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
        </select>
        <button
          onClick={load}
          style={{
            padding: '9px 16px',
            background: 'rgba(124,106,247,0.15)',
            border: '1px solid var(--accent)',
            borderRadius: 8,
            color: 'var(--accent)',
            cursor: 'pointer',
            fontSize: 13,
            fontWeight: 600,
          }}
        >
          Refresh
        </button>
      </div>

      {/* States */}
      {loading && (
        <div style={{ textAlign: 'center', padding: 80, color: 'var(--text-muted)' }}>
          <div style={{ fontSize: 32, marginBottom: 12 }}>⟳</div>
          Loading products from Shopify...
        </div>
      )}
      {!loading && error && (
        <div style={{
          background: 'rgba(239,68,68,0.1)',
          border: '1px solid rgba(239,68,68,0.3)',
          borderRadius: 10,
          padding: '20px 24px',
          color: '#ef4444',
          textAlign: 'center',
        }}>
          {error}
        </div>
      )}
      {!loading && !error && filtered.length === 0 && (
        <div style={{ textAlign: 'center', padding: 80, color: 'var(--text-muted)' }}>
          No products found. {search ? 'Try a different search.' : 'Connect a store in Settings.'}
        </div>
      )}

      {/* Grid view */}
      {!loading && !error && filtered.length > 0 && view === 'grid' && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))', gap: 16 }}>
          {filtered.map(p => (
            <div
              key={`${p.storeId}-${p.shopifyId}`}
              onClick={() => setSelected(p)}
              style={{
                background: 'var(--surface)',
                border: '1px solid var(--border)',
                borderRadius: 12,
                overflow: 'hidden',
                cursor: 'pointer',
                transition: 'border-color 0.15s, transform 0.15s',
              }}
              onMouseEnter={e => {
                (e.currentTarget as HTMLDivElement).style.borderColor = 'var(--accent)';
                (e.currentTarget as HTMLDivElement).style.transform = 'translateY(-2px)';
              }}
              onMouseLeave={e => {
                (e.currentTarget as HTMLDivElement).style.borderColor = 'var(--border)';
                (e.currentTarget as HTMLDivElement).style.transform = 'none';
              }}
            >
              {/* Product image */}
              <div style={{
                height: 180,
                background: 'var(--surface-2, #1a1a2e)',
                display: 'flex',
                alignItems: 'center',
                justifyContent: 'center',
                overflow: 'hidden',
              }}>
                {p.image ? (
                  <img src={p.image} alt={p.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                ) : (
                  <span style={{ fontSize: 40, opacity: 0.3 }}>□</span>
                )}
              </div>

              <div style={{ padding: '14px 16px' }}>
                {/* Status badge + store */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                  <span style={{
                    fontSize: 10,
                    fontWeight: 700,
                    padding: '2px 7px',
                    borderRadius: 99,
                    textTransform: 'uppercase',
                    letterSpacing: '0.05em',
                    ...(STATUS_COLOR[p.status] || STATUS_COLOR.draft),
                  }}>
                    {p.status}
                  </span>
                  <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{p.storeName}</span>
                </div>

                {/* Title */}
                <div style={{
                  fontSize: 14,
                  fontWeight: 600,
                  marginBottom: 4,
                  overflow: 'hidden',
                  display: '-webkit-box',
                  WebkitLineClamp: 2,
                  WebkitBoxOrient: 'vertical',
                  lineHeight: 1.4,
                }}>
                  {p.title}
                </div>

                {/* Vendor / type */}
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 10 }}>
                  {[p.vendor, p.productType].filter(Boolean).join(' · ')}
                </div>

                {/* Price + inventory */}
                <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
                  <div>
                    <span style={{ fontSize: 16, fontWeight: 700, color: 'var(--success)' }}>${p.price}</span>
                    {p.compareAtPrice && parseFloat(p.compareAtPrice) > parseFloat(p.price) && (
                      <span style={{ fontSize: 12, color: 'var(--text-muted)', textDecoration: 'line-through', marginLeft: 6 }}>
                        ${p.compareAtPrice}
                      </span>
                    )}
                  </div>
                  <span style={{ fontSize: 12, color: p.inventory > 0 ? 'var(--text-muted)' : '#ef4444' }}>
                    {p.inventory > 0 ? `${p.inventory} in stock` : 'Out of stock'}
                  </span>
                </div>

                {/* Added date */}
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8, borderTop: '1px solid var(--border)', paddingTop: 8 }}>
                  Added {fmtDate(p.createdAt)}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Table view */}
      {!loading && !error && filtered.length > 0 && view === 'table' && (
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, overflow: 'hidden' }}>
          <table style={{ width: '100%', borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)', background: 'rgba(0,0,0,0.2)' }}>
                {['Product', 'Status', 'Price', 'Inventory', 'Variants', 'Store', 'Added', 'Updated'].map(h => (
                  <th key={h} style={{ padding: '12px 16px', textAlign: 'left', fontSize: 11, color: 'var(--text-muted)', fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', whiteSpace: 'nowrap' }}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {filtered.map(p => (
                <tr
                  key={`${p.storeId}-${p.shopifyId}`}
                  onClick={() => setSelected(p)}
                  style={{ borderBottom: '1px solid var(--border)', cursor: 'pointer', transition: 'background 0.1s' }}
                  onMouseEnter={e => (e.currentTarget as HTMLTableRowElement).style.background = 'rgba(124,106,247,0.05)'}
                  onMouseLeave={e => (e.currentTarget as HTMLTableRowElement).style.background = 'transparent'}
                >
                  {/* Product cell with image */}
                  <td style={{ padding: '12px 16px', maxWidth: 260 }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                      <div style={{
                        width: 40, height: 40,
                        borderRadius: 6,
                        background: 'var(--surface-2, #1a1a2e)',
                        overflow: 'hidden',
                        flexShrink: 0,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}>
                        {p.image
                          ? <img src={p.image} alt={p.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          : <span style={{ fontSize: 18, opacity: 0.3 }}>□</span>
                        }
                      </div>
                      <div>
                        <div style={{ fontSize: 13, fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', maxWidth: 190 }}>
                          {p.title}
                        </div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                          {[p.vendor, p.productType].filter(Boolean).join(' · ')}
                        </div>
                      </div>
                    </div>
                  </td>
                  {/* Status */}
                  <td style={{ padding: '12px 16px' }}>
                    <span style={{
                      fontSize: 10, fontWeight: 700, padding: '3px 8px', borderRadius: 99,
                      textTransform: 'uppercase', letterSpacing: '0.05em',
                      ...(STATUS_COLOR[p.status] || STATUS_COLOR.draft),
                    }}>
                      {p.status}
                    </span>
                  </td>
                  {/* Price */}
                  <td style={{ padding: '12px 16px', fontWeight: 600, color: 'var(--success)', whiteSpace: 'nowrap' }}>
                    ${p.price}
                    {p.compareAtPrice && parseFloat(p.compareAtPrice) > parseFloat(p.price) && (
                      <span style={{ fontSize: 11, color: 'var(--text-muted)', textDecoration: 'line-through', marginLeft: 6 }}>
                        ${p.compareAtPrice}
                      </span>
                    )}
                  </td>
                  {/* Inventory */}
                  <td style={{ padding: '12px 16px', fontSize: 13, color: p.inventory > 0 ? 'var(--text)' : '#ef4444', whiteSpace: 'nowrap' }}>
                    {p.inventory > 0 ? p.inventory : 'Out of stock'}
                  </td>
                  {/* Variants */}
                  <td style={{ padding: '12px 16px', fontSize: 13, color: 'var(--text-muted)' }}>
                    {p.variantCount}
                  </td>
                  {/* Store */}
                  <td style={{ padding: '12px 16px', fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                    {p.storeName}
                  </td>
                  {/* Added */}
                  <td style={{ padding: '12px 16px', fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                    {fmtDate(p.createdAt)}
                  </td>
                  {/* Updated */}
                  <td style={{ padding: '12px 16px', fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                    {fmtDate(p.updatedAt)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {/* Detail modal */}
      {selected && (
        <div
          onClick={() => setSelected(null)}
          style={{
            position: 'fixed', inset: 0,
            background: 'rgba(0,0,0,0.7)',
            zIndex: 200,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
            padding: 24,
          }}
        >
          <div
            onClick={e => e.stopPropagation()}
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: 16,
              width: '100%',
              maxWidth: 580,
              maxHeight: '85vh',
              overflow: 'auto',
            }}
          >
            {/* Modal image */}
            {selected.image && (
              <div style={{ height: 240, overflow: 'hidden', borderRadius: '16px 16px 0 0' }}>
                <img src={selected.image} alt={selected.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
              </div>
            )}

            <div style={{ padding: 24 }}>
              {/* Header row */}
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 16 }}>
                <div style={{ flex: 1 }}>
                  <span style={{
                    fontSize: 10, fontWeight: 700, padding: '2px 8px', borderRadius: 99,
                    textTransform: 'uppercase', letterSpacing: '0.05em', marginBottom: 8, display: 'inline-block',
                    ...(STATUS_COLOR[selected.status] || STATUS_COLOR.draft),
                  }}>
                    {selected.status}
                  </span>
                  <h2 style={{ fontSize: 18, fontWeight: 700, margin: '4px 0 6px', lineHeight: 1.3 }}>{selected.title}</h2>
                  <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>
                    {[selected.vendor, selected.productType].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <button
                  onClick={() => setSelected(null)}
                  style={{ background: 'none', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 22, lineHeight: 1, padding: '0 0 0 12px' }}
                >
                  ×
                </button>
              </div>

              {/* Price row */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 12, marginBottom: 20 }}>
                <span style={{ fontSize: 24, fontWeight: 700, color: 'var(--success)' }}>${selected.price}</span>
                {selected.compareAtPrice && parseFloat(selected.compareAtPrice) > parseFloat(selected.price) && (
                  <span style={{ fontSize: 15, color: 'var(--text-muted)', textDecoration: 'line-through' }}>
                    ${selected.compareAtPrice}
                  </span>
                )}
              </div>

              {/* Detail grid */}
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 20 }}>
                {[
                  { label: 'Store', value: selected.storeName },
                  { label: 'Domain', value: selected.storeDomain },
                  { label: 'Inventory', value: selected.inventory > 0 ? `${selected.inventory} units` : 'Out of stock' },
                  { label: 'Variants', value: `${selected.variantCount} variant${selected.variantCount !== 1 ? 's' : ''}` },
                  { label: 'Added', value: `${fmtDate(selected.createdAt)} at ${fmtTime(selected.createdAt)}` },
                  { label: 'Last updated', value: `${fmtDate(selected.updatedAt)} at ${fmtTime(selected.updatedAt)}` },
                  { label: 'Published', value: selected.publishedAt ? `${fmtDate(selected.publishedAt)} at ${fmtTime(selected.publishedAt)}` : 'Not published' },
                  { label: 'Shopify ID', value: `#${selected.shopifyId}` },
                ].map(({ label, value }) => (
                  <div key={label} style={{ background: 'rgba(0,0,0,0.2)', borderRadius: 8, padding: '10px 14px' }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 3 }}>{label}</div>
                    <div style={{ fontSize: 13, fontWeight: 500 }}>{value}</div>
                  </div>
                ))}
              </div>

              {/* Tags */}
              {selected.tags.length > 0 && (
                <div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 8 }}>TAGS</div>
                  <div style={{ display: 'flex', flexWrap: 'wrap', gap: 6 }}>
                    {selected.tags.map(tag => (
                      <span key={tag} style={{
                        fontSize: 12,
                        padding: '3px 10px',
                        borderRadius: 99,
                        background: 'rgba(124,106,247,0.15)',
                        color: 'var(--accent)',
                        fontWeight: 500,
                      }}>
                        {tag}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {/* View in Shopify link */}
              <a
                href={`https://${selected.storeDomain}/admin/products/${selected.shopifyId}`}
                target="_blank"
                rel="noopener noreferrer"
                style={{
                  display: 'block',
                  marginTop: 20,
                  padding: '11px 0',
                  textAlign: 'center',
                  background: 'rgba(124,106,247,0.15)',
                  border: '1px solid var(--accent)',
                  borderRadius: 8,
                  color: 'var(--accent)',
                  textDecoration: 'none',
                  fontSize: 14,
                  fontWeight: 600,
                }}
              >
                View in Shopify Admin ↗
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
