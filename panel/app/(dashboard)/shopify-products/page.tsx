'use client';
import { useEffect, useState } from 'react';
import { useTranslation, StaticText } from '@/lib/i18n';
import TopBar from '@/components/TopBar';
import { Grid3X3, List, RefreshCw, X, ExternalLink } from 'lucide-react';

interface Store { id: number; name: string; domain: string }

interface Product {
  id: number; shopifyId: number; title: string; vendor: string;
  productType: string; status: string; tags: string[]; price: string;
  compareAtPrice: string | null; inventory: number; variantCount: number;
  image: string | null; createdAt: string; updatedAt: string;
  publishedAt: string | null; storeName: string; storeDomain: string; storeId: number;
}

const STATUS_BADGE: Record<string, string> = {
  active: 's-badge s-badge-success',
  draft: 's-badge s-badge-warning',
  archived: 's-badge s-badge-muted',
};

function fmtDate(iso: string, locale: 'en' | 'tr') {
  return new Date(iso).toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-US', { month: 'short', day: 'numeric', year: 'numeric' });
}
function fmtTime(iso: string, locale: 'en' | 'tr') {
  return new Date(iso).toLocaleTimeString(locale === 'tr' ? 'tr-TR' : 'en-US', { hour: '2-digit', minute: '2-digit' });
}

export default function ShopifyProductsPage() {
  const { locale, t, tx } = useTranslation();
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

  useEffect(() => { load(); }, [statusFilter, storeFilter]);

  async function load() {
    setLoading(true); setError('');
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
      setError(tx('Failed to load products. Make sure a Shopify store is connected in Settings.'));
    } finally {
      setLoading(false);
    }
  }

  const filtered = search
    ? products.filter(p =>
        p.title.toLowerCase().includes(search.toLowerCase()) ||
        p.vendor.toLowerCase().includes(search.toLowerCase()) ||
        p.productType.toLowerCase().includes(search.toLowerCase()))
    : products;

  return (
    <div>
      <TopBar title={t('products.title')} subtitle={t('products.subtitle')} />
      <div className="p-6">
        {/* Header bar */}
        <div className="flex items-center justify-between mb-5">
          <p className="text-sm m-0" style={{ color: 'var(--text-muted)' }}>
            {loading ? tx("Loading...") : `${total} ${tx('products across')} ${stores.length} ${tx(stores.length === 1 ? 'store' : 'stores')}`} 
          </p>
          <div className="flex gap-1.5">
            {(['grid', 'table'] as const).map(v => (
              <button key={v} onClick={() => setView(v)} className="s-pill" data-active={view === v}>
                {v === 'grid' ? <><Grid3X3 size={14} className="inline -mt-0.5 mr-1" /><StaticText text={"Grid"} /></> : <><List size={14} className="inline -mt-0.5 mr-1" /><StaticText text={"Table"} /></>}
              </button>
            ))}
          </div>
        </div>

        {/* Filters */}
        <div className="flex gap-2.5 mb-5 flex-wrap">
          <input
            placeholder={tx("Search products, vendors, types...")}
            value={search} onChange={e => setSearch(e.target.value)}
            className="s-input" style={{ flex: 1, minWidth: 220 }}
          />
          <select value={statusFilter} onChange={e => setStatusFilter(e.target.value)} className="s-input" style={{ width: 'auto' }}>
            <option value="any"><StaticText text={"All statuses"} /></option>
            <option value="active"><StaticText text={"Active"} /></option>
            <option value="draft"><StaticText text={"Draft"} /></option>
            <option value="archived"><StaticText text={"Archived"} /></option>
          </select>
          <select value={storeFilter} onChange={e => setStoreFilter(e.target.value)} className="s-input" style={{ width: 'auto' }}>
            <option value="any"><StaticText text={"All stores"} /></option>
            {stores.map(s => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          <button onClick={load} className="s-btn s-btn-accent-outline s-btn-sm">
            <RefreshCw size={14} />
            <StaticText text={"Refresh"} /></button>
        </div>

        {/* States */}
        {loading && (
          <div className="flex flex-col items-center justify-center py-20 gap-3" style={{ color: 'var(--text-muted)' }}>
            <div className="s-spinner" />
            <StaticText text={"Loading products from Shopify..."} /></div>
        )}
        {!loading && error && (
          <div className="rounded-xl p-5 text-center text-sm" style={{ background: 'var(--danger-light)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--danger)' }}>
            {error}
          </div>
        )}
        {!loading && !error && filtered.length === 0 && (
          <div className="s-empty">
            <div className="s-empty-icon">□</div>
            <div className="s-empty-title"><StaticText text={"No products found"} /></div>
            <div className="s-empty-desc">{search ? tx("Try a different search.") : tx("Connect a store in Settings.")}</div>
          </div>
        )}

        {/* Grid view */}
        {!loading && !error && filtered.length > 0 && view === 'grid' && (
          <div className="grid gap-4" style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}>
            {filtered.map(p => (
              <div
                key={`${p.storeId}-${p.shopifyId}`}
                onClick={() => setSelected(p)}
                className="s-card cursor-pointer transition-all hover:shadow-md"
                style={{ padding: 0, overflow: 'hidden' }}
                onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--accent)'; e.currentTarget.style.transform = 'translateY(-2px)'; }}
                onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.transform = 'none'; }}
              >
                <div className="h-44 flex items-center justify-center overflow-hidden" style={{ background: 'var(--surface-2)' }}>
                  {p.image ? <img src={p.image} alt={p.title} className="w-full h-full object-cover" /> : <span className="text-4xl opacity-30">□</span>}
                </div>
                <div className="p-4">
                  <div className="flex items-center justify-between mb-2">
                    <span className={STATUS_BADGE[p.status] || STATUS_BADGE.draft}>{p.status}</span>
                    <span className="text-xs" style={{ color: 'var(--text-muted)' }}>{p.storeName}</span>
                  </div>
                  <div className="text-sm font-semibold mb-1 line-clamp-2" style={{ lineHeight: 1.4 }}>{p.title}</div>
                  <div className="text-xs mb-2.5" style={{ color: 'var(--text-muted)' }}>
                    {[p.vendor, p.productType].filter(Boolean).join(' · ')}
                  </div>
                  <div className="flex items-center justify-between">
                    <div>
                      <span className="text-base font-bold" style={{ color: 'var(--success)' }}>${p.price}</span>
                      {p.compareAtPrice && parseFloat(p.compareAtPrice) > parseFloat(p.price) && (
                        <span className="text-xs line-through ml-1.5" style={{ color: 'var(--text-muted)' }}>${p.compareAtPrice}</span>
                      )}
                    </div>
                    <span className="text-xs" style={{ color: p.inventory > 0 ? 'var(--text-muted)' : 'var(--danger)' }}>
                      {p.inventory > 0 ? `${p.inventory} ${tx('in stock')}` : tx("Out of stock")}
                    </span>
                  </div>
                  <div className="text-xs mt-2 pt-2" style={{ borderTop: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                    <StaticText text={"Added"} />{' '}{fmtDate(p.createdAt, locale)}
                  </div>
                </div>
              </div>
            ))}
          </div>
        )}

        {/* Table view */}
        {!loading && !error && filtered.length > 0 && view === 'table' && (
          <div className="s-card overflow-hidden" style={{ padding: 0 }}>
            <div className="overflow-x-auto">
              <table className="s-table">
                <thead>
                  <tr>
                    {[tx("Product"), tx("Status"), tx("Price"), tx("Inventory"), tx("Variants"), tx("Store"), tx("Added"), tx("Updated")].map(h => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {filtered.map(p => (
                    <tr key={`${p.storeId}-${p.shopifyId}`} onClick={() => setSelected(p)} className="cursor-pointer">
                      <td style={{ maxWidth: 260 }}>
                        <div className="flex items-center gap-2.5">
                          <div className="w-10 h-10 rounded-md flex-shrink-0 flex items-center justify-center overflow-hidden" style={{ background: 'var(--surface-2)' }}>
                            {p.image ? <img src={p.image} alt={p.title} className="w-full h-full object-cover" /> : <span className="text-lg opacity-30">□</span>}
                          </div>
                          <div>
                            <div className="text-[13px] font-semibold truncate" style={{ maxWidth: 190 }}>{p.title}</div>
                            <div className="text-xs" style={{ color: 'var(--text-muted)' }}>{[p.vendor, p.productType].filter(Boolean).join(' · ')}</div>
                          </div>
                        </div>
                      </td>
                      <td><span className={STATUS_BADGE[p.status] || STATUS_BADGE.draft}>{p.status}</span></td>
                      <td className="font-semibold whitespace-nowrap" style={{ color: 'var(--success)' }}>
                        ${p.price}
                        {p.compareAtPrice && parseFloat(p.compareAtPrice) > parseFloat(p.price) && (
                          <span className="text-xs line-through ml-1.5" style={{ color: 'var(--text-muted)' }}>${p.compareAtPrice}</span>
                        )}
                      </td>
                      <td className="text-[13px] whitespace-nowrap" style={{ color: p.inventory > 0 ? 'var(--text)' : 'var(--danger)' }}>
                        {p.inventory > 0 ? p.inventory : tx("Out of stock")}
                      </td>
                      <td className="text-[13px]" style={{ color: 'var(--text-muted)' }}>{p.variantCount}</td>
                      <td className="text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{p.storeName}</td>
                      <td className="text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{fmtDate(p.createdAt, locale)}</td>
                      <td className="text-xs whitespace-nowrap" style={{ color: 'var(--text-muted)' }}>{fmtDate(p.updatedAt, locale)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        )}
      </div>

      {/* Detail modal */}
      {selected && (
        <div
          onClick={() => setSelected(null)}
          className="fixed inset-0 z-[200] flex items-center justify-center p-6"
          style={{ background: 'rgba(0,0,0,0.6)', backdropFilter: 'blur(4px)' }}
        >
          <div onClick={e => e.stopPropagation()} className="s-card w-full overflow-auto" style={{ maxWidth: 580, maxHeight: '85vh', padding: 0 }}>
            {selected.image && (
              <div className="h-60 overflow-hidden" style={{ borderRadius: '12px 12px 0 0' }}>
                <img src={selected.image} alt={selected.title} className="w-full h-full object-cover" />
              </div>
            )}
            <div className="p-6">
              <div className="flex items-start justify-between mb-4">
                <div className="flex-1">
                  <span className={`${STATUS_BADGE[selected.status] || STATUS_BADGE.draft} mb-2 inline-block`}>{selected.status}</span>
                  <h2 className="text-lg font-bold m-0 mb-1.5" style={{ lineHeight: 1.3 }}>{selected.title}</h2>
                  <div className="text-sm" style={{ color: 'var(--text-muted)' }}>
                    {[selected.vendor, selected.productType].filter(Boolean).join(' · ')}
                  </div>
                </div>
                <button onClick={() => setSelected(null)} className="s-btn s-btn-ghost s-btn-xs ml-3"><X size={18} /></button>
              </div>

              <div className="flex items-center gap-3 mb-5">
                <span className="text-2xl font-bold" style={{ color: 'var(--success)' }}>${selected.price}</span>
                {selected.compareAtPrice && parseFloat(selected.compareAtPrice) > parseFloat(selected.price) && (
                  <span className="text-base line-through" style={{ color: 'var(--text-muted)' }}>${selected.compareAtPrice}</span>
                )}
              </div>

              <div className="grid grid-cols-2 gap-3 mb-5">
                {[
                  { label: 'Store', value: selected.storeName },
                  { label: 'Domain', value: selected.storeDomain },
                  { label: 'Inventory', value: selected.inventory > 0 ? `${selected.inventory} units` : 'Out of stock' },
                  { label: 'Variants', value: `${selected.variantCount} variant${selected.variantCount !== 1 ? 's' : ''}` },
                  { label: 'Added', value: `${fmtDate(selected.createdAt, locale)} ${tx('at')} ${fmtTime(selected.createdAt, locale)}` },
                  { label: 'Last updated', value: `${fmtDate(selected.updatedAt, locale)} ${tx('at')} ${fmtTime(selected.updatedAt, locale)}` },
                  { label: 'Published', value: selected.publishedAt ? `${fmtDate(selected.publishedAt, locale)} ${tx('at')} ${fmtTime(selected.publishedAt, locale)}` : tx('Not published') },
                  { label: 'Shopify ID', value: `#${selected.shopifyId}` },
                ].map(({ label, value }) => (
                  <div key={label} className="rounded-lg p-3" style={{ background: 'var(--surface-2)' }}>
                    <div className="s-label mb-1" style={{ textTransform: 'none', letterSpacing: 'normal' }}>{tx(label)}</div>
                    <div className="text-[13px] font-medium" style={{ color: 'var(--text)' }}>{value}</div>
                  </div>
                ))}
              </div>

              {selected.tags.length > 0 && (
                <div className="mb-5">
                  <div className="s-label mb-2"><StaticText text={"Tags"} /></div>
                  <div className="flex flex-wrap gap-1.5">
                    {selected.tags.map(tag => (
                      <span key={tag} className="s-badge s-badge-accent">{tag}</span>
                    ))}
                  </div>
                </div>
              )}

              <a
                href={`https://${selected.storeDomain}/admin/products/${selected.shopifyId}`}
                target="_blank" rel="noopener noreferrer"
                className="s-btn s-btn-accent-outline w-full justify-center"
              >
                <ExternalLink size={16} />
                <StaticText text={"View in Shopify Admin"} /></a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
