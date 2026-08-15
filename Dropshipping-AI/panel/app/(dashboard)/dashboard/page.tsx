'use client';
import { useEffect, useState } from 'react';
import {
  LineChart, Line, BarChart, Bar,
  XAxis, YAxis, CartesianGrid, Tooltip, ResponsiveContainer, PieChart, Pie, Cell, Legend
} from 'recharts';

interface UsageData {
  weekly:  { claude: number; openai: number; total: number };
  monthly: { claude: number; openai: number; total: number };
  dailyChart: { day: string; claude: number; openai: number }[];
  byFeature:  { feature: string; provider: string; total: number; calls: number }[];
}

interface Stats {
  totalRevenue: number;
  totalOrders: number;
  estimatedProfit: number;
  stores: { name: string; domain: string; orders: number; revenue: number }[];
  revenueByDay: { date: string; revenue: number }[];
  recentOrders: {
    id: string; store: string; customer: string;
    amount: number; status: string; fulfillment: string; date: string;
  }[];
}

const COLORS = ['#7c6af7', '#5b9af5', '#34d399', '#fbbf24', '#f87171'];

function StatCard({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div style={{
      background: 'var(--surface)',
      border: '1px solid var(--border)',
      borderRadius: 12,
      padding: '20px 24px',
    }}>
      <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 8 }}>{label}</div>
      <div style={{ fontSize: 28, fontWeight: 700 }}>{value}</div>
      {sub && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>{sub}</div>}
    </div>
  );
}

const FEATURE_LABELS: Record<string, string> = {
  'ad-analyze':           'Ad Analysis',
  'ad-storyboard':        'Ad Storyboard',
  'ad-actor-suggest':     'Actor Suggestion',
  'ad-images-estimated':  'GPT Images (not spent yet)',
};

export default function DashboardPage() {
  const [stats, setStats] = useState<Stats | null>(null);
  const [days, setDays] = useState(30);
  const [loading, setLoading] = useState(true);
  const [usage, setUsage] = useState<UsageData | null>(null);

  useEffect(() => {
    setLoading(true);
    Promise.all([
      fetch(`/api/shopify/stats?days=${days}`).then(r => r.json()),
      fetch('/api/usage').then(r => r.json()),
    ]).then(([s, u]) => {
      setStats(s);
      setUsage(u);
      setLoading(false);
    }).catch(() => setLoading(false));
  }, [days]);

  const fmt = (n: number) => `$${n.toLocaleString('en', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 28 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: 0 }}>Dashboard</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: 14, margin: '4px 0 0' }}>Overview of all your Shopify stores</p>
        </div>
        <select
          value={days}
          onChange={e => setDays(Number(e.target.value))}
          style={{
            background: 'var(--surface)', border: '1px solid var(--border)',
            color: 'var(--text)', borderRadius: 8, padding: '8px 12px', fontSize: 13,
          }}
        >
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
      </div>

      {loading ? (
        <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 80 }}>Loading stats...</div>
      ) : !stats ? (
        <div style={{ color: 'var(--danger)', textAlign: 'center', padding: 80 }}>Failed to load stats</div>
      ) : (
        <>
          {/* Stat tiles */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 16, marginBottom: 28 }}>
            <StatCard label="Total Revenue" value={fmt(stats.totalRevenue)} sub={`Last ${days} days`} />
            <StatCard label="Total Orders" value={stats.totalOrders.toString()} sub={`Last ${days} days`} />
            <StatCard label="Est. Profit (30%)" value={fmt(stats.estimatedProfit)} sub="Estimated margin" />
          </div>

          {/* Charts row */}
          <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 16, marginBottom: 28 }}>
            {/* Revenue line chart */}
            <div style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: 12,
              padding: '20px 24px',
            }}>
              <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 20 }}>Revenue Over Time</div>
              <ResponsiveContainer width="100%" height={220}>
                <LineChart data={stats.revenueByDay}>
                  <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                  <XAxis
                    dataKey="date"
                    tick={{ fill: 'var(--text-muted)', fontSize: 11 }}
                    tickFormatter={d => d.slice(5)}
                  />
                  <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 11 }} tickFormatter={v => `$${v}`} />
                  <Tooltip
                    contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 8 }}
                    formatter={(v) => [`$${Number(v).toFixed(2)}`, 'Revenue']}
                  />
                  <Line type="monotone" dataKey="revenue" stroke="#7c6af7" strokeWidth={2} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            </div>

            {/* Store pie chart */}
            <div style={{
              background: 'var(--surface)',
              border: '1px solid var(--border)',
              borderRadius: 12,
              padding: '20px 24px',
            }}>
              <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 20 }}>Revenue by Store</div>
              {stats.stores.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', textAlign: 'center', paddingTop: 60 }}>
                  No stores connected yet.<br />Add one in Settings.
                </div>
              ) : (
                <ResponsiveContainer width="100%" height={220}>
                  <PieChart>
                    <Pie data={stats.stores} dataKey="revenue" nameKey="name" cx="50%" cy="50%" outerRadius={80}>
                      {stats.stores.map((_, i) => <Cell key={i} fill={COLORS[i % COLORS.length]} />)}
                    </Pie>
                    <Tooltip formatter={(v) => `$${Number(v).toFixed(2)}`} contentStyle={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 8 }} />
                    <Legend wrapperStyle={{ fontSize: 12, color: 'var(--text-muted)' }} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </div>
          </div>

          {/* Store cards */}
          {stats.stores.length > 0 && (
            <div style={{ marginBottom: 28 }}>
              <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>Connected Stores</div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 12 }}>
                {stats.stores.map(store => (
                  <div key={store.domain} style={{
                    background: 'var(--surface)',
                    border: '1px solid var(--border)',
                    borderRadius: 10,
                    padding: '16px 18px',
                  }}>
                    <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>{store.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>{store.domain}</div>
                    <div style={{ display: 'flex', gap: 16 }}>
                      <div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Revenue</div>
                        <div style={{ fontWeight: 600, color: 'var(--success)' }}>${store.revenue.toFixed(0)}</div>
                      </div>
                      <div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Orders</div>
                        <div style={{ fontWeight: 600 }}>{store.orders}</div>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {/* AI Spend Section */}
          {usage && (
            <div style={{ marginBottom: 28 }}>
              <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 12 }}>AI API Spend</div>

              {/* Spend tiles */}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12, marginBottom: 16 }}>
                {[
                  { label: 'This Week — Claude',  value: `$${(usage.weekly.claude).toFixed(4)}`,  sub: 'last 7 days' },
                  { label: 'This Week — GPT',     value: `$${(usage.weekly.openai).toFixed(4)}`,  sub: 'estimated' },
                  { label: 'This Month — Claude', value: `$${(usage.monthly.claude).toFixed(4)}`, sub: 'last 30 days' },
                  { label: 'This Month — GPT',    value: `$${(usage.monthly.openai).toFixed(4)}`, sub: 'estimated' },
                ].map(tile => (
                  <div key={tile.label} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: '18px 20px' }}>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>{tile.label}</div>
                    <div style={{ fontSize: 22, fontWeight: 700 }}>{tile.value}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{tile.sub}</div>
                  </div>
                ))}
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 16 }}>
                {/* Daily spend chart */}
                <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: '20px 24px' }}>
                  <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 16 }}>Daily Spend (Last 30 Days)</div>
                  {usage.dailyChart.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)', fontSize: 13 }}>
                      No API usage yet. Generate your first ad video to start tracking.
                    </div>
                  ) : (
                    <ResponsiveContainer width="100%" height={180}>
                      <BarChart data={usage.dailyChart} barSize={10}>
                        <CartesianGrid strokeDasharray="3 3" stroke="var(--border)" />
                        <XAxis dataKey="day" tick={{ fill: 'var(--text-muted)', fontSize: 10 }} tickFormatter={d => d.slice(5)} />
                        <YAxis tick={{ fill: 'var(--text-muted)', fontSize: 10 }} tickFormatter={v => `$${v.toFixed(3)}`} width={56} />
                        <Tooltip
                          contentStyle={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 8, fontSize: 12 }}
                          formatter={(v: number, name: string) => [`$${v.toFixed(4)}`, name === 'claude' ? 'Claude' : 'GPT (est.)']}
                        />
                        <Bar dataKey="claude" fill="#7c6af7" stackId="a" radius={[0,0,0,0]} />
                        <Bar dataKey="openai" fill="#34d399" stackId="a" radius={[3,3,0,0]} />
                      </BarChart>
                    </ResponsiveContainer>
                  )}
                  <div style={{ display: 'flex', gap: 16, marginTop: 10 }}>
                    {[{ color: '#7c6af7', label: 'Claude' }, { color: '#34d399', label: 'GPT Images (est.)' }].map(l => (
                      <div key={l.label} style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 11, color: 'var(--text-muted)' }}>
                        <div style={{ width: 10, height: 10, borderRadius: 2, background: l.color }} />
                        {l.label}
                      </div>
                    ))}
                  </div>
                </div>

                {/* Per-feature breakdown */}
                <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: '20px 24px' }}>
                  <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 16 }}>By Feature (This Month)</div>
                  {usage.byFeature.length === 0 ? (
                    <div style={{ textAlign: 'center', padding: '40px 0', color: 'var(--text-muted)', fontSize: 13 }}>No usage yet.</div>
                  ) : (
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
                      {usage.byFeature.map((f, i) => (
                        <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                          <div>
                            <div style={{ fontSize: 13, fontWeight: 500 }}>{FEATURE_LABELS[f.feature] ?? f.feature}</div>
                            <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{f.calls} calls · {f.provider}</div>
                          </div>
                          <div style={{ fontSize: 13, fontWeight: 600 }}>${f.total.toFixed(4)}</div>
                        </div>
                      ))}
                    </div>
                  )}
                  <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between', marginBottom: 4 }}>
                      <div style={{ fontSize: 13, fontWeight: 600, color: 'var(--text-muted)' }}>Claude (actual)</div>
                      <div style={{ fontSize: 15, fontWeight: 700 }}>${usage.monthly.claude.toFixed(4)}</div>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>GPT images (if generated)</div>
                      <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>${usage.monthly.openai.toFixed(4)}</div>
                    </div>
                  </div>
                </div>
              </div>
            </div>
          )}

          {/* Recent orders table */}
          <div style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 12,
            overflow: 'hidden',
          }}>
            <div style={{ padding: '20px 24px', borderBottom: '1px solid var(--border)', fontSize: 15, fontWeight: 600 }}>
              Recent Orders
            </div>
            {stats.recentOrders.length === 0 ? (
              <div style={{ padding: 40, textAlign: 'center', color: 'var(--text-muted)' }}>
                No orders found. Connect a Shopify store in Settings.
              </div>
            ) : (
              <table style={{ width: '100%', borderCollapse: 'collapse' }}>
                <thead>
                  <tr style={{ borderBottom: '1px solid var(--border)' }}>
                    {['Order', 'Store', 'Customer', 'Amount', 'Status', 'Date'].map(h => (
                      <th key={h} style={{ padding: '12px 24px', textAlign: 'left', fontSize: 12, color: 'var(--text-muted)', fontWeight: 500 }}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {stats.recentOrders.map((order, i) => (
                    <tr key={i} style={{ borderBottom: '1px solid var(--border)' }}>
                      <td style={{ padding: '14px 24px', fontSize: 13, fontWeight: 500 }}>{order.id}</td>
                      <td style={{ padding: '14px 24px', fontSize: 13, color: 'var(--text-muted)' }}>{order.store}</td>
                      <td style={{ padding: '14px 24px', fontSize: 13 }}>{order.customer}</td>
                      <td style={{ padding: '14px 24px', fontSize: 13, fontWeight: 600, color: 'var(--success)' }}>${order.amount.toFixed(2)}</td>
                      <td style={{ padding: '14px 24px' }}>
                        <span style={{
                          fontSize: 11, fontWeight: 600, padding: '3px 8px', borderRadius: 99,
                          background: order.status === 'paid' ? 'rgba(52,211,153,0.15)' : 'rgba(251,191,36,0.15)',
                          color: order.status === 'paid' ? 'var(--success)' : 'var(--warning)',
                        }}>{order.status}</span>
                      </td>
                      <td style={{ padding: '14px 24px', fontSize: 12, color: 'var(--text-muted)' }}>
                        {new Date(order.date).toLocaleDateString()}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </>
      )}
    </div>
  );
}
