'use client';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';

type DatePreset = 'today' | 'last_7d' | 'last_30d';

interface Campaign {
  id: string;
  name: string;
  status: string;
  daily_budget: string | null;
  spend: string;
  impressions: number;
  clicks: number;
  ctr: string;
  cpc: string;
  frequency: string;
  reach: number;
  roas: string;
  purchases: number;
}

interface AdSetTargeting {
  countries: string[];
  age_min?: number;
  age_max?: number;
  interests: string[];
}

interface AdSet {
  id: string;
  name: string;
  status: string;
  daily_budget: string | null;
  spend: string;
  impressions: number;
  clicks: number;
  ctr: string;
  cpc: string;
  frequency: string;
  reach: number;
  roas: string;
  purchases: number;
  targeting: AdSetTargeting | null;
}

interface Alert {
  id: number;
  type: string;
  level: string;
  campaign_id: string | null;
  message: string;
  created_at: string;
}

interface Analysis {
  account_health: 'good' | 'warning' | 'critical';
  health_reason: string;
  best_performer: { name: string; reason: string };
  worst_performer: { name: string; action: string };
  audience_suggestion: string;
  test_idea: string;
}

const DATE_LABELS: Record<DatePreset, string> = {
  today: 'Today',
  last_7d: 'Last 7 Days',
  last_30d: 'Last 30 Days',
};

const ALERT_TYPE_LABELS: Record<string, string> = {
  roas_floor: 'ROAS Floor',
  creative_fatigue: 'Creative Fatigue',
  budget_pacing: 'Budget Pacing',
  zero_delivery: 'Zero Delivery',
};

export default function AdManagerPage() {
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [datePreset, setDatePreset] = useState<DatePreset>('last_7d');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [toggling, setToggling] = useState<Record<string, boolean>>({});

  // Ad sets
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [adsets, setAdsets] = useState<Record<string, AdSet[]>>({});
  const [adsetsLoading, setAdsetsLoading] = useState<Record<string, boolean>>({});
  const [adsetsError, setAdsetsError] = useState<Record<string, string>>({});

  // Alerts
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [alertsLoading, setAlertsLoading] = useState(false);
  const [resolving, setResolving] = useState<Record<number, boolean>>({});
  const [rulesRunning, setRulesRunning] = useState(false);
  const [rulesResult, setRulesResult] = useState<string>('');

  // AI Analysis
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState('');
  const [aiExpanded, setAiExpanded] = useState(true);

  const loadCampaigns = useCallback(async (preset: DatePreset) => {
    setLoading(true);
    setError('');
    setExpanded(new Set());
    setAdsets({});
    try {
      const res = await fetch(`/api/meta/campaigns?date_preset=${preset}`);
      const data = await res.json();
      if (!res.ok) {
        setError(data.error || 'Failed to load campaigns');
        setCampaigns([]);
      } else {
        setCampaigns(data.campaigns || []);
      }
    } catch {
      setError('Network error — could not reach the server');
    }
    setLoading(false);
  }, []);

  const loadAlerts = useCallback(async () => {
    setAlertsLoading(true);
    try {
      const res = await fetch('/api/meta/alerts');
      const data = await res.json();
      if (res.ok) setAlerts(data.alerts ?? []);
    } catch { /* silent */ }
    setAlertsLoading(false);
  }, []);

  useEffect(() => { loadCampaigns(datePreset); }, [datePreset, loadCampaigns]);
  useEffect(() => { loadAlerts(); }, [loadAlerts]);

  async function toggleCampaign(campaign: Campaign) {
    const newStatus = campaign.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    setToggling(prev => ({ ...prev, [campaign.id]: true }));
    try {
      const res = await fetch(`/api/meta/campaigns/${campaign.id}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      if (res.ok) {
        setCampaigns(prev =>
          prev.map(c => c.id === campaign.id ? { ...c, status: newStatus } : c),
        );
      }
    } finally {
      setToggling(prev => ({ ...prev, [campaign.id]: false }));
    }
  }

  async function toggleAdSet(adset: AdSet, campaignId: string) {
    const newStatus = adset.status === 'ACTIVE' ? 'PAUSED' : 'ACTIVE';
    setToggling(prev => ({ ...prev, [adset.id]: true }));
    try {
      const res = await fetch(`/api/meta/campaigns/${adset.id}/toggle`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status: newStatus }),
      });
      if (res.ok) {
        setAdsets(prev => ({
          ...prev,
          [campaignId]: (prev[campaignId] ?? []).map(a =>
            a.id === adset.id ? { ...a, status: newStatus } : a,
          ),
        }));
      }
    } finally {
      setToggling(prev => ({ ...prev, [adset.id]: false }));
    }
  }

  async function toggleExpanded(campaignId: string) {
    const next = new Set(expanded);
    if (next.has(campaignId)) { next.delete(campaignId); setExpanded(next); return; }
    next.add(campaignId);
    setExpanded(next);
    if (adsets[campaignId]) return;
    setAdsetsLoading(prev => ({ ...prev, [campaignId]: true }));
    setAdsetsError(prev => ({ ...prev, [campaignId]: '' }));
    try {
      const res = await fetch(`/api/meta/campaigns/${campaignId}/adsets?date_preset=${datePreset}`);
      const data = await res.json();
      if (!res.ok) {
        setAdsetsError(prev => ({ ...prev, [campaignId]: data.error || 'Failed to load ad sets' }));
      } else {
        setAdsets(prev => ({ ...prev, [campaignId]: data.adsets ?? [] }));
      }
    } catch {
      setAdsetsError(prev => ({ ...prev, [campaignId]: 'Network error' }));
    }
    setAdsetsLoading(prev => ({ ...prev, [campaignId]: false }));
  }

  async function resolveAlert(id: number) {
    setResolving(prev => ({ ...prev, [id]: true }));
    try {
      await fetch(`/api/meta/alerts/${id}/resolve`, { method: 'POST' });
      setAlerts(prev => prev.filter(a => a.id !== id));
    } finally {
      setResolving(prev => ({ ...prev, [id]: false }));
    }
  }

  async function runRules() {
    setRulesRunning(true);
    setRulesResult('');
    try {
      const res = await fetch('/api/meta/rules/run', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setRulesResult(`Checked ${data.campaigns_checked} campaigns — ${data.created} new alert${data.created !== 1 ? 's' : ''} created.`);
        await loadAlerts();
      } else {
        setRulesResult(data.error || 'Rule check failed');
      }
    } catch {
      setRulesResult('Network error');
    }
    setRulesRunning(false);
  }

  async function runAnalysis() {
    setAnalyzing(true);
    setAnalysisError('');
    setAnalysis(null);
    try {
      const res = await fetch('/api/meta/analyze', { method: 'POST' });
      const data = await res.json();
      if (res.ok) {
        setAnalysis(data.analysis);
        setAiExpanded(true);
      } else {
        setAnalysisError(data.error || 'Analysis failed');
      }
    } catch {
      setAnalysisError('Network error');
    }
    setAnalyzing(false);
  }

  const totalSpend = campaigns.reduce((s, c) => s + parseFloat(c.spend), 0);
  const activeCount = campaigns.filter(c => c.status === 'ACTIVE').length;
  const totalPurchases = campaigns.reduce((s, c) => s + c.purchases, 0);
  const spendingCampaigns = campaigns.filter(c => parseFloat(c.spend) > 0).length;
  const avgROAS = spendingCampaigns > 0
    ? campaigns.reduce((s, c) => s + parseFloat(c.roas), 0) / spendingCampaigns
    : 0;

  const isNotConfigured = !loading && error?.includes('not configured');

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 28 }}>
        <div>
          <h1 style={{ fontSize: 22, fontWeight: 700, margin: '0 0 4px' }}>Ad Manager</h1>
          <p style={{ color: 'var(--text-muted)', fontSize: 14, margin: 0 }}>
            Facebook & Instagram campaigns
          </p>
        </div>
        <div style={{ display: 'flex', gap: 6, alignItems: 'center' }}>
          <Link href="/ad-manager/create" style={{ padding: '8px 16px', borderRadius: 8, fontSize: 13, fontWeight: 600, border: 'none', background: 'var(--accent)', color: '#fff', textDecoration: 'none', display: 'flex', alignItems: 'center', gap: 6 }}>
            + New Campaign
          </Link>
          {(['today', 'last_7d', 'last_30d'] as DatePreset[]).map(p => (
            <button
              key={p}
              onClick={() => setDatePreset(p)}
              style={{
                padding: '7px 14px', borderRadius: 8, fontSize: 12, fontWeight: 500,
                border: '1px solid', cursor: 'pointer',
                background: datePreset === p ? 'rgba(124,106,247,0.12)' : 'var(--surface)',
                color: datePreset === p ? 'var(--accent)' : 'var(--text-muted)',
                borderColor: datePreset === p ? 'var(--accent)' : 'var(--border)',
              }}
            >
              {DATE_LABELS[p]}
            </button>
          ))}
          <button
            onClick={() => loadCampaigns(datePreset)}
            disabled={loading}
            style={{
              padding: '7px 14px', borderRadius: 8, fontSize: 12, fontWeight: 500,
              border: '1px solid var(--border)', cursor: 'pointer',
              background: 'var(--surface)', color: 'var(--text-muted)',
              opacity: loading ? 0.5 : 1,
            }}
          >
            {loading ? '...' : 'Refresh'}
          </button>
        </div>
      </div>

      {/* Stat tiles */}
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, marginBottom: 24 }}>
        <StatTile label="Total Spend" value={`$${totalSpend.toFixed(2)}`} sub={DATE_LABELS[datePreset]} color="var(--accent)" />
        <StatTile label="Active Campaigns" value={String(activeCount)} sub={`of ${campaigns.length} total`} color="var(--success)" />
        <StatTile
          label="Avg ROAS"
          value={avgROAS === 0 ? '—' : `${avgROAS.toFixed(2)}x`}
          sub="Return on ad spend"
          color={avgROAS >= 2 ? 'var(--success)' : avgROAS >= 1 ? 'var(--warning)' : avgROAS === 0 ? 'var(--text-muted)' : 'var(--danger)'}
        />
        <StatTile
          label="Purchases"
          value={String(totalPurchases)}
          sub={DATE_LABELS[datePreset]}
          color={totalPurchases > 0 ? 'var(--success)' : 'var(--text-muted)'}
        />
      </div>

      {/* AI Insights card */}
      <div style={{
        marginBottom: 20, background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 12, overflow: 'hidden',
      }}>
        <div style={{
          padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          background: 'rgba(124,106,247,0.04)', borderBottom: aiExpanded ? '1px solid var(--border)' : 'none',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 16 }}>◉</span>
            <span style={{ fontWeight: 600, fontSize: 14 }}>AI Insights</span>
            {analysis && (
              <HealthBadge health={analysis.account_health} />
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {analysisError && (
              <span style={{ fontSize: 11, color: 'var(--danger)' }}>{analysisError}</span>
            )}
            <button
              onClick={runAnalysis}
              disabled={analyzing}
              style={{
                padding: '6px 14px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                border: '1px solid rgba(124,106,247,0.3)', cursor: analyzing ? 'not-allowed' : 'pointer',
                background: 'rgba(124,106,247,0.1)', color: 'var(--accent)',
                opacity: analyzing ? 0.6 : 1,
              }}
            >
              {analyzing ? 'Analyzing...' : analysis ? 'Re-run Analysis' : 'Run Analysis'}
            </button>
            <button
              onClick={() => setAiExpanded(x => !x)}
              style={{
                padding: '6px 10px', borderRadius: 8, fontSize: 12,
                border: '1px solid var(--border)', cursor: 'pointer',
                background: 'var(--surface-2)', color: 'var(--text-muted)',
              }}
            >
              {aiExpanded ? '▲' : '▼'}
            </button>
          </div>
        </div>

        {aiExpanded && (
          <div style={{ padding: '20px' }}>
            {!analysis && !analyzing && !analysisError && (
              <div style={{ color: 'var(--text-muted)', fontSize: 13, textAlign: 'center', padding: '12px 0' }}>
                Click "Run Analysis" to get Claude-powered insights on your campaigns.
              </div>
            )}
            {analyzing && (
              <div style={{ color: 'var(--text-muted)', fontSize: 13, textAlign: 'center', padding: '12px 0' }}>
                Analyzing your campaigns with Claude...
              </div>
            )}
            {analysis && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <InsightCard icon="◆" label="Account Health" color="var(--accent)">
                  <div style={{ fontSize: 13 }}>{analysis.health_reason}</div>
                </InsightCard>
                <InsightCard icon="▲" label="Best Performer" color="var(--success)">
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>{analysis.best_performer.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{analysis.best_performer.reason}</div>
                </InsightCard>
                <InsightCard icon="▼" label="Worst Performer" color="var(--danger)">
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>{analysis.worst_performer.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{analysis.worst_performer.action}</div>
                </InsightCard>
                <InsightCard icon="◈" label="Audience Suggestion" color="var(--warning)">
                  <div style={{ fontSize: 13 }}>{analysis.audience_suggestion}</div>
                </InsightCard>
                <div style={{ gridColumn: '1 / -1' }}>
                  <InsightCard icon="◎" label="Test Next Week" color="var(--accent)">
                    <div style={{ fontSize: 13 }}>{analysis.test_idea}</div>
                  </InsightCard>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Alerts panel */}
      <div style={{
        marginBottom: 24, background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 12, overflow: 'hidden',
      }}>
        <div style={{
          padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          borderBottom: alerts.length > 0 ? '1px solid var(--border)' : 'none',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 16 }}>◐</span>
            <span style={{ fontWeight: 600, fontSize: 14 }}>Alerts</span>
            {alerts.length > 0 && (
              <span style={{
                background: 'var(--danger)', color: '#fff',
                borderRadius: 20, fontSize: 10, fontWeight: 700,
                padding: '1px 7px', lineHeight: 1.6,
              }}>
                {alerts.length}
              </span>
            )}
            {alertsLoading && (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Loading...</span>
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {rulesResult && (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{rulesResult}</span>
            )}
            <button
              onClick={runRules}
              disabled={rulesRunning}
              style={{
                padding: '6px 14px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                border: '1px solid var(--border)', cursor: rulesRunning ? 'not-allowed' : 'pointer',
                background: 'var(--surface-2)', color: 'var(--text-muted)',
                opacity: rulesRunning ? 0.6 : 1,
              }}
            >
              {rulesRunning ? 'Checking...' : 'Run Rule Check'}
            </button>
          </div>
        </div>

        {!alertsLoading && alerts.length === 0 && (
          <div style={{ padding: '16px 20px', fontSize: 13, color: 'var(--text-muted)' }}>
            No open alerts. Click "Run Rule Check" to evaluate your campaigns.
          </div>
        )}

        {alerts.length > 0 && (
          <div style={{ padding: '12px 16px', display: 'flex', flexDirection: 'column', gap: 8 }}>
            {alerts.map(alert => (
              <AlertRow
                key={alert.id}
                alert={alert}
                resolving={!!resolving[alert.id]}
                onResolve={() => resolveAlert(alert.id)}
              />
            ))}
          </div>
        )}
      </div>

      {/* Not configured */}
      {isNotConfigured && (
        <div style={{
          padding: '32px 24px', borderRadius: 12, textAlign: 'center',
          background: 'var(--surface)', border: '1px solid var(--border)',
        }}>
          <div style={{ fontSize: 32, marginBottom: 12 }}>◎</div>
          <div style={{ fontWeight: 600, fontSize: 15, marginBottom: 8 }}>Meta Ads not connected</div>
          <div style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 20 }}>
            Add your Ad Account ID and System User Token to start tracking campaigns.
          </div>
          <Link href="/settings" style={{
            display: 'inline-block', padding: '10px 24px', borderRadius: 8,
            background: 'linear-gradient(135deg, var(--accent), var(--accent-2))',
            color: '#fff', textDecoration: 'none', fontSize: 13, fontWeight: 600,
          }}>
            Go to Settings
          </Link>
        </div>
      )}

      {/* Other errors */}
      {!loading && error && !error.includes('not configured') && (
        <div style={{
          padding: '14px 18px', borderRadius: 10, marginBottom: 24,
          background: 'rgba(248,113,113,0.08)', border: '1px solid rgba(248,113,113,0.25)',
          color: 'var(--danger)', fontSize: 13,
        }}>
          {error}
        </div>
      )}

      {/* Loading skeletons */}
      {loading && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {[1, 2, 3].map(i => (
            <div key={i} style={{
              height: 180, borderRadius: 12,
              background: 'var(--surface)', border: '1px solid var(--border)', opacity: 0.4,
            }} />
          ))}
        </div>
      )}

      {/* Empty state */}
      {!loading && !error && campaigns.length === 0 && (
        <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-muted)', fontSize: 14 }}>
          No campaigns found for this period.
        </div>
      )}

      {/* Campaign list */}
      {!loading && campaigns.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {campaigns.map(campaign => (
            <CampaignCard
              key={campaign.id}
              campaign={campaign}
              toggling={!!toggling[campaign.id]}
              onToggle={() => toggleCampaign(campaign)}
              expanded={expanded.has(campaign.id)}
              onToggleExpand={() => toggleExpanded(campaign.id)}
              adsets={adsets[campaign.id] ?? null}
              adsetsLoading={!!adsetsLoading[campaign.id]}
              adsetsError={adsetsError[campaign.id] ?? ''}
              onToggleAdSet={(adset) => toggleAdSet(adset, campaign.id)}
              togglingAdSet={(id) => !!toggling[id]}
              campaignAlerts={alerts.filter(a => a.campaign_id === campaign.id)}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Sub-components ──────────────────────────────────────────────────────────

function StatTile({ label, value, sub, color }: {
  label: string; value: string; sub: string; color: string;
}) {
  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: '20px 24px' }}>
      <div style={{ fontSize: 11, color: 'var(--text-muted)', fontWeight: 500, marginBottom: 8, textTransform: 'uppercase', letterSpacing: '0.06em' }}>
        {label}
      </div>
      <div style={{ fontSize: 26, fontWeight: 700, color, marginBottom: 4, lineHeight: 1 }}>{value}</div>
      <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{sub}</div>
    </div>
  );
}

function HealthBadge({ health }: { health: 'good' | 'warning' | 'critical' }) {
  const map = {
    good: { bg: 'rgba(52,211,153,0.12)', color: 'var(--success)', border: 'rgba(52,211,153,0.3)', label: 'GOOD' },
    warning: { bg: 'rgba(251,191,36,0.12)', color: 'var(--warning)', border: 'rgba(251,191,36,0.3)', label: 'WARNING' },
    critical: { bg: 'rgba(248,113,113,0.12)', color: 'var(--danger)', border: 'rgba(248,113,113,0.3)', label: 'CRITICAL' },
  };
  const s = map[health];
  return (
    <span style={{
      padding: '2px 8px', borderRadius: 20, fontSize: 10, fontWeight: 700,
      background: s.bg, color: s.color, border: `1px solid ${s.border}`,
    }}>
      {s.label}
    </span>
  );
}

function InsightCard({ icon, label, color, children }: {
  icon: string; label: string; color: string; children: React.ReactNode;
}) {
  return (
    <div style={{
      background: 'var(--surface-2)', border: '1px solid var(--border)',
      borderRadius: 10, padding: '14px 16px',
    }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 8 }}>
        <span style={{ color, fontSize: 13 }}>{icon}</span>
        <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          {label}
        </span>
      </div>
      {children}
    </div>
  );
}

function AlertRow({ alert, resolving, onResolve }: {
  alert: Alert; resolving: boolean; onResolve: () => void;
}) {
  const isCritical = alert.level === 'critical';
  return (
    <div style={{
      display: 'flex', alignItems: 'flex-start', gap: 12,
      padding: '12px 14px', borderRadius: 8,
      background: isCritical ? 'rgba(248,113,113,0.06)' : 'rgba(251,191,36,0.06)',
      border: `1px solid ${isCritical ? 'rgba(248,113,113,0.2)' : 'rgba(251,191,36,0.2)'}`,
    }}>
      <div style={{
        flexShrink: 0, marginTop: 1, padding: '2px 7px', borderRadius: 20,
        fontSize: 9, fontWeight: 700,
        background: isCritical ? 'rgba(248,113,113,0.15)' : 'rgba(251,191,36,0.15)',
        color: isCritical ? 'var(--danger)' : 'var(--warning)',
        border: `1px solid ${isCritical ? 'rgba(248,113,113,0.3)' : 'rgba(251,191,36,0.3)'}`,
        whiteSpace: 'nowrap',
      }}>
        {isCritical ? 'CRITICAL' : 'WARNING'}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 3 }}>
          {ALERT_TYPE_LABELS[alert.type] ?? alert.type}
        </div>
        <div style={{ fontSize: 13 }}>{alert.message}</div>
      </div>
      <button
        onClick={onResolve}
        disabled={resolving}
        style={{
          flexShrink: 0, padding: '5px 12px', borderRadius: 8, fontSize: 11, fontWeight: 600,
          border: '1px solid var(--border)', cursor: resolving ? 'not-allowed' : 'pointer',
          background: 'var(--surface)', color: 'var(--text-muted)',
          opacity: resolving ? 0.6 : 1,
        }}
      >
        {resolving ? '...' : 'Resolve'}
      </button>
    </div>
  );
}

function CampaignCard({
  campaign, toggling, onToggle,
  expanded, onToggleExpand,
  adsets, adsetsLoading, adsetsError,
  onToggleAdSet, togglingAdSet,
  campaignAlerts,
}: {
  campaign: Campaign;
  toggling: boolean;
  onToggle: () => void;
  expanded: boolean;
  onToggleExpand: () => void;
  adsets: AdSet[] | null;
  adsetsLoading: boolean;
  adsetsError: string;
  onToggleAdSet: (adset: AdSet) => void;
  togglingAdSet: (id: string) => boolean;
  campaignAlerts: Alert[];
}) {
  const isActive = campaign.status === 'ACTIVE';
  const roas = parseFloat(campaign.roas);
  const freq = parseFloat(campaign.frequency);
  const roasColor = roas >= 2 ? 'var(--success)' : roas >= 1 ? 'var(--warning)' : roas === 0 ? 'var(--text-muted)' : 'var(--danger)';
  const freqWarning = freq > 3;
  const hasCritical = campaignAlerts.some(a => a.level === 'critical');
  const hasWarning = campaignAlerts.some(a => a.level === 'warning');

  return (
    <div style={{
      background: 'var(--surface)', border: '1px solid var(--border)',
      borderRadius: 12, overflow: 'hidden',
      borderLeftWidth: hasCritical ? 3 : isActive ? 3 : 1,
      borderLeftColor: hasCritical ? 'var(--danger)' : hasWarning ? 'var(--warning)' : isActive ? 'var(--success)' : 'var(--border)',
    }}>
      <div style={{ padding: 20 }}>
        {/* Top row */}
        <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
          <div style={{ flex: 1, minWidth: 0, marginRight: 12 }}>
            <div style={{
              fontWeight: 600, fontSize: 14, marginBottom: 6,
              whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis',
            }}>
              {campaign.name}
            </div>
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
              <StatusBadge active={isActive} />
              {campaign.daily_budget && (
                <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  ${campaign.daily_budget}/day
                </span>
              )}
              {campaignAlerts.length > 0 && (
                <span style={{
                  fontSize: 10, fontWeight: 600, padding: '1px 6px', borderRadius: 20,
                  background: hasCritical ? 'rgba(248,113,113,0.12)' : 'rgba(251,191,36,0.12)',
                  color: hasCritical ? 'var(--danger)' : 'var(--warning)',
                  border: `1px solid ${hasCritical ? 'rgba(248,113,113,0.3)' : 'rgba(251,191,36,0.3)'}`,
                }}>
                  {campaignAlerts.length} alert{campaignAlerts.length !== 1 ? 's' : ''}
                </span>
              )}
            </div>
          </div>
          <div style={{ display: 'flex', gap: 8, flexShrink: 0 }}>
            <button
              onClick={onToggleExpand}
              style={{
                padding: '6px 14px', borderRadius: 8, fontSize: 12, fontWeight: 500,
                border: '1px solid', cursor: 'pointer',
                background: expanded ? 'rgba(124,106,247,0.1)' : 'var(--surface-2)',
                color: expanded ? 'var(--accent)' : 'var(--text-muted)',
                borderColor: expanded ? 'rgba(124,106,247,0.3)' : 'var(--border)',
              }}
            >
              {expanded ? '▲ Ad Sets' : '▼ Ad Sets'}
            </button>
            <button
              onClick={onToggle}
              disabled={toggling}
              style={{
                padding: '6px 16px', borderRadius: 8, fontSize: 12, fontWeight: 600,
                border: '1px solid', cursor: toggling ? 'not-allowed' : 'pointer',
                opacity: toggling ? 0.6 : 1,
                background: isActive ? 'rgba(248,113,113,0.1)' : 'rgba(52,211,153,0.1)',
                color: isActive ? 'var(--danger)' : 'var(--success)',
                borderColor: isActive ? 'rgba(248,113,113,0.3)' : 'rgba(52,211,153,0.3)',
              }}
            >
              {toggling ? '...' : isActive ? 'Pause' : 'Resume'}
            </button>
          </div>
        </div>

        {/* Metrics */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 10 }}>
          <Metric label="Spend" value={`$${campaign.spend}`} />
          <Metric label="Impressions" value={campaign.impressions.toLocaleString()} />
          <Metric label="Clicks" value={campaign.clicks.toLocaleString()} />
          <Metric label="CTR" value={`${campaign.ctr}%`} />
          <Metric label="CPC" value={campaign.cpc === '0.00' ? '—' : `$${campaign.cpc}`} />
          <Metric label="ROAS" value={roas === 0 ? '—' : `${campaign.roas}x`} color={roasColor} />
        </div>

        {/* Frequency warning */}
        {freq > 0 && (
          <div style={{
            marginTop: 10, padding: '8px 12px', borderRadius: 8, fontSize: 12,
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            background: freqWarning ? 'rgba(248,113,113,0.06)' : 'var(--surface-2)',
            border: freqWarning ? '1px solid rgba(248,113,113,0.2)' : '1px solid var(--border)',
          }}>
            <span style={{ color: 'var(--text-muted)' }}>Frequency</span>
            <span style={{ fontWeight: 600, color: freqWarning ? 'var(--danger)' : 'var(--text)' }}>
              {campaign.frequency}
              {freqWarning && <span style={{ fontWeight: 400, marginLeft: 6, fontSize: 11 }}>creative fatigue risk</span>}
            </span>
          </div>
        )}

        {/* Purchases */}
        {campaign.purchases > 0 && (
          <div style={{
            marginTop: 8, padding: '8px 12px', borderRadius: 8, fontSize: 12,
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            background: 'rgba(52,211,153,0.06)', border: '1px solid rgba(52,211,153,0.15)',
          }}>
            <span style={{ color: 'var(--text-muted)' }}>Purchases</span>
            <span style={{ fontWeight: 700, color: 'var(--success)' }}>{campaign.purchases}</span>
          </div>
        )}
      </div>

      {/* Ad Sets panel */}
      {expanded && (
        <div style={{ borderTop: '1px solid var(--border)', background: 'rgba(0,0,0,0.02)' }}>
          {adsetsLoading && (
            <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              {[1, 2].map(i => (
                <div key={i} style={{ height: 90, borderRadius: 8, background: 'var(--surface)', border: '1px solid var(--border)', opacity: 0.5 }} />
              ))}
            </div>
          )}
          {!adsetsLoading && adsetsError && (
            <div style={{ padding: '16px 20px', color: 'var(--danger)', fontSize: 13 }}>{adsetsError}</div>
          )}
          {!adsetsLoading && !adsetsError && adsets !== null && adsets.length === 0 && (
            <div style={{ padding: '20px', color: 'var(--text-muted)', fontSize: 13 }}>No ad sets found.</div>
          )}
          {!adsetsLoading && !adsetsError && adsets !== null && adsets.length > 0 && (
            <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 2 }}>
                Ad Sets ({adsets.length})
              </div>
              {adsets.map(adset => (
                <AdSetRow
                  key={adset.id}
                  adset={adset}
                  toggling={togglingAdSet(adset.id)}
                  onToggle={() => onToggleAdSet(adset)}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

function AdSetRow({ adset, toggling, onToggle }: {
  adset: AdSet; toggling: boolean; onToggle: () => void;
}) {
  const isActive = adset.status === 'ACTIVE';
  const roas = parseFloat(adset.roas);
  const roasColor = roas >= 2 ? 'var(--success)' : roas >= 1 ? 'var(--warning)' : roas === 0 ? 'var(--text-muted)' : 'var(--danger)';

  return (
    <div style={{
      background: 'var(--surface)', border: '1px solid var(--border)',
      borderRadius: 10, padding: '14px 16px',
      borderLeftWidth: isActive ? 3 : 1,
      borderLeftColor: isActive ? 'var(--success)' : 'var(--border)',
    }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 12 }}>
        <div style={{ flex: 1, minWidth: 0, marginRight: 12 }}>
          <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 5, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
            {adset.name}
          </div>
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'center' }}>
            <StatusBadge active={isActive} />
            {adset.targeting?.countries && adset.targeting.countries.length > 0 && (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{adset.targeting.countries.join(', ')}</span>
            )}
            {adset.targeting?.age_min != null && (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>Age {adset.targeting.age_min}–{adset.targeting.age_max ?? '65+'}</span>
            )}
            {adset.daily_budget && (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>${adset.daily_budget}/day</span>
            )}
          </div>
        </div>
        <button
          onClick={onToggle}
          disabled={toggling}
          style={{
            padding: '5px 14px', borderRadius: 8, fontSize: 11, fontWeight: 600,
            border: '1px solid', cursor: toggling ? 'not-allowed' : 'pointer',
            opacity: toggling ? 0.6 : 1, flexShrink: 0,
            background: isActive ? 'rgba(248,113,113,0.1)' : 'rgba(52,211,153,0.1)',
            color: isActive ? 'var(--danger)' : 'var(--success)',
            borderColor: isActive ? 'rgba(248,113,113,0.3)' : 'rgba(52,211,153,0.3)',
          }}
        >
          {toggling ? '...' : isActive ? 'Pause' : 'Resume'}
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, 1fr)', gap: 8 }}>
        <Metric label="Spend" value={`$${adset.spend}`} />
        <Metric label="Impressions" value={adset.impressions.toLocaleString()} />
        <Metric label="Clicks" value={adset.clicks.toLocaleString()} />
        <Metric label="CTR" value={`${adset.ctr}%`} />
        <Metric label="CPC" value={adset.cpc === '0.00' ? '—' : `$${adset.cpc}`} />
        <Metric label="ROAS" value={roas === 0 ? '—' : `${adset.roas}x`} color={roasColor} />
      </div>
      {adset.targeting?.interests && adset.targeting.interests.length > 0 && (
        <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {adset.targeting.interests.slice(0, 6).map(interest => (
            <span key={interest} style={{
              padding: '2px 8px', borderRadius: 20, fontSize: 10, fontWeight: 500,
              background: 'rgba(124,106,247,0.08)', color: 'var(--accent)',
              border: '1px solid rgba(124,106,247,0.15)',
            }}>
              {interest}
            </span>
          ))}
          {adset.targeting.interests.length > 6 && (
            <span style={{ fontSize: 10, color: 'var(--text-muted)', alignSelf: 'center' }}>
              +{adset.targeting.interests.length - 6} more
            </span>
          )}
        </div>
      )}
    </div>
  );
}

function StatusBadge({ active }: { active: boolean }) {
  return (
    <span style={{
      display: 'inline-flex', alignItems: 'center', gap: 5,
      padding: '2px 8px', borderRadius: 20, fontSize: 10, fontWeight: 600,
      background: active ? 'rgba(52,211,153,0.12)' : 'rgba(156,163,175,0.1)',
      color: active ? 'var(--success)' : 'var(--text-muted)',
      border: `1px solid ${active ? 'rgba(52,211,153,0.25)' : 'rgba(156,163,175,0.15)'}`,
    }}>
      <span style={{ width: 5, height: 5, borderRadius: '50%', background: active ? 'var(--success)' : 'var(--text-muted)', display: 'inline-block' }} />
      {active ? 'ACTIVE' : 'PAUSED'}
    </span>
  );
}

function Metric({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px' }}>
      <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 4, fontWeight: 500 }}>{label}</div>
      <div style={{ fontSize: 15, fontWeight: 700, color: color || 'var(--text)' }}>{value}</div>
    </div>
  );
}
