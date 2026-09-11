'use client';

import { useState, useEffect, useCallback } from 'react';
import TopBar from '@/components/TopBar';
import { useTranslation, StaticText } from '@/lib/i18n';
import {
  Plus, Trash2, RefreshCw, X, Key, CheckCircle, AlertCircle,
  DollarSign, Zap, TrendingUp, Pencil,
} from 'lucide-react';

/* ── Types ──────────────────────────────────────────────────────────────── */
interface ApiConnection {
  id: number;
  provider: string;
  label: string;
  api_key_masked: string;
  top_up_usd: number | null;
  balance: number | null;
  balance_unit: string | null;
  last_checked: string | null;
  added_at: string;
  unreadable?: boolean;
}

interface UsageByProvider {
  provider: string;
  total: number;
  calls: number;
}

interface DailyPoint {
  day: string;
  total: number;
}

interface UsageData {
  monthlyTotal: number;
  weeklyTotal: number;
  allTimeTotal: number;
  allTimeCalls: number;
  byProvider: UsageByProvider[];
  dailyChart: DailyPoint[];
}

/* ── Provider meta ──────────────────────────────────────────────────────── */
const PROVIDERS = [
  { value: 'openai',     label: 'OpenAI (GPT)',  color: '#10a37f', hasBalance: false },
  { value: 'anthropic',  label: 'Anthropic',     color: '#d97706', hasBalance: false },
  { value: 'fal',        label: 'fal.ai',        color: '#6366f1', hasBalance: false },
  { value: 'elevenlabs', label: 'ElevenLabs',    color: '#ec4899', hasBalance: true  },
  { value: 'replicate',  label: 'Replicate',     color: '#8b5cf6', hasBalance: false },
  { value: 'grok',       label: 'Grok (xAI)',    color: '#0ea5e9', hasBalance: false },
  { value: 'trendtrack', label: 'TrendTrack',    color: '#14b8a6', hasBalance: true  },
  { value: 'other',      label: 'Other',         color: '#6b7280', hasBalance: false },
];

function providerMeta(p: string) {
  return PROVIDERS.find(x => x.value === p) ?? { label: p, color: '#6b7280', hasBalance: false, value: p };
}

/* ── Balance Gauge card ──────────────────────────────────────────────────── */
function BalanceGauge({
  conn,
  spent,
  onSetBudget,
  onRefresh,
  refreshing,
}: {
  conn: ApiConnection;
  spent: number;
  onSetBudget: () => void;
  onRefresh: () => void;
  refreshing: boolean;
}) {
  const { locale, tx } = useTranslation();
  const meta = providerMeta(conn.provider);

  const usesLiveBalance = conn.provider === 'elevenlabs' || conn.provider === 'trendtrack';
  const isCharBased = conn.balance_unit === 'characters' && conn.balance !== null;
  const isCreditBased = conn.balance_unit === 'credits' && conn.balance !== null;
  const hasLiveBalance = isCharBased || isCreditBased;

  let remaining: number | null = null;
  let funded: number | null = null;
  let pctUsed = 0;
  let displayRemaining = '—';
  let displayFunded = '—';
  let unit = 'USD';

  if (hasLiveBalance) {
    remaining = conn.balance!;
    unit = isCreditBased ? tx('credits') : tx('chars');
    displayRemaining = `${Number(remaining).toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-US')} ${unit}`;
    displayFunded = tx('Live data');
    pctUsed = 0;
  } else if (conn.top_up_usd !== null && conn.top_up_usd > 0) {
    funded = conn.top_up_usd;
    remaining = Math.max(funded - spent, 0);
    pctUsed = Math.min((spent / funded) * 100, 100);
    displayRemaining = `$${remaining.toFixed(2)}`;
    displayFunded = `$${funded.toFixed(2)}`;
  }

  const isLow = pctUsed > 80;
  const isCritical = pctUsed > 95;
  const barColor = isCritical ? '#ef4444' : isLow ? '#f59e0b' : meta.color;

  return (
    <div style={{
      background: 'var(--surface)',
      border: `1px solid var(--border)`,
      borderRadius: 14,
      padding: '20px 22px',
      display: 'flex',
      flexDirection: 'column',
      gap: 14,
    }}>
      {/* Header row */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
          <div style={{
            width: 34, height: 34, borderRadius: 10,
            background: meta.color + '22',
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>
            <div style={{ width: 12, height: 12, borderRadius: '50%', background: meta.color }} />
          </div>
          <div>
            <p style={{ margin: 0, fontWeight: 700, fontSize: 14, color: 'var(--text)' }}>{tx(meta.label)}</p>
            <p style={{ margin: 0, fontSize: 12, color: 'var(--text-muted)' }}>{conn.label}</p>
          </div>
        </div>
        <div style={{ display: 'flex', gap: 4 }}>
          {meta.hasBalance && (
            <button
              onClick={onRefresh}
              disabled={refreshing}
              title={tx("Refresh balance")}
              style={{ padding: 6, background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', borderRadius: 6 }}
            >
              <RefreshCw size={14} style={{ animation: refreshing ? 'spin 1s linear infinite' : 'none' }} />
            </button>
          )}
          {!usesLiveBalance && (
            <button
              onClick={onSetBudget}
              title={conn.top_up_usd ? tx("Edit funded amount") : 'Set funded amount'}
              style={{ padding: 6, background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', borderRadius: 6 }}
            >
              <Pencil size={14} />
            </button>
          )}
        </div>
      </div>

      {/* Big remaining number */}
      <div>
        <p style={{ margin: '0 0 2px', fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--text-muted)' }}>
          <StaticText text={"Remaining"} /></p>
        <p style={{ margin: 0, fontSize: 28, fontWeight: 700, color: remaining !== null ? (isCritical ? '#ef4444' : isLow ? '#f59e0b' : 'var(--text)') : 'var(--text-muted)' }}>
          {remaining !== null ? displayRemaining : '—'}
        </p>
        {!usesLiveBalance && conn.top_up_usd === null && (
          <button
            onClick={onSetBudget}
            style={{ marginTop: 6, background: 'none', border: 'none', cursor: 'pointer', fontSize: 12, color: meta.color, padding: 0, fontWeight: 500 }}
          >
            <StaticText text={"+ Set funded amount to track remaining"} /></button>
        )}
      </div>

      {/* Progress bar */}
      {!usesLiveBalance && conn.top_up_usd !== null && (
        <>
          <div style={{ height: 8, background: 'var(--surface-2)', borderRadius: 999, overflow: 'hidden' }}>
            <div style={{
              height: '100%',
              width: `${pctUsed}%`,
              background: barColor,
              borderRadius: 999,
              transition: 'width 0.6s ease',
            }} />
          </div>
          <div style={{ display: 'flex', justifyContent: 'space-between', fontSize: 12, color: 'var(--text-muted)' }}>
            <span style={{ color: barColor, fontWeight: 500 }}>${spent.toFixed(2)} {' '}<StaticText text={"spent"} /></span>
            <span><StaticText text={"of"} />{' '}{displayFunded} {' '}<StaticText text={"funded"} /></span>
          </div>
        </>
      )}

      {/* Provider-reported live balance. */}
      {usesLiveBalance && (
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
          {conn.provider === 'trendtrack' ? <StaticText text={"Live from TrendTrack API"} /> : <StaticText text={"Live from ElevenLabs API"} />}{conn.last_checked && (
            <span> {' '}<StaticText text={"· checked"} />{' '}{new Date(conn.last_checked + ' UTC').toLocaleTimeString(locale === 'tr' ? 'tr-TR' : 'en-GB', { hour: '2-digit', minute: '2-digit' })}</span>
          )}
        </div>
      )}
    </div>
  );
}

/* ── Spend donut chart (SVG) ─────────────────────────────────────────────── */
function DonutChart({ data }: { data: UsageByProvider[] }) {
  const { tx } = useTranslation();
  const total = data.reduce((s, d) => s + (d.total || 0), 0);
  if (total === 0) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 160, color: 'var(--text-muted)', fontSize: 13 }}>
        <StaticText text={"No spend recorded yet"} /></div>
    );
  }
  const R = 56; const r = 34; const cx = 80; const cy = 80;
  const slices = data.reduce<Array<UsageByProvider & { pct: number; start: number; end: number }>>((items, d) => {
    const pct = (d.total || 0) / total;
    const start = items.at(-1)?.end ?? -Math.PI / 2;
    const end = start + pct * 2 * Math.PI;
    return [...items, { ...d, pct, start, end }];
  }, []);

  function arc(start: number, end: number) {
    const x1 = cx + R * Math.cos(start); const y1 = cy + R * Math.sin(start);
    const x2 = cx + R * Math.cos(end);   const y2 = cy + R * Math.sin(end);
    const ix1 = cx + r * Math.cos(end);  const iy1 = cy + r * Math.sin(end);
    const ix2 = cx + r * Math.cos(start); const iy2 = cy + r * Math.sin(start);
    const large = end - start > Math.PI ? 1 : 0;
    return `M${x1},${y1} A${R},${R} 0 ${large},1 ${x2},${y2} L${ix1},${iy1} A${r},${r} 0 ${large},0 ${ix2},${iy2} Z`;
  }

  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 24 }}>
      <svg width={160} height={160} viewBox="0 0 160 160" style={{ flexShrink: 0 }}>
        {slices.map((s, i) => (
          <path key={i} d={arc(s.start, s.end)} fill={providerMeta(s.provider).color} opacity={0.85} />
        ))}
        <text x={cx} y={cy - 6} textAnchor="middle" fontSize="11" fontWeight="600" fill="var(--text-muted)"><StaticText text={"Total"} /></text>
        <text x={cx} y={cy + 10} textAnchor="middle" fontSize="14" fontWeight="700" fill="var(--text)">${total.toFixed(2)}</text>
      </svg>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
        {slices.map((s, i) => (
          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
            <div style={{ width: 10, height: 10, borderRadius: '50%', background: providerMeta(s.provider).color, flexShrink: 0 }} />
            <span style={{ fontSize: 13, color: 'var(--text-secondary)' }}>{tx(providerMeta(s.provider).label)}</span>
            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)', marginLeft: 'auto', paddingLeft: 16 }}>${(s.total || 0).toFixed(2)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}

/* ── Daily spend line chart ──────────────────────────────────────────────── */
function SpendLineChart({ data }: { data: DailyPoint[] }) {
  if (data.length === 0) {
    return (
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'center', height: 100, color: 'var(--text-muted)', fontSize: 13 }}>
        <StaticText text={"No spend data yet"} /></div>
    );
  }
  const W = 560; const H = 100; const pad = 12;
  const maxV = Math.max(...data.map(d => d.total), 0.01);
  const step = (W - pad * 2) / Math.max(data.length - 1, 1);
  const pts = data.map((d, i) => [pad + i * step, H - pad - ((d.total / maxV) * (H - pad * 2))]);
  const polyline = pts.map(p => p.join(',')).join(' ');
  const area = `M${pts[0][0]},${H - pad} ` + pts.map(p => `L${p[0]},${p[1]}`).join(' ') + ` L${pts[pts.length - 1][0]},${H - pad} Z`;

  return (
    <svg viewBox={`0 0 ${W} ${H}`} width="100%" style={{ display: 'block', overflow: 'visible' }}>
      <defs>
        <linearGradient id="spendGrad" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0%" stopColor="var(--accent)" stopOpacity="0.25" />
          <stop offset="100%" stopColor="var(--accent)" stopOpacity="0" />
        </linearGradient>
      </defs>
      <path d={area} fill="url(#spendGrad)" />
      <polyline points={polyline} fill="none" stroke="var(--accent)" strokeWidth="2" strokeLinejoin="round" strokeLinecap="round" />
      {pts.map((p, i) => (
        <circle key={i} cx={p[0]} cy={p[1]} r={i === pts.length - 1 ? 4 : 2.5} fill="var(--accent)" />
      ))}
    </svg>
  );
}

/* ── Set Budget Modal ────────────────────────────────────────────────────── */
function SetBudgetModal({
  conn,
  onClose,
  onSaved,
}: {
  conn: ApiConnection;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { tx } = useTranslation();
  const meta = providerMeta(conn.provider);
  const [amount, setAmount] = useState(conn.top_up_usd?.toString() ?? '');
  const [saving, setSaving] = useState(false);

  async function handleSave(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);
    await fetch(`/api/admin/api-connections/${conn.id}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ top_up_usd: amount ? parseFloat(amount) : null }),
    });
    onSaved();
  }

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '10px 14px',
    background: 'var(--surface-2)',
    border: '1px solid var(--border)',
    borderRadius: 8,
    color: 'var(--text)',
    fontSize: 15,
    outline: 'none',
    boxSizing: 'border-box',
  };

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        style={{ maxWidth: 420, width: '100%', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: 32, margin: '0 16px' }}
        onClick={e => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
          <h2 style={{ margin: 0, fontSize: 17, fontWeight: 600, color: 'var(--text)' }}><StaticText text={"Set Funded Amount"} /></h2>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: 4 }}><X size={20} /></button>
        </div>
        <p style={{ margin: '0 0 24px', fontSize: 13, color: 'var(--text-muted)' }}>
          <StaticText text={"How much did you add to your"} />{' '}<strong style={{ color: meta.color }}>{meta.label}</strong> {' '}<StaticText text={"account? The remaining balance is calculated from this minus tracked spend."} /></p>

        <form onSubmit={handleSave}>
          <div style={{ position: 'relative', marginBottom: 20 }}>
            <span style={{ position: 'absolute', left: 14, top: '50%', transform: 'translateY(-50%)', fontSize: 15, color: 'var(--text-muted)', pointerEvents: 'none' }}>$</span>
            <input
              type="number"
              min="0"
              step="0.01"
              placeholder="0.00"
              value={amount}
              onChange={e => setAmount(e.target.value)}
              style={{ ...inputStyle, paddingLeft: 28 }}
              autoFocus
            />
          </div>
          <p style={{ margin: '0 0 20px', fontSize: 12, color: 'var(--text-muted)' }}>
            <StaticText text={"Leave blank to stop tracking remaining balance for this key."} /></p>
          <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={{ padding: '10px 20px', background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 8, cursor: 'pointer', color: 'var(--text-secondary)', fontSize: 14 }}>
              <StaticText text={"Cancel"} /></button>
            <button type="submit" disabled={saving} style={{ padding: '10px 20px', background: meta.color, border: 'none', borderRadius: 8, cursor: 'pointer', color: '#fff', fontSize: 14, fontWeight: 600, opacity: saving ? 0.7 : 1 }}>
              {saving ? tx("Saving…") : tx("Save")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ── Add Key Modal ───────────────────────────────────────────────────────── */
function AddKeyModal({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const { tx } = useTranslation();
  const [provider, setProvider] = useState('openai');
  const [label, setLabel] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [topUp, setTopUp] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');

  const inputStyle: React.CSSProperties = {
    width: '100%', padding: '10px 14px',
    background: 'var(--surface-2)', border: '1px solid var(--border)',
    borderRadius: 8, color: 'var(--text)', fontSize: 14,
    outline: 'none', boxSizing: 'border-box',
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    if (!label.trim() || !apiKey.trim()) { setError(tx("Label and API key are required")); return; }
    setSaving(true); setError('');

    const res = await fetch('/api/admin/api-connections', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ provider, label, api_key: apiKey }),
    });
    const responseBody = await res.json().catch(() => null) as { id?: number | string; error?: string } | null;
    if (!res.ok) {
      setError(responseBody?.error || `${tx('Failed')} (${res.status})`);
      setSaving(false);
      return;
    }

    const id = responseBody?.id;
    if (id === undefined || id === null) {
      setError(tx('Failed'));
      setSaving(false);
      return;
    }
    if (provider !== 'trendtrack' && topUp && parseFloat(topUp) > 0) {
      await fetch(`/api/admin/api-connections/${id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ top_up_usd: parseFloat(topUp) }),
      });
    }
    onSaved();
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.55)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        style={{ maxWidth: 480, width: '100%', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 16, padding: 32, margin: '0 16px' }}
        onClick={e => e.stopPropagation()}
      >
        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 24 }}>
          <h2 style={{ margin: 0, fontSize: 18, fontWeight: 600, color: 'var(--text)' }}><StaticText text={"Add API Key"} /></h2>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', padding: 4 }}><X size={20} /></button>
        </div>

        <form onSubmit={handleSubmit}>
          <div style={{ marginBottom: 16 }}>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 500, color: 'var(--text-secondary)', marginBottom: 6 }}><StaticText text={"Provider"} /></label>
            <select value={provider} onChange={e => setProvider(e.target.value)} style={inputStyle}>
              {PROVIDERS.map(p => <option key={p.value} value={p.value}>{tx(p.label)}</option>)}
            </select>
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 500, color: 'var(--text-secondary)', marginBottom: 6 }}><StaticText text={"Label"} /></label>
            <input placeholder={tx("e.g. Main OpenAI key")} value={label} onChange={e => setLabel(e.target.value)} style={inputStyle} />
          </div>
          <div style={{ marginBottom: 16 }}>
            <label style={{ display: 'block', fontSize: 13, fontWeight: 500, color: 'var(--text-secondary)', marginBottom: 6 }}><StaticText text={"API Key"} /></label>
            <input type="password" placeholder="sk-••••••••" value={apiKey} onChange={e => setApiKey(e.target.value)} style={inputStyle} />
          </div>
          {provider !== 'trendtrack' && (
            <div style={{ marginBottom: 20, position: 'relative' }}>
              <label style={{ display: 'block', fontSize: 13, fontWeight: 500, color: 'var(--text-secondary)', marginBottom: 6 }}>
                <StaticText text={"Funded Amount"} />{' '}<span style={{ fontWeight: 400, color: 'var(--text-muted)' }}><StaticText text={"(optional)"} /></span>
              </label>
              <span style={{ position: 'absolute', left: 14, top: 'calc(50% + 9px)', transform: 'translateY(-50%)', fontSize: 14, color: 'var(--text-muted)', pointerEvents: 'none' }}>$</span>
              <input type="number" min="0" step="0.01" placeholder="0.00" value={topUp} onChange={e => setTopUp(e.target.value)} style={{ ...inputStyle, paddingLeft: 28 }} />
              <p style={{ margin: '5px 0 0', fontSize: 11, color: 'var(--text-muted)' }}><StaticText text={"How much credit you loaded — used to calculate remaining balance."} /></p>
            </div>
          )}
          {provider === 'trendtrack' && (
            <p style={{ margin: '0 0 20px', fontSize: 12, color: 'var(--text-muted)' }}>
              <StaticText text={"TrendTrack remaining credits can be refreshed from its usage API after saving."} />
            </p>
          )}

          {error && <p style={{ margin: '0 0 16px', fontSize: 13, color: 'var(--danger)' }}>{error}</p>}

          <div style={{ display: 'flex', gap: 12, justifyContent: 'flex-end' }}>
            <button type="button" onClick={onClose} style={{ padding: '10px 20px', background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 8, cursor: 'pointer', color: 'var(--text-secondary)', fontSize: 14 }}>
              <StaticText text={"Cancel"} /></button>
            <button type="submit" disabled={saving} style={{ padding: '10px 20px', background: 'var(--accent)', border: 'none', borderRadius: 8, cursor: 'pointer', color: 'var(--accent-text)', fontSize: 14, fontWeight: 600, opacity: saving ? 0.7 : 1 }}>
              {saving ? tx("Saving…") : tx("Add Key")}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

/* ── Main page ───────────────────────────────────────────────────────────── */
export default function ApiConnectionsPage() {
  const { locale, t, tx } = useTranslation();
  const [connections, setConnections] = useState<ApiConnection[]>([]);
  const [usage, setUsage] = useState<UsageData | null>(null);
  const [loading, setLoading] = useState(true);
  const [showAdd, setShowAdd] = useState(false);
  const [budgetConn, setBudgetConn] = useState<ApiConnection | null>(null);
  const [refreshingId, setRefreshingId] = useState<number | null>(null);

  const fetchAll = useCallback(async () => {
    setLoading(true);
    const [connRes, usageRes] = await Promise.all([
      fetch('/api/admin/api-connections'),
      fetch('/api/usage'),
    ]);
    if (connRes.ok) { const d = await connRes.json(); setConnections(d.connections || []); }
    if (usageRes.ok) setUsage(await usageRes.json());
    setLoading(false);
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => { void fetchAll(); }, 0);
    return () => window.clearTimeout(timer);
  }, [fetchAll]);

  async function handleDelete(id: number) {
    if (!confirm(tx("Remove this API key?"))) return;
    await fetch(`/api/admin/api-connections/${id}`, { method: 'DELETE' });
    fetchAll();
  }

  async function handleRefresh(id: number) {
    setRefreshingId(id);
    await fetch(`/api/admin/api-connections/${id}/refresh`, { method: 'POST' });
    await fetchAll();
    setRefreshingId(null);
  }

  function spendForProvider(provider: string): number {
    // Usage rows store 'claude' for the Anthropic connection, and 'google' for
    // Gemini. Map the connection provider key to the usage provider key so the
    // spend/remaining figures aren't stuck at $0.
    const usageKey = provider === 'anthropic' ? 'claude'
      : provider === 'gemini' ? 'google'
      : provider;
    return usage?.byProvider.find(p => p.provider === usageKey)?.total ?? 0;
  }

  const totalRemaining = connections.reduce((sum, conn) => {
    if (conn.balance_unit === 'characters') return sum;
    if (conn.top_up_usd === null) return sum;
    const spent = spendForProvider(conn.provider);
    return sum + Math.max(conn.top_up_usd - spent, 0);
  }, 0);

  const statCards = [
    { label: 'Total Remaining', value: `$${totalRemaining.toFixed(2)}`, icon: <DollarSign size={18} />, color: '#10a37f' },
    { label: 'This Month Spent', value: `$${(usage?.monthlyTotal ?? 0).toFixed(2)}`, icon: <TrendingUp size={18} />, color: '#ef4444' },
    { label: 'All-Time Calls', value: (usage?.allTimeCalls ?? 0).toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-US'), icon: <Zap size={18} />, color: '#f59e0b' },
    { label: 'Connected APIs', value: connections.length.toString(), icon: <Key size={18} />, color: 'var(--accent)' },
  ];

  return (
    <div>
      <TopBar title={t('apiConnections.title')} subtitle={t('apiConnections.subtitle')} />

      <div style={{ padding: '24px', maxWidth: 1200 }}>

        {/* Stat cards */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, marginBottom: 24 }}>
          {statCards.map(card => (
            <div key={card.label} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: '20px 20px 16px' }}>
              <div style={{ width: 36, height: 36, borderRadius: 10, background: card.color + '22', display: 'flex', alignItems: 'center', justifyContent: 'center', marginBottom: 12, color: card.color }}>
                {card.icon}
              </div>
              <p style={{ margin: 0, fontSize: 11, fontWeight: 600, letterSpacing: '0.06em', textTransform: 'uppercase', color: 'var(--text-muted)', marginBottom: 4 }}>{tx(card.label)}</p>
              <p style={{ margin: 0, fontSize: 26, fontWeight: 700, color: 'var(--text)' }}>{loading ? '—' : card.value}</p>
            </div>
          ))}
        </div>

        {/* Balance Gauges */}
        {connections.length > 0 && (
          <div style={{ marginBottom: 24 }}>
            <h3 style={{ margin: '0 0 14px', fontSize: 15, fontWeight: 600, color: 'var(--text)' }}><StaticText text={"Remaining Balance per API"} /></h3>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(260px, 1fr))', gap: 14 }}>
              {connections.map(conn => (
                <BalanceGauge
                  key={conn.id}
                  conn={conn}
                  spent={spendForProvider(conn.provider)}
                  onSetBudget={() => setBudgetConn(conn)}
                  onRefresh={() => handleRefresh(conn.id)}
                  refreshing={refreshingId === conn.id}
                />
              ))}
            </div>
          </div>
        )}

        {/* Charts row */}
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginBottom: 24 }}>
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24 }}>
            <h3 style={{ margin: '0 0 20px', fontSize: 14, fontWeight: 600, color: 'var(--text)' }}><StaticText text={"Spend by Provider (30d)"} /></h3>
            <DonutChart data={usage?.byProvider ?? []} />
          </div>
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24 }}>
            <h3 style={{ margin: '0 0 20px', fontSize: 14, fontWeight: 600, color: 'var(--text)' }}><StaticText text={"Daily Spend (30d)"} /></h3>
            <SpendLineChart data={usage?.dailyChart ?? []} />
            <p style={{ margin: '12px 0 0', fontSize: 12, color: 'var(--text-muted)' }}>
              <StaticText text={"All-time total:"} />{' '}<strong style={{ color: 'var(--text)' }}>${(usage?.allTimeTotal ?? 0).toFixed(2)}</strong>
            </p>
          </div>
        </div>

        {/* API Keys table */}
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, overflow: 'hidden' }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', padding: '16px 20px', borderBottom: '1px solid var(--border)' }}>
            <h3 style={{ margin: 0, fontSize: 15, fontWeight: 600, color: 'var(--text)' }}><StaticText text={"Connected API Keys"} /></h3>
            <button
              onClick={() => setShowAdd(true)}
              style={{ display: 'flex', alignItems: 'center', gap: 8, padding: '9px 18px', background: 'var(--accent)', border: 'none', borderRadius: 8, cursor: 'pointer', color: 'var(--accent-text)', fontSize: 14, fontWeight: 600 }}
            >
              <Plus size={16} />
              <StaticText text={"Add Key"} /></button>
          </div>

          {loading ? (
            <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)', fontSize: 14 }}><StaticText text={"Loading…"} /></div>
          ) : connections.length === 0 ? (
            <div style={{ padding: 60, textAlign: 'center' }}>
              <Key size={40} style={{ color: 'var(--text-muted)', opacity: 0.4, margin: '0 auto 16px', display: 'block' }} />
              <p style={{ margin: 0, fontSize: 15, fontWeight: 500, color: 'var(--text-muted)' }}><StaticText text={"No API keys added yet"} /></p>
              <p style={{ margin: '6px 0 20px', fontSize: 13, color: 'var(--text-muted)', opacity: 0.7 }}><StaticText text={"Add your first key to start tracking spend and remaining balance"} /></p>
              <button onClick={() => setShowAdd(true)} style={{ padding: '10px 20px', background: 'var(--accent)', border: 'none', borderRadius: 8, cursor: 'pointer', color: 'var(--accent-text)', fontSize: 14, fontWeight: 600 }}>
                <StaticText text={"Add First Key"} /></button>
            </div>
          ) : (
            <table style={{ width: '100%', borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ borderBottom: '1px solid var(--border)' }}>
                  {[tx("Provider"), tx("Label"), tx("Key"), tx("Funded"), tx("Remaining"), tx("Last Checked"), ''].map(h => (
                    <th key={h} style={{ padding: '11px 16px', textAlign: 'left', fontSize: 11, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em', color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {connections.map(conn => {
                  const meta = providerMeta(conn.provider);
                  const spent = spendForProvider(conn.provider);
                  const remaining = conn.top_up_usd !== null ? Math.max(conn.top_up_usd - spent, 0) : null;
                  const usesLiveBalance = conn.provider === 'elevenlabs' || conn.provider === 'trendtrack';
                  const isCharBased = conn.balance_unit === 'characters' && conn.balance !== null;
                  const isCreditBased = conn.balance_unit === 'credits' && conn.balance !== null;
                  const hasLiveBalance = isCharBased || isCreditBased;

                  return (
                    <tr
                      key={conn.id}
                      style={{ borderBottom: '1px solid var(--border)' }}
                      onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-2)')}
                      onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                    >
                      <td style={{ padding: '13px 16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                          <div style={{ width: 28, height: 28, borderRadius: 8, background: meta.color + '22', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                            <div style={{ width: 10, height: 10, borderRadius: '50%', background: meta.color }} />
                          </div>
                          <span style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>{tx(meta.label)}</span>
                        </div>
                      </td>
                      <td style={{ padding: '13px 16px', fontSize: 14, color: 'var(--text-secondary)' }}>{conn.label}</td>
                      <td style={{ padding: '13px 16px' }}>
                        <span style={{ fontSize: 12, fontFamily: 'monospace', color: 'var(--text-muted)', background: 'var(--surface-2)', padding: '3px 8px', borderRadius: 6 }}>
                          {conn.api_key_masked}
                        </span>
                      </td>
                      <td style={{ padding: '13px 16px', fontSize: 14, color: 'var(--text-secondary)' }}>
                        {usesLiveBalance ? '—' : conn.top_up_usd !== null ? `$${conn.top_up_usd.toFixed(2)}` : (
                          <button onClick={() => setBudgetConn(conn)} style={{ background: 'none', border: 'none', cursor: 'pointer', fontSize: 12, color: meta.color, padding: 0 }}><StaticText text={"Set amount"} /></button>
                        )}
                      </td>
                      <td style={{ padding: '13px 16px' }}>
                        {hasLiveBalance ? (
                          <div style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
                            <CheckCircle size={14} style={{ color: '#10a37f' }} />
                            <span style={{ fontSize: 13, fontWeight: 600, color: 'var(--text)' }}>{Number(conn.balance).toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-US')} {' '}{isCreditBased ? <StaticText text={"credits"} /> : <StaticText text={"chars"} />}</span>
                          </div>
                        ) : remaining !== null ? (
                          <span style={{ fontSize: 14, fontWeight: 700, color: remaining < (conn.top_up_usd! * 0.1) ? '#ef4444' : remaining < (conn.top_up_usd! * 0.25) ? '#f59e0b' : '#10a37f' }}>
                            ${remaining.toFixed(2)}
                          </span>
                        ) : (
                          <span style={{ fontSize: 13, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 4 }}>
                            <AlertCircle size={13} style={{ opacity: 0.5 }} /> {' '}<StaticText text={"Not tracked"} /></span>
                        )}
                      </td>
                      <td style={{ padding: '13px 16px', fontSize: 12, color: 'var(--text-muted)', whiteSpace: 'nowrap' }}>
                        {conn.last_checked
                          ? new Date(conn.last_checked + ' UTC').toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-GB', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
                          : '—'}
                      </td>
                      <td style={{ padding: '13px 16px' }}>
                        <div style={{ display: 'flex', alignItems: 'center', gap: 2 }}>
                          {!usesLiveBalance && (
                            <button onClick={() => setBudgetConn(conn)} title={tx("Edit funded amount")} style={{ padding: 7, background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', borderRadius: 6 }}>
                              <Pencil size={15} />
                            </button>
                          )}
                          {meta.hasBalance && (
                            <button onClick={() => handleRefresh(conn.id)} disabled={refreshingId === conn.id} title={tx("Refresh balance")} style={{ padding: 7, background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--text-muted)', borderRadius: 6 }}>
                              <RefreshCw size={15} style={{ animation: refreshingId === conn.id ? 'spin 1s linear infinite' : 'none' }} />
                            </button>
                          )}
                          <button onClick={() => handleDelete(conn.id)} title={tx("Remove")} style={{ padding: 7, background: 'transparent', border: 'none', cursor: 'pointer', color: 'var(--danger)', borderRadius: 6 }}>
                            <Trash2 size={15} />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </div>

        <p style={{ marginTop: 12, fontSize: 12, color: 'var(--text-muted)' }}>
          <StaticText text={"Remaining = Funded amount − tracked spend. Provider-reported ElevenLabs and TrendTrack balances are fetched live from their APIs."} /></p>
      </div>

      {showAdd && <AddKeyModal onClose={() => setShowAdd(false)} onSaved={() => { setShowAdd(false); fetchAll(); }} />}
      {budgetConn && <SetBudgetModal conn={budgetConn} onClose={() => setBudgetConn(null)} onSaved={() => { setBudgetConn(null); fetchAll(); }} />}

      <style>{`@keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }`}</style>
    </div>
  );
}
