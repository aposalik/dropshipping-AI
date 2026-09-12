'use client';

import { useEffect, useMemo, useState } from 'react';
import {
  Area, AreaChart, CartesianGrid, ResponsiveContainer, Tooltip, XAxis, YAxis,
} from 'recharts';
import {
  BadgeDollarSign, BarChart3, MousePointerClick, PackageCheck, ShoppingBag, TrendingUp,
} from 'lucide-react';
import styles from '@/app/(dashboard)/ad-manager/AdManager.module.css';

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
  metrics?: Record<string, string | number>;
  metrics_json?: string;
}

interface DailyPoint {
  date: string;
  spend: number;
  revenue: number;
  visits: number;
  orders: number;
}

type ChartMetric = 'revenue' | 'spend' | 'visits' | 'orders';
const CHART_METRICS: Array<{ key: ChartMetric; label: string; currency?: boolean }> = [
  { key: 'visits', label: 'Website Visits' },
  { key: 'orders', label: 'Orders' },
  { key: 'spend', label: 'Spend', currency: true },
  { key: 'revenue', label: 'Revenue', currency: true },
];

export default function OverviewPanel({
  campaigns,
  days = 30,
  activeAccountId,
  periodLabel,
  onOpenCampaigns,
  onOpenCampaign,
  mapContent,
}: {
  campaigns: CampaignLite[];
  days?: number;
  activeAccountId?: string | null;
  periodLabel?: string;
  onOpenCampaigns?: () => void;
  onOpenCampaign?: (campaignId: string) => void;
  mapContent?: React.ReactNode;
}) {
  const accountParam = activeAccountId ? `&account_id=${encodeURIComponent(activeAccountId)}` : '';
  const [daily, setDaily] = useState<DailyPoint[]>([]);
  const [loadingHistory, setLoadingHistory] = useState(true);
  const [chartMetric, setChartMetric] = useState<ChartMetric>('revenue');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState('ALL');

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoadingHistory(true);
      try {
        const res = await fetch(`/api/meta/insights/history?level=campaign&days=${days}${accountParam}`);
        const data = await res.json();
        if (cancelled) return;
        if (res.ok) {
          const buckets = new Map<string, Omit<DailyPoint, 'date'>>();
          for (const snapshot of (data.snapshots ?? []) as HistorySnapshot[]) {
            const metrics = snapshot.metrics ?? safeParse(snapshot.metrics_json);
            const bucket = buckets.get(snapshot.snapshot_date) ?? { spend: 0, revenue: 0, visits: 0, orders: 0 };
            bucket.spend += numberValue(metrics.spend);
            bucket.revenue += numberValue(metrics.purchase_value);
            bucket.visits += numberValue(metrics.landing_page_views);
            bucket.orders += numberValue(metrics.purchases);
            buckets.set(snapshot.snapshot_date, bucket);
          }
          setDaily([...buckets.entries()]
            .sort(([a], [b]) => a.localeCompare(b))
            .map(([date, values]) => ({ date, ...roundPoint(values) })));
        }
      } catch {
        if (!cancelled) setDaily([]);
      } finally {
        if (!cancelled) setLoadingHistory(false);
      }
    })();
    return () => { cancelled = true; };
  }, [days, accountParam]);

  const totals = useMemo(() => campaigns.reduce((acc, campaign) => {
    acc.spend += numberValue(campaign.spend);
    acc.revenue += numberValue(campaign.purchase_value);
    acc.impressions += campaign.impressions ?? 0;
    acc.clicks += campaign.link_clicks || campaign.clicks || 0;
    acc.visits += campaign.landing_page_views ?? 0;
    acc.orders += campaign.purchases ?? 0;
    return acc;
  }, { spend: 0, revenue: 0, impressions: 0, clicks: 0, visits: 0, orders: 0 }), [campaigns]);

  const blendedRoas = totals.spend > 0 ? totals.revenue / totals.spend : 0;
  const aov = totals.orders > 0 ? totals.revenue / totals.orders : 0;
  const earliest = daily[0];
  const trend = (metric: ChartMetric) => {
    if (!earliest || daily.length < 2 || earliest[metric] <= 0) return null;
    const current = metric === 'spend' ? totals.spend
      : metric === 'revenue' ? totals.revenue
      : metric === 'visits' ? totals.visits : totals.orders;
    return ((current - earliest[metric]) / earliest[metric]) * 100;
  };

  const chartConfig = CHART_METRICS.find(item => item.key === chartMetric)!;
  const chartTotal = chartMetric === 'revenue' ? totals.revenue
    : chartMetric === 'spend' ? totals.spend
    : chartMetric === 'visits' ? totals.visits : totals.orders;
  const dailyAverage = daily.length > 0 ? daily.reduce((sum, point) => sum + point[chartMetric], 0) / daily.length : 0;

  const visibleCampaigns = useMemo(() => campaigns
    .filter(campaign => status === 'ALL' || campaign.status === status)
    .filter(campaign => campaign.name.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => numberValue(b.spend) - numberValue(a.spend))
    .slice(0, 8), [campaigns, search, status]);

  return (
    <>
      <section className={styles.section}>
        <div className={styles.sectionTitleRow}>
          <div className={styles.eyebrow}>Key Performance Indicators ({periodLabel ?? `Last ${days} Days`})</div>
          <div className={styles.sectionMeta}>Real Meta attribution data · no estimated revenue</div>
        </div>
        <div className={styles.kpiGrid}>
          <KpiCard label="Ad Spend" value={money(totals.spend)} note={`${campaigns.length} campaigns`} icon={<BadgeDollarSign size={15} />} trend={trend('spend')} progress={60} />
          <KpiCard hero label="Attributed Revenue" value={money(totals.revenue)} note={totals.orders ? `${money(aov)} average order` : 'Awaiting purchases'} icon={<TrendingUp size={15} />} trend={trend('revenue')} progress={82} />
          <KpiCard label="Orders" value={integer(totals.orders)} suffix="purchases" note={totals.visits ? `${pct(totals.orders, totals.visits)} site conversion` : 'No visit data'} icon={<ShoppingBag size={15} />} trend={trend('orders')} progress={72} />
          <KpiCard label="Website Visits" value={integer(totals.visits)} suffix="visitors" note={totals.clicks ? `${pct(totals.visits, totals.clicks)} click arrival` : 'No click data'} icon={<MousePointerClick size={15} />} trend={trend('visits')} progress={66} />
          <KpiCard label="Blended ROAS" value={blendedRoas ? `${blendedRoas.toFixed(2)}x` : '—'} note={blendedRoas >= 3 ? 'Strong return' : blendedRoas > 0 ? 'Monitor efficiency' : 'Awaiting revenue'} icon={<BarChart3 size={15} />} progress={Math.min(100, blendedRoas * 22)} greenValue={blendedRoas >= 3} />
        </div>
      </section>

      <section className={`${styles.section} ${styles.overviewGrid}`}>
        <div className={styles.panel}>
          <div className={styles.cardTop}>
            <div>
              <h2 className={styles.cardTitle}>Ad Performance</h2>
              <p className={styles.cardSubtitle}>Synced performance trajectory across the selected Meta account</p>
            </div>
            <div className={styles.segmented}>
              {CHART_METRICS.map(item => (
                <button key={item.key} type="button" className={`${styles.segmentButton} ${chartMetric === item.key ? styles.segmentActive : ''}`} onClick={() => setChartMetric(item.key)}>
                  {item.label}
                </button>
              ))}
            </div>
          </div>
          <div className={styles.chartHeadline}>
            <div className={styles.chartValue}>{formatMetric(chartTotal, chartConfig.currency)}</div>
            {trend(chartMetric) !== null && <span className={styles.trendBadge}>{trend(chartMetric)! >= 0 ? '↗' : '↘'} {Math.abs(trend(chartMetric)!).toFixed(1)}% since first sync</span>}
            <div className={styles.chartAverage}>Average synced point: <strong>{formatMetric(dailyAverage, chartConfig.currency)}</strong></div>
          </div>
          {loadingHistory ? (
            <div className={styles.emptyChart}><span>Loading synced performance history…</span></div>
          ) : daily.length === 0 ? (
            <div className={styles.emptyChart}><span>No history yet. Run <strong>Sync All Insights</strong> to create the first snapshot.</span></div>
          ) : (
            <div className={styles.chartWrap}>
              <ResponsiveContainer width="100%" height="100%">
                <AreaChart data={daily} margin={{ top: 12, right: 12, bottom: 0, left: 0 }}>
                  <defs>
                    <linearGradient id="adManagerEmeraldArea" x1="0" y1="0" x2="0" y2="1">
                      <stop offset="0%" stopColor="#10b981" stopOpacity={0.28} />
                      <stop offset="82%" stopColor="#10b981" stopOpacity={0.015} />
                    </linearGradient>
                  </defs>
                  <CartesianGrid vertical={false} stroke="#eef2f7" />
                  <XAxis dataKey="date" tickFormatter={value => String(value).slice(5)} axisLine={false} tickLine={false} tick={{ fontSize: 9, fill: '#94a3b8' }} minTickGap={24} />
                  <YAxis width={52} axisLine={false} tickLine={false} tick={{ fontSize: 9, fill: '#94a3b8' }} tickFormatter={value => compact(value, chartConfig.currency)} />
                  <Tooltip content={<ChartTooltip metric={chartMetric} currency={chartConfig.currency} />} />
                  <Area type="monotone" dataKey={chartMetric} stroke="#10b981" strokeWidth={3} fill="url(#adManagerEmeraldArea)" activeDot={{ r: 5, fill: '#059669', stroke: '#fff', strokeWidth: 3 }} />
                </AreaChart>
              </ResponsiveContainer>
            </div>
          )}
        </div>

        <div className={styles.panel}>
          <div className={styles.cardTop}>
            <div>
              <h2 className={styles.cardTitle}>Shopify Customer Journey</h2>
              <p className={styles.cardSubtitle}>Ad impression to attributed purchase</p>
            </div>
            <span className={styles.miniBadge}>End-to-End</span>
          </div>
          <div className={styles.funnelList}>
            <FunnelStep label="Ad Views" value={totals.impressions} max={totals.impressions} />
            <FunnelConnector value={`${pct(totals.clicks, totals.impressions)} Click-Through Rate`} />
            <FunnelStep label="Ad Clicks" value={totals.clicks} max={totals.impressions} green />
            <FunnelConnector value={`${pct(totals.visits, totals.clicks)} Landing Page Arrival`} green />
            <FunnelStep label="Shopify Store Visits" value={totals.visits} max={totals.impressions} green />
            <FunnelConnector value={`${pct(totals.orders, totals.visits)} Checkout Conversion`} green />
            <div className={styles.funnelSuccess}>
              <div className={styles.funnelTop}>
                <span className={styles.funnelLabel}><PackageCheck size={12} /> Completed Orders</span>
                <span className={styles.funnelValue}>{integer(totals.orders)}</span>
              </div>
              <div className={styles.funnelTop} style={{ marginTop: 7 }}>
                <span style={{ fontSize: 9, opacity: .78 }}>Attributed value</span>
                <strong style={{ fontSize: 13 }}>{money(totals.revenue)}</strong>
              </div>
            </div>
          </div>
          <div className={styles.funnelSummary}>
            <span>Overall ad-to-order conversion</span>
            <strong>{pct(totals.orders, totals.impressions)}</strong>
          </div>
        </div>
      </section>

      {mapContent}

      <section className={`${styles.section} ${styles.tablePanel}`}>
        <div className={styles.tableToolbar}>
          <div>
            <h2 className={styles.cardTitle}>Active Campaigns</h2>
            <p className={styles.cardSubtitle}>Compact performance view for the selected Meta account</p>
          </div>
          <div className={styles.tableActions}>
            <input className={styles.searchInput} value={search} onChange={event => setSearch(event.target.value)} placeholder="Search campaigns…" aria-label="Search campaigns" />
            <select className={styles.selectInput} value={status} onChange={event => setStatus(event.target.value)} aria-label="Campaign status">
              <option value="ALL">All statuses</option>
              <option value="ACTIVE">Active</option>
              <option value="PAUSED">Paused</option>
            </select>
          </div>
        </div>
        <div className={styles.tableScroll}>
          <table className={styles.campaignTable}>
            <thead><tr><th>Campaign name</th><th>Status</th><th>Spend</th><th>Revenue</th><th>ROAS</th><th>Orders</th><th>CPA</th><th>Action</th></tr></thead>
            <tbody>
              {visibleCampaigns.map(campaign => {
                const roas = numberValue(campaign.roas);
                return (
                  <tr key={campaign.id}>
                    <td><div className={styles.campaignName}>{campaign.name}</div><div className={styles.campaignSub}>Meta campaign · ID {campaign.id}</div></td>
                    <td><span className={`${styles.statusBadge} ${campaign.status === 'ACTIVE' ? styles.statusActive : styles.statusPaused}`}><span className={styles.statusDot} />{campaign.status.toLowerCase()}</span></td>
                    <td>{money(numberValue(campaign.spend))}</td>
                    <td><strong>{money(numberValue(campaign.purchase_value))}</strong></td>
                    <td><span className={`${styles.roasBadge} ${roas >= 3 ? styles.roasGood : ''}`}>{roas ? `${roas.toFixed(2)}x` : '—'}</span></td>
                    <td>{integer(campaign.purchases)}</td>
                    <td>{numberValue(campaign.cpa) ? money(numberValue(campaign.cpa)) : '—'}</td>
                    <td><button type="button" className={styles.rowAction} onClick={() => onOpenCampaign?.(campaign.id)}>View details →</button></td>
                  </tr>
                );
              })}
              {visibleCampaigns.length === 0 && <tr><td colSpan={8} style={{ textAlign: 'center', color: '#94a3b8', padding: 30 }}>No campaigns match these filters.</td></tr>}
            </tbody>
          </table>
        </div>
        <div className={styles.tableFooter}>
          <span>Showing <strong>{visibleCampaigns.length}</strong> of {campaigns.length} campaigns</span>
          <button type="button" className={styles.tableLink} onClick={onOpenCampaigns}>View all campaigns in detail →</button>
        </div>
      </section>
    </>
  );
}

function KpiCard({ label, value, suffix, note, icon, trend, progress, hero, greenValue }: {
  label: string; value: string; suffix?: string; note: string; icon: React.ReactNode;
  trend?: number | null; progress: number; hero?: boolean; greenValue?: boolean;
}) {
  return (
    <article className={`${styles.kpiCard} ${hero ? styles.kpiHero : ''}`}>
      <div className={styles.metricTop}><span className={styles.metricLabel}>{label}</span><span className={styles.metricIcon}>{icon}</span></div>
      <div className={`${styles.metricValue} ${greenValue ? styles.metricValueGreen : ''}`}>{value}{suffix && <span className={styles.metricSuffix}>{suffix}</span>}</div>
      <div className={styles.metricFooter}>
        {trend !== null && trend !== undefined ? <span className={styles.trendBadge}>{trend >= 0 ? '↗' : '↘'} {Math.abs(trend).toFixed(1)}%</span> : <span className={styles.metricNote}>Live</span>}
        <span className={styles.metricNote}>{note}</span>
      </div>
      <div className={styles.metricBar}><div className={`${styles.metricBarFill} ${greenValue ? styles.metricBarFillGreen : ''}`} style={{ width: `${Math.max(4, Math.min(100, progress))}%` }} /></div>
    </article>
  );
}

function FunnelStep({ label, value, max, green }: { label: string; value: number; max: number; green?: boolean }) {
  return (
    <div className={`${styles.funnelStep} ${green ? styles.funnelStepGreen : ''}`}>
      <div className={styles.funnelTop}><span className={styles.funnelLabel}><span className={styles.statusDot} />{label}</span><span className={styles.funnelValue}>{integer(value)}</span></div>
      <div className={styles.funnelBar}><div className={styles.funnelFill} style={{ width: `${Math.max(2, max ? value / max * 100 : 0)}%` }} /></div>
    </div>
  );
}

function FunnelConnector({ value, green }: { value: string; green?: boolean }) {
  return <div className={styles.funnelConnector}><span className={styles.funnelRate} style={green ? { borderColor: '#a7f3d0', color: '#047857', background: '#ecfdf5' } : undefined}>↓ {value}</span></div>;
}

function ChartTooltip({ active, payload, label, metric, currency }: { active?: boolean; payload?: Array<{ value?: number }>; label?: string; metric: ChartMetric; currency?: boolean }) {
  if (!active || !payload?.length) return null;
  return <div className={styles.tooltip}><div className={styles.tooltipLabel}>{label} · {CHART_METRICS.find(item => item.key === metric)?.label}</div><div className={styles.tooltipValue}>{formatMetric(numberValue(payload[0]?.value), currency)}</div></div>;
}

function numberValue(value: unknown): number {
  const parsed = typeof value === 'number' ? value : Number.parseFloat(String(value ?? 0));
  return Number.isFinite(parsed) ? parsed : 0;
}
function money(value: number): string { return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', minimumFractionDigits: value >= 1000 ? 0 : 2, maximumFractionDigits: 2 }).format(value); }
function integer(value: number): string { return Math.round(value).toLocaleString('en-US'); }
function pct(value: number, total: number): string { return total > 0 ? `${(value / total * 100).toFixed(value / total < .01 ? 2 : 1)}%` : '0%'; }
function compact(value: number, currency?: boolean): string { const result = new Intl.NumberFormat('en-US', { notation: 'compact', maximumFractionDigits: 1 }).format(value); return currency ? `$${result}` : result; }
function formatMetric(value: number, currency?: boolean): string { return currency ? money(value) : integer(value); }
function safeParse(json: string | null | undefined): Record<string, string | number> { if (!json) return {}; try { return JSON.parse(json); } catch { return {}; } }
function roundPoint(point: Omit<DailyPoint, 'date'>): Omit<DailyPoint, 'date'> { return { spend: round2(point.spend), revenue: round2(point.revenue), visits: Math.round(point.visits), orders: Math.round(point.orders) }; }
function round2(value: number): number { return Math.round(value * 100) / 100; }
