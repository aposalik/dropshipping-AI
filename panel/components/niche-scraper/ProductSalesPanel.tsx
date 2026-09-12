'use client';
import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { ResponsiveContainer, ComposedChart, CartesianGrid, XAxis, YAxis, Tooltip, Area, Line } from 'recharts';
import { createNicheProductKey } from '@/lib/niche-product-link';

type Bucket = 'day' | 'week' | 'month';
interface Suggestion { id: string; title: string; image?: string | null; storeId: number; storeName: string; confidence: number }
interface LinkRow { store_id: number; shopify_product_id: string; shopify_product_title: string }
interface History {
  state: 'reconnect_required' | 'backfilling' | 'ready' | 'stale' | 'error'; currency: string | null;
  series: Array<{ date: string; netRevenue: number | null; orders: number | null; units: number | null }>;
  summary: { netRevenue: number; orders: number; units: number; averageRevenuePerOrder: number; previousPeriodChange: number | null };
  freshness: string | null; error?: string | null; availableRange: { from: string | null; to: string | null; complete: boolean };
  stores: Array<{ id: number; name: string; currency: string | null }>;
}

export default function ProductSalesPanel({ productName, productImage, supplierSku }: { productName: string; productImage?: string | null; supplierSku?: string | null }) {
  const productKey = useMemo(() => createNicheProductKey(productName, supplierSku), [productName, supplierSku]);
  const [link, setLink] = useState<LinkRow | null>(null);
  const [suggestions, setSuggestions] = useState<Suggestion[]>([]);
  const [history, setHistory] = useState<History | null>(null);
  const [bucket, setBucket] = useState<Bucket>('week');
  const [storeId, setStoreId] = useState<string>('');
  const [showRevenue, setShowRevenue] = useState(true);
  const [showOrders, setShowOrders] = useState(true);
  const [loading, setLoading] = useState(true);
  const [syncing, setSyncing] = useState(false);
  const [syncVersion, setSyncVersion] = useState(0);
  const [error, setError] = useState<string | null>(null);

  const loadLink = useCallback(async () => {
    setLoading(true); setError(null);
    try {
      const response = await fetch(`/api/niche-scraper/product-link?productKey=${encodeURIComponent(productKey)}&productName=${encodeURIComponent(productName)}`);
      if (!response.ok) throw new Error('Could not load Shopify product links');
      const body = await response.json() as { link: LinkRow | null; suggestions: Suggestion[] };
      setLink(body.link); setSuggestions(body.suggestions ?? []);
      if (body.link) setStoreId(String(body.link.store_id));
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Sales linking unavailable'); }
    finally { setLoading(false); }
  }, [productKey, productName]);

  useEffect(() => {
    let cancelled = false;
    void fetch(`/api/niche-scraper/product-link?productKey=${encodeURIComponent(productKey)}&productName=${encodeURIComponent(productName)}`)
      .then(async response => {
        if (!response.ok) throw new Error('Could not load Shopify product links');
        return response.json() as Promise<{ link: LinkRow | null; suggestions: Suggestion[] }>;
      })
      .then(body => {
        if (cancelled) return;
        setLink(body.link); setSuggestions(body.suggestions ?? []);
        if (body.link) setStoreId(String(body.link.store_id));
      })
      .catch(reason => { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Sales linking unavailable'); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [productKey, productName]);
  useEffect(() => {
    if (!link) return;
    let cancelled = false;
    (async () => {
      try {
        const selected = storeId ? `&storeId=${encodeURIComponent(storeId)}` : '';
        const response = await fetch(`/api/niche-scraper/sales-history?productKey=${encodeURIComponent(productKey)}&range=180d&bucket=${bucket}${selected}`);
        const body = await response.json();
        if (!response.ok && response.status !== 409) throw new Error(body.error || 'Sales history unavailable');
        if (!cancelled) setHistory(body as History);
      } catch (reason) { if (!cancelled) setError(reason instanceof Error ? reason.message : 'Sales history unavailable'); }
    })();
    return () => { cancelled = true; };
  }, [link, productKey, bucket, storeId, syncVersion]);

  async function syncNow() {
    if (!link) return;
    setSyncing(true); setError(null);
    try {
      const response = await fetch('/api/shopify/sales-sync', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ storeId: Number(storeId || link.store_id) }) });
      const body = await response.json() as { error?: string };
      if (!response.ok) throw new Error(body.error || 'Sales sync failed');
      setSyncVersion(version => version + 1);
    } catch (reason) { setError(reason instanceof Error ? reason.message : 'Sales sync failed'); }
    finally { setSyncing(false); }
  }

  async function choose(candidate: Suggestion, status: 'confirmed' | 'rejected') {
    setError(null);
    const response = await fetch('/api/niche-scraper/product-link', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ productKey, productName, storeId: candidate.storeId, shopifyProductId: candidate.id, shopifyProductTitle: candidate.title, confidence: candidate.confidence, status }) });
    if (!response.ok) { setError('Could not update product link'); return; }
    await loadLink();
  }

  const money = (minor: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: history?.currency || 'USD' }).format(minor / 100);

  return <section className="mt-5 rounded-xl p-4" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
    <div className="flex items-center justify-between gap-3 mb-3"><div><h3 className="font-semibold">Actual Shopify sales</h3><p className="text-xs" style={{ color: 'var(--text-muted)' }}>Confirmed first-party orders only — never competitor estimates.</p></div>{productImage && <img src={productImage} alt="" className="w-10 h-10 rounded object-cover" />}</div>
    {loading && <p className="text-sm" style={{ color: 'var(--text-muted)' }}>Loading product link…</p>}
    {error && <p className="text-sm text-amber-500">{error}. Existing ad results are unaffected.</p>}
    {!loading && !link && <div>
      {suggestions.length ? <><p className="text-sm mb-2">Confirm which Shopify product owns this sales history:</p><div className="grid gap-2">{suggestions.slice(0, 4).map(candidate => <div key={`${candidate.storeId}:${candidate.id}`} className="flex items-center gap-3 rounded-lg p-2" style={{ border: '1px solid var(--border)' }}>{candidate.image && <img src={candidate.image} alt="" className="w-10 h-10 rounded object-cover" />}<div className="min-w-0 flex-1"><div className="text-sm font-medium truncate">{candidate.title}</div><div className="text-xs" style={{ color: 'var(--text-muted)' }}>{candidate.storeName} · {Math.round(candidate.confidence * 100)}% title match</div></div><button className="s-btn s-btn-sm s-btn-secondary" onClick={() => void choose(candidate, 'confirmed')}>Confirm</button><button className="s-btn s-btn-sm s-btn-ghost" onClick={() => void choose(candidate, 'rejected')}>Reject</button></div>)}</div></> : <p className="text-sm" style={{ color: 'var(--text-muted)' }}>No Shopify product suggestion found. Connect a store or choose after products become available.</p>}
    </div>}
    {link && history && <div>
      <div className="flex flex-wrap items-center gap-2 mb-3"><button className="s-btn s-btn-sm s-btn-secondary" disabled={syncing || history.state === 'reconnect_required'} onClick={() => void syncNow()}>{syncing ? 'Syncing…' : history.state === 'backfilling' ? 'Continue backfill' : 'Sync now'}</button><select value={bucket} onChange={event => setBucket(event.target.value as Bucket)} className="s-input text-sm"><option value="day">Daily</option><option value="week">Weekly</option><option value="month">Monthly</option></select>{history.stores.length > 1 && <select value={storeId} onChange={event => setStoreId(event.target.value)} className="s-input text-sm">{history.stores.map(store => <option key={store.id} value={store.id}>{store.name}{store.currency ? ` (${store.currency})` : ''}</option>)}</select>}<label className="text-xs"><input type="checkbox" checked={showRevenue} onChange={event => setShowRevenue(event.target.checked)} /> Revenue</label><label className="text-xs"><input type="checkbox" checked={showOrders} onChange={event => setShowOrders(event.target.checked)} /> Orders</label></div>
      {history.state === 'reconnect_required' && <Status>Reconnect Shopify in Settings to grant <code>read_all_orders</code>. Six months will not be claimed until Shopify grants it.</Status>}
      {history.state === 'backfilling' && <Status>Historical backfill is in progress. Available range: {history.availableRange.from || 'not yet available'}–{history.availableRange.to || 'now'}; missing periods remain gaps.</Status>}
      {history.state === 'error' && <Status>Shopify sync failed: {history.error || 'unknown error'}. Existing aggregates are preserved.</Status>}
      {history.state === 'stale' && <Status>Sales data is stale. Last successful sync: {history.freshness ? new Date(history.freshness).toLocaleString() : 'unknown'}.</Status>}
      <div className="grid grid-cols-2 md:grid-cols-5 gap-2 my-3">{[
        ['Net revenue', money(history.summary.netRevenue)], ['Orders', history.summary.orders.toLocaleString()], ['Units', history.summary.units.toLocaleString()], ['Avg/order', money(history.summary.averageRevenuePerOrder)], ['Previous period', history.summary.previousPeriodChange == null ? '—' : `${history.summary.previousPeriodChange.toFixed(1)}%`],
      ].map(([label, value]) => <div key={label} className="rounded-lg p-2" style={{ background: 'var(--surface-2)' }}><div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{label}</div><div className="font-semibold text-sm">{value}</div></div>)}</div>
      <div style={{ width: '100%', height: 280 }}><ResponsiveContainer><ComposedChart data={history.series}><CartesianGrid strokeDasharray="3 3" stroke="var(--border)" /><XAxis dataKey="date" tick={{ fontSize: 10 }} /><YAxis yAxisId="revenue" tickFormatter={value => money(Number(value))} tick={{ fontSize: 10 }} /><YAxis yAxisId="orders" orientation="right" allowDecimals={false} tick={{ fontSize: 10 }} /><Tooltip formatter={(value, name) => name === 'Revenue' ? money(Number(value)) : value == null ? 'Missing' : value} />{showRevenue && <Area yAxisId="revenue" type="monotone" dataKey="netRevenue" name="Revenue" stroke="#8b5cf6" fill="#8b5cf633" connectNulls={false} />}{showOrders && <Line yAxisId="orders" type="monotone" dataKey="orders" name="Orders" stroke="#10b981" strokeWidth={2} dot={false} connectNulls={false} />}</ComposedChart></ResponsiveContainer></div>
      <p className="text-[10px] mt-2" style={{ color: 'var(--text-muted)' }}>Last synchronized: {history.freshness ? new Date(history.freshness).toLocaleString() : 'never'} · Gaps mean unsynchronized data; zero means synchronized with no sales.</p>
    </div>}
  </section>;
}

function Status({ children }: { children: ReactNode }) { return <div className="rounded-lg p-3 text-sm mb-3" style={{ background: 'rgba(245,158,11,.08)', border: '1px solid rgba(245,158,11,.25)' }}>{children}</div>; }
