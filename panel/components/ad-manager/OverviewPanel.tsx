'use client';
import { useEffect, useMemo, useState } from 'react';
import {
  ResponsiveContainer, LineChart, Line, XAxis, YAxis,
  Tooltip, CartesianGrid, Legend,
} from 'recharts';

// ─── Minimal shared shape — mirrors what page.tsx already fetches ─────────
interface CampaignLite {
  id: string;
  name: string;
  status: string;
  spend: string;
  impressions: number;
  clicks: number;
  link_clicks: number;
  landing_page_views: number;
  purchases: number;
  purchase_value: string;
  roas: string;
  cpa: string;
}

interface HistorySnapshot {
  object_id: string;
  object_level: 'campaign' | 'adset' | 'ad';
  snapshot_date: string;
  metrics_json: string;
}

interface DailyPoint {
  date: string;
  spend: number;
  revenue: number;
}

export default function OverviewPanel({
  campaigns,
  days = 30,
  activeAccountId,
}: {
  campaigns: CampaignLite[];
  days?: number;
  activeAccountId?: string | null;
}) {
  const accountParam = activeAccountId ? `&account_id=${encodeURIComponent(activeAccountId)}` : '';
  const [daily, setDaily] = useState<DailyPoint[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);

  // ── Load per-day snapshots from local DB (already synced) ──────────────
  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoadingHistory(true);
      try {
        const res = await fetch(`/api/meta/insights/history?level=campaign&days=${days}${accountParam}`);
        const data = await res.json();
        if (cancelled) return;
        if (res.ok) {
          const buckets = new Map<string, { spend: number; revenue: number }>();
          for (const s of (data.snapshots ?? []) as HistorySnapshot[]) {
            const m = safeParse(s.metrics_json);
            const spend = parseFloat(m.spend ?? '0');
            const revenue = parseFloat(m.purchase_value ?? '0');
            const b = buckets.get(s.snapshot_date) ?? { spend: 0, revenue: 0 };
            b.spend += spend;
            b.revenue += revenue;
            buckets.set(s.snapshot_date, b);
          }
          const points: DailyPoint[] = [...buckets.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, v]) => ({ date, spend: round2(v.spend), revenue: round2(v.revenue) }));
          setDaily(points);
        }
      } catch { /* silent */ }
      setLoadingHistory(false);
    })();
    return () => { cancelled = true; };
  }, [days, accountParam]);

  // ── Funnel totals from the current campaigns snapshot ──────────────────
  const funnel = useMemo(() => {
    const totals = campaigns.reduce((acc, c) => {
      acc.impressions += c.impressions ?? 0;
      acc.clicks += c.link_clicks || c.clicks || 0;
      acc.visits += c.landing_page_views ?? 0;
      acc.orders += c.purchases ?? 0;
      return acc;
    }, { impressions: 0, clicks: 0, visits: 0, orders: 0 });
    return totals;
  }, [campaigns]);

  // ── Top 3 by ROAS + Top 3 by Spend ─────────────────────────────────────
  const topByRoas = useMemo(() => (
    [...campaigns]
      .filter(c => parseFloat(c.spend) > 0)
      .sort((a, b) => parseFloat(b.roas) - parseFloat(a.roas))
      .slice(0, 3)
  ), [campaigns]);

  const topBySpend = useMemo(() => (
    [...campaigns]
      .sort((a, b) => parseFloat(b.spend) - parseFloat(a.spend))
      .slice(0, 3)
  ), [campaigns]);

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* ── Spend vs Revenue chart ─────────────────────────────────────── */}
      <Panel title={`Spend vs Revenue — last ${days} days`}>
        {loadingHistory && (
          <div style={placeholderStyle}>Loading history…</div>
        )}
        {!loadingHistory && daily.length === 0 && (
          <div style={placeholderStyle}>
            No daily history yet — click <strong>Sync All Insights</strong> above to backfill.
          </div>
        )}
        {!loadingHistory && daily.length > 0 && (
          <div style={{ width: '100%', height: 280 }}>
            <ResponsiveContainer>
              <LineChart data={daily} margin={{ top: 10, right: 24, bottom: 4, left: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" vertical={false} />
                <XAxis dataKey="date" tickFormatter={d => d.slice(5)} tick={{ fontSize: 11, fill: 'var(--text-muted)' }} />
                <YAxis tickFormatter={v => `$${v}`} tick={{ fontSize: 11, fill: 'var(--text-muted)' }} width={60} />
                <Tooltip
                  contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }}
                  formatter={(v) => `$${(typeof v === 'number' ? v : parseFloat(String(v))).toFixed(2)}`}
                />
                <Legend wrapperStyle={{ fontSize: 12 }} />
                <Line type="monotone" dataKey="spend" name="Spend" stroke="#f59e0b" strokeWidth={2} dot={false} />
                <Line type="monotone" dataKey="revenue" name="Revenue" stroke="#10b981" strokeWidth={2} dot={false} />
              </LineChart>
            </ResponsiveContainer>
          </div>
        )}
      </Panel>

      {/* ── Funnel widget — Ad → Site → Order ─────────────────────────── */}
      <Panel title="Ad → Site → Order funnel">
        <FunnelRow label="Impressions"      value={funnel.impressions} color="#3b82f6" barMax={funnel.impressions || 1} />
        <FunnelRow label="Clicks"           value={funnel.clicks}      color="#8b5cf6" barMax={funnel.impressions || 1}
          sub={pct(funnel.clicks, funnel.impressions) + ' of impressions'} />
        <FunnelRow label="Site visits"      value={funnel.visits}      color="#f59e0b" barMax={funnel.impressions || 1}
          sub={pct(funnel.visits, funnel.clicks) + ' of clicks'} />
        <FunnelRow label="Orders"           value={funnel.orders}      color="#10b981" barMax={funnel.impressions || 1}
          sub={pct(funnel.orders, funnel.visits) + ' of visits'} />
      </Panel>

      {/* ── Top campaigns ─────────────────────────────────────────────── */}
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
        <TopList title="Top 3 by ROAS" campaigns={topByRoas} metric="roas" />
        <TopList title="Top 3 by Spend" campaigns={topBySpend} metric="spend" />
      </div>
    </div>
  );
}

// ─── Sub-components ────────────────────────────────────────────────────────

function Panel({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{
      background: 'var(--surface)', border: '1px solid var(--border)',
      borderRadius: 12, padding: 20,
    }}>
      <div style={{ fontSize: 13, fontWeight: 700, color: 'var(--text)', marginBottom: 12 }}>{title}</div>
      {children}
    </div>
  );
}

function FunnelRow({ label, value, sub, color, barMax }: {
  label: string; value: number; sub?: string; color: string; barMax: number;
}) {
  const pctW = barMax > 0 ? Math.max(2, (value / barMax) * 100) : 2;
  return (
    <div style={{ marginBottom: 10 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'baseline', marginBottom: 4 }}>
        <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{label}</div>
        <div style={{ fontSize: 14, fontWeight: 600, color: 'var(--text)' }}>
          {value.toLocaleString()}
          {sub && <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 6, fontWeight: 400 }}>{sub}</span>}
        </div>
      </div>
      <div style={{ height: 10, background: 'var(--surface-2)', borderRadius: 6, overflow: 'hidden' }}>
        <div style={{ height: '100%', width: `${pctW}%`, background: color, transition: 'width 0.4s ease-out' }} />
      </div>
    </div>
  );
}

function TopList({ title, campaigns, metric }: {
  title: string; campaigns: CampaignLite[]; metric: 'roas' | 'spend';
}) {
  return (
    <div style={{
      background: 'var(--surface)', border: '1px solid var(--border)',
      borderRadius: 12, padding: 16,
    }}>
      <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 10 }}>
        {title}
      </div>
      {campaigns.length === 0 && (
        <div style={{ fontSize: 12, color: 'var(--text-muted)', fontStyle: 'italic' }}>No campaigns yet.</div>
      )}
      {campaigns.map((c, i) => (
        <div key={c.id} style={{
          display: 'flex', alignItems: 'center', gap: 10,
          padding: '8px 0',
          borderBottom: i < campaigns.length - 1 ? '1px solid var(--border)' : 'none',
        }}>
          <div style={{
            flexShrink: 0, width: 22, height: 22, borderRadius: '50%',
            background: i === 0 ? '#fbbf24' : i === 1 ? '#94a3b8' : '#d97706',
            color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center',
            fontSize: 11, fontWeight: 700,
          }}>{i + 1}</div>
          <div style={{ flex: 1, minWidth: 0 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text)', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
              {c.name}
            </div>
            <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>
              {metric === 'roas'
                ? `${parseFloat(c.roas).toFixed(2)}x · $${parseFloat(c.spend).toFixed(2)} spend`
                : `$${parseFloat(c.spend).toFixed(2)} · ${parseFloat(c.roas).toFixed(2)}x ROAS`}
            </div>
          </div>
        </div>
      ))}
    </div>
  );
}

// ─── Helpers ────────────────────────────────────────────────────────────────

function pct(a: number, b: number): string {
  if (!b || b === 0) return '0%';
  return `${((a / b) * 100).toFixed(1)}%`;
}

function round2(n: number): number { return Math.round(n * 100) / 100; }

function safeParse(json: string | null | undefined): Record<string, string> {
  if (!json) return {};
  try { return JSON.parse(json); } catch { return {}; }
}

const placeholderStyle: React.CSSProperties = {
  padding: '40px 20px', textAlign: 'center',
  color: 'var(--text-muted)', fontSize: 12,
};
