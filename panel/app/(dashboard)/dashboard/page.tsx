'use client';
import { useEffect, useState } from 'react';
import { useTranslation, StaticText } from '@/lib/i18n';
import TopBar from '@/components/TopBar';
import {
  LineChart, Line, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell,
} from 'recharts';
import { DollarSign, ShoppingCart, TrendingUp, Zap } from 'lucide-react';

interface Stats {
  totalRevenue: number;
  totalOrders: number;
  estimatedProfit: number | null;
  stores: { name: string; domain: string; orders: number; revenue: number }[];
  revenueByDay: { date: string; revenue: number }[];
  recentOrders: {
    id: string; store: string; customer: string;
    amount: number; status: string; fulfillment: string; date: string;
  }[];
}

interface UsageData {
  weeklyTotal: number;
  monthlyTotal: number;
  allTimeTotal: number;
  allTimeCalls: number;
  dailyChart: { day: string; total: number }[];
  byFeature: { feature: string; provider: string; total: number; calls: number }[];
  byProvider: { provider: string; total: number; calls: number }[];
}

const CHART_COLORS = ['#8CB43D', '#5b9af5', '#34d399', '#fbbf24', '#f87171', '#a78bfa'];

const FEATURE_LABELS: Record<string, string> = {
  'ad-analyze': 'Ad Analysis',
  'ad-storyboard': 'Ad Storyboard',
  'ad-actor-suggest': 'Actor Suggestion',
  'ad-images-estimated': 'Image Generation',
  'store-build': 'Store Builder',
  'theme-generate': 'Theme Generation',
  'copy-agent': 'Copywriting',
  'research-agent': 'Product Research',
  'niche-scraper': 'Niche Scraper',
};

function StatCard({ label, value, sub, icon }: { label: string; value: string; sub?: string; icon: React.ReactNode }) {
  return (
    <div
      className="rounded-xl p-5"
      style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
    >
      <div className="flex items-center justify-between mb-3">
        <span className="text-xs font-medium uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
          {label}
        </span>
        <span style={{ color: 'var(--text-muted)' }}>{icon}</span>
      </div>
      <div className="text-2xl font-bold" style={{ color: 'var(--text)' }}>{value}</div>
      {sub && <div className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>{sub}</div>}
    </div>
  );
}

export default function DashboardPage() {
  const { locale, t, tx } = useTranslation();
  const [stats, setStats] = useState<Stats | null>(null);
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [usage, setUsage] = useState<UsageData | null>(null);

  useEffect(() => {
    void Promise.resolve().then(() => {
      setLoading(true);
      return Promise.all([
        fetch(`/api/shopify/stats?days=${days}`).then(r => r.json()),
        fetch('/api/usage').then(r => r.json()),
      ]);
    }).then(([s, u]) => {
      setStats(s);
      setUsage(u);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [days]);

  const fmt = (n: number) => `$${n.toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  const fmtShort = (n: number) => n < 0.01 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;

  return (
    <div>
      <TopBar title={t('dashboard.title')} subtitle={t('dashboard.overview')} />

      <div className="p-6 space-y-6">
        {/* Day selector */}
        <div className="flex justify-end">
          <select
            value={days}
            onChange={e => setDays(Number(e.target.value))}
            className="rounded-lg text-sm outline-none cursor-pointer"
            style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              color: 'var(--text)',
              padding: '8px 12px',
            }}
          >
            <option value={7}><StaticText text={"Last 7 days"} /></option>
            <option value={30}><StaticText text={"Last 30 days"} /></option>
            <option value={90}><StaticText text={"Last 90 days"} /></option>
          </select>
        </div>

        {loading ? (
          <div className="flex items-center justify-center py-20" style={{ color: 'var(--text-muted)' }}>
            <div
              className="w-6 h-6 rounded-full border-2 animate-spin mr-3"
              style={{ borderColor: 'var(--border)', borderTopColor: 'var(--accent)' }}
            />
            {t('common.loading')}
          </div>
        ) : !stats ? (
          <div className="text-center py-20" style={{ color: 'var(--danger)' }}>
            <StaticText text={"Failed to load stats"} /></div>
        ) : (
          <>
            {/* Stat tiles */}
            <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4">
              <StatCard
                label={t('dashboard.totalProducts')}
                value={fmt(stats.totalRevenue)}
                sub={`${tx("Last")} ${days} ${tx("days revenue")}`}
                icon={<DollarSign size={18} />}
              />
              <StatCard
                label={tx("Total Orders")}
                value={stats.totalOrders.toString()}
                sub={`${tx("Last")} ${days} ${tx("days")}`}
                icon={<ShoppingCart size={18} />}
              />
              <StatCard
                label={tx("Reconciled Profit")}
                value={stats.estimatedProfit == null ? '—' : fmt(stats.estimatedProfit)}
                sub="See Ad Manager economics"
                icon={<TrendingUp size={18} />}
              />
              <StatCard
                label={tx("Total API Spend")}
                value={fmtShort(usage?.allTimeTotal || 0)}
                sub={`${usage?.allTimeCalls || 0} ${tx("total calls")}`}
                icon={<Zap size={18} />}
              />
            </div>

            {/* Revenue chart + Store breakdown */}
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-4">
              <div
                className="lg:col-span-2 rounded-xl p-5"
                style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
              >
                <div className="text-sm font-semibold mb-4" style={{ color: 'var(--text)' }}>
                  <StaticText text={"Revenue Over Time"} /></div>
                <ResponsiveContainer width="100%" height={240}>
                  <LineChart data={stats.revenueByDay}>
                    <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                    <XAxis
                      dataKey="date"
                      tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                      tickFormatter={d => d.slice(5)}
                    />
                    <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 11 }} tickFormatter={v => `$${v}`} />
                    <Tooltip
                      contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }}
                      formatter={(v) => [`$${Number(v).toFixed(2)}`, 'Revenue']}
                    />
                    <Line type="monotone" dataKey="revenue" stroke="var(--accent)" strokeWidth={2} dot={false} />
                  </LineChart>
                </ResponsiveContainer>
              </div>

              <div
                className="rounded-xl p-5"
                style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
              >
                <div className="text-sm font-semibold mb-4" style={{ color: 'var(--text)' }}>
                  <StaticText text={"Revenue by Store"} /></div>
                {stats.stores.length === 0 ? (
                  <div className="text-center py-12 text-sm" style={{ color: 'var(--text-muted)' }}>
                    <StaticText text={"No stores connected yet."} /></div>
                ) : (
                  <ResponsiveContainer width="100%" height={200}>
                    <PieChart>
                      <Pie data={stats.stores} dataKey="revenue" nameKey="name" cx="50%" cy="50%" outerRadius={70} strokeWidth={0}>
                        {stats.stores.map((_, i) => <Cell key={i} fill={CHART_COLORS[i % CHART_COLORS.length]} />)}
                      </Pie>
                      <Tooltip
                        formatter={(v) => `$${Number(v).toFixed(2)}`}
                        contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }}
                      />
                    </PieChart>
                  </ResponsiveContainer>
                )}
                {/* Legend */}
                <div className="space-y-1 mt-2">
                  {stats.stores.map((store, i) => (
                    <div key={store.domain} className="flex items-center justify-between text-xs">
                      <div className="flex items-center gap-2">
                        <div className="w-2.5 h-2.5 rounded-sm" style={{ background: CHART_COLORS[i % CHART_COLORS.length] }} />
                        <span style={{ color: 'var(--text-secondary)' }}>{store.name}</span>
                      </div>
                      <span className="font-medium" style={{ color: 'var(--text)' }}>${store.revenue.toFixed(0)}</span>
                    </div>
                  ))}
                </div>
              </div>
            </div>

            {/* API Spend — simplified */}
            {usage && (
              <div
                className="rounded-xl p-5"
                style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
              >
                <div className="flex items-center justify-between mb-5">
                  <div>
                    <div className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                      <StaticText text={"API Spend"} /></div>
                    <div className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      <StaticText text={"All AI services combined"} /></div>
                  </div>
                  <div className="text-right">
                    <div className="text-xl font-bold" style={{ color: 'var(--text)' }}>
                      {fmtShort(usage.allTimeTotal)}
                    </div>
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
                      <StaticText text={"Total all time"} /></div>
                  </div>
                </div>

                {/* Period summaries */}
                <div className="grid grid-cols-2 gap-3 mb-5">
                  <div className="rounded-lg p-3" style={{ background: 'var(--surface-2)' }}>
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}><StaticText text={"This Week"} /></div>
                    <div className="text-lg font-bold mt-1" style={{ color: 'var(--text)' }}>
                      {fmtShort(usage.weeklyTotal)}
                    </div>
                  </div>
                  <div className="rounded-lg p-3" style={{ background: 'var(--surface-2)' }}>
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}><StaticText text={"This Month"} /></div>
                    <div className="text-lg font-bold mt-1" style={{ color: 'var(--text)' }}>
                      {fmtShort(usage.monthlyTotal)}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
                  {/* Daily spend chart */}
                  <div>
                    <div className="text-xs font-medium mb-3" style={{ color: 'var(--text-muted)' }}>
                      <StaticText text={"Daily Spend (30 days)"} /></div>
                    {usage.dailyChart.length === 0 ? (
                      <div className="text-center py-8 text-xs" style={{ color: 'var(--text-muted)' }}>
                        <StaticText text={"No usage yet"} /></div>
                    ) : (
                      <ResponsiveContainer width="100%" height={160}>
                        <BarChart data={usage.dailyChart} barSize={8}>
                          <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                          <XAxis dataKey="day" tick={{ fill: 'var(--text-muted)', fontSize: 10 }} tickFormatter={d => d.slice(5)} />
                          <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 10 }} tickFormatter={v => `$${Number(v).toFixed(2)}`} width={50} />
                          <Tooltip
                            contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }}
                            formatter={(v) => [`$${Number(v).toFixed(4)}`, tx("Spend")]}
                          />
                          <Bar dataKey="total" fill="var(--accent)" radius={[3, 3, 0, 0]} />
                        </BarChart>
                      </ResponsiveContainer>
                    )}
                  </div>

                  {/* Breakdown by provider + feature */}
                  <div>
                    {/* By provider */}
                    {usage.byProvider.length > 0 && (
                      <div className="mb-4">
                        <div className="text-xs font-medium mb-2" style={{ color: 'var(--text-muted)' }}>
                          <StaticText text={"By Provider"} /></div>
                        <div className="space-y-2">
                          {usage.byProvider.map(p => (
                            <div key={p.provider} className="flex items-center justify-between">
                              <div className="flex items-center gap-2">
                                <div className="w-2 h-2 rounded-full" style={{ background: 'var(--accent)' }} />
                                <span className="text-sm capitalize" style={{ color: 'var(--text-secondary)' }}>
                                  {p.provider}
                                </span>
                                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                                  {p.calls} {' '}<StaticText text={"calls"} /></span>
                              </div>
                              <span className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                                {fmtShort(p.total)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {/* By feature */}
                    {usage.byFeature.length > 0 && (
                      <div>
                        <div className="text-xs font-medium mb-2" style={{ color: 'var(--text-muted)' }}>
                          <StaticText text={"By Feature"} /></div>
                        <div className="space-y-2">
                          {usage.byFeature.slice(0, 5).map((f, i) => (
                            <div key={i} className="flex items-center justify-between">
                              <span className="text-xs" style={{ color: 'var(--text-secondary)' }}>
                                {tx(FEATURE_LABELS[f.feature] ?? f.feature)}
                              </span>
                              <span className="text-xs font-medium" style={{ color: 'var(--text)' }}>
                                {fmtShort(f.total)}
                              </span>
                            </div>
                          ))}
                        </div>
                      </div>
                    )}

                    {usage.byProvider.length === 0 && usage.byFeature.length === 0 && (
                      <div className="text-center py-8 text-xs" style={{ color: 'var(--text-muted)' }}>
                        <StaticText text={"No usage data yet"} /></div>
                    )}
                  </div>
                </div>
              </div>
            )}

            {/* Recent orders */}
            <div
              className="rounded-xl overflow-hidden"
              style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
            >
              <div
                className="px-5 py-4 text-sm font-semibold border-b"
                style={{ color: 'var(--text)', borderColor: 'var(--border)' }}
              >
                <StaticText text={"Recent Orders"} /></div>
              {stats.recentOrders.length === 0 ? (
                <div className="p-10 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
                  <StaticText text={"No orders found. Connect a Shopify store in Settings."} /></div>
              ) : (
                <div className="overflow-x-auto">
                  <table className="w-full" style={{ borderCollapse: 'collapse' }}>
                    <thead>
                      <tr style={{ borderBottom: '1px solid var(--border)' }}>
                        {[tx("Order"), tx("Store"), tx("Customer"), tx("Amount"), tx("Status"), tx("Date")].map(h => (
                          <th
                            key={h}
                            className="text-left text-xs font-medium px-5 py-3"
                            style={{ color: 'var(--text-muted)' }}
                          >
                            {h}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {stats.recentOrders.map((order, i) => (
                        <tr
                          key={i}
                          className="transition-colors"
                          style={{ borderBottom: '1px solid var(--border)' }}
                          onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-2)')}
                          onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                        >
                          <td className="px-5 py-3 text-sm font-medium" style={{ color: 'var(--text)' }}>{order.id}</td>
                          <td className="px-5 py-3 text-sm" style={{ color: 'var(--text-muted)' }}>{order.store}</td>
                          <td className="px-5 py-3 text-sm" style={{ color: 'var(--text-secondary)' }}>{order.customer}</td>
                          <td className="px-5 py-3 text-sm font-semibold" style={{ color: 'var(--success)' }}>${order.amount.toFixed(2)}</td>
                          <td className="px-5 py-3">
                            <span
                              className="text-[11px] font-semibold px-2 py-0.5 rounded-full"
                              style={{
                                background: order.status === 'paid' ? 'var(--success-light)' : 'var(--warning-light)',
                                color: order.status === 'paid' ? 'var(--success)' : 'var(--warning)',
                              }}
                            >
                              {order.status}
                            </span>
                          </td>
                          <td className="px-5 py-3 text-xs" style={{ color: 'var(--text-muted)' }}>
                            {new Date(order.date).toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-US')}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
