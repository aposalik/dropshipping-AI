'use client';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useTranslation, StaticText } from '@/lib/i18n';
import TopBar from '@/components/TopBar';
import RecommendationCenter from '@/components/ad-manager/RecommendationCenter';
import SafeActionModal, { type ConfirmedSafeActionRequest, type SafeActionTarget } from '@/components/ad-manager/SafeActionModal';
import SafeActionCenter from '@/components/ad-manager/SafeActionCenter';
import AutoOptimizerCenter from '@/components/ad-manager/AutoOptimizerCenter';
import SetupHelpModal, { useSetupHelpAutoOpen } from '@/components/ad-manager/SetupHelpModal';
import AccountSwitcher from '@/components/ad-manager/AccountSwitcher';
import OverviewPanel from '@/components/ad-manager/OverviewPanel';
import MapPanel from '@/components/ad-manager/MapPanel';

type PageTab = 'overview' | 'map' | 'campaigns' | 'creative' | 'funnel' | 'optimizer' | 'recommendations' | 'alerts' | 'tracking';

const TAB_ORDER: { id: PageTab; label: string; emoji: string }[] = [
  { id: 'overview',        label: 'Overview',        emoji: '🏠' },
  { id: 'map',             label: 'Map',             emoji: '🗺️' },
  { id: 'campaigns',       label: 'Campaigns',       emoji: '📊' },
  { id: 'creative',        label: 'Creative Matrix', emoji: '🎨' },
  { id: 'funnel',          label: 'Funnel',          emoji: '🔄' },
  { id: 'optimizer',       label: 'Auto Optimizer',  emoji: '🤖' },
  { id: 'recommendations', label: 'Recommendations', emoji: '💡' },
  { id: 'alerts',          label: 'Alerts',          emoji: '🚨' },
  { id: 'tracking',        label: 'Tracking Health', emoji: '🩺' },
];

type DatePreset = 'today' | 'last_7d' | 'last_30d';

interface PerformanceMetrics {
  spend: string;
  impressions: number;
  reach: number;
  clicks: number;
  link_clicks: number;
  outbound_clicks: number;
  ctr: string;
  outbound_ctr: string;
  cpc: string;
  cpm: string;
  frequency: string;
  landing_page_views: number;
  add_to_cart: number;
  initiate_checkout: number;
  purchases: number;
  purchase_value: string;
  cpa: string;
  roas: string;
  aov: string;
}

interface CampaignEconomics {
  status: 'NOT_LINKED' | 'COST_DATA_INCOMPLETE' | 'ATTRIBUTION_INCOMPLETE' | 'READY';
  safe_to_scale: boolean;
  tracking_health?: TrackingHealthStatus;
  reasons: string[];
  mapping: {
    store_id: number; product_id: string; variant_id: string; product_title: string;
  } | null;
  projected: {
    complete: boolean; missing_fields: string[]; expected_net_revenue: number | null;
    contribution_before_ads: number | null; break_even_cpa: number | null;
    target_cpa: number | null; break_even_roas: number | null; target_roas: number | null;
  } | null;
  shopify: {
    attributed_orders: number; attributed_units: number; gross_revenue: number;
    discounts: number; refunds: number; net_revenue: number; unattributed_product_orders: number;
  };
  meta: { purchases: number; purchase_value: number; spend: number };
  reconciliation: { purchase_difference: number; revenue_difference: number; purchase_match_rate: number | null };
  actual: {
    product_and_fulfillment_cost: number | null; payment_cost: number | null;
    refund_reserve: number | null; contribution_before_ads: number | null;
    contribution_profit: number | null; margin_percent: number | null;
    actual_cpa: number | null; actual_roas: number | null;
  };
}

interface Campaign extends PerformanceMetrics {
  id: string;
  name: string;
  status: string;
  daily_budget: string | null;
  economics: CampaignEconomics;
}

interface ShopifyEconomicsProduct {
  shopifyId: number;
  storeId: number;
  title: string;
  storeName: string;
  storeDomain: string;
  price: string;
  status: string;
}

interface EconomicsProfile {
  store_id: number;
  product_id: string;
  variant_id: string;
  product_title: string;
  currency: string;
  selling_price: number;
  supplier_cost: number;
  inbound_freight: number;
  prep_receiving: number;
  pick_pack: number;
  outbound_shipping: number;
  payment_fee_percent: number;
  payment_fee_fixed: number;
  refund_reserve_percent: number;
  average_discount_percent: number;
  other_variable_cost: number;
  target_profit_margin_percent: number;
}

interface AdSetTargeting {
  countries: string[];
  age_min?: number;
  age_max?: number;
  interests: string[];
}

interface AdSet extends PerformanceMetrics {
  id: string;
  campaign_id: string | null;
  name: string;
  status: string;
  daily_budget: string | null;
  targeting: AdSetTargeting | null;
}

interface Ad extends PerformanceMetrics {
  id: string;
  campaign_id: string | null;
  adset_id: string | null;
  name: string;
  status: string;
  effective_status: string;
  creative: {
    id: string;
    name: string;
    thumbnail_url: string;
    destination_url: string;
    message: string;
  } | null;
}

interface Alert {
  id: number;
  type: string;
  level: string;
  campaign_id: string | null;
  message: string;
  created_at: string;
}

type TrackingHealthStatus = 'HEALTHY' | 'WARNING' | 'CRITICAL' | 'NOT_ENOUGH_DATA';
interface TrackingHealthSnapshot {
  status: TrackingHealthStatus;
  scalingEligible: boolean;
  reasons: string[];
  checks: Array<{ key: string; status: TrackingHealthStatus; explanation: string; observable: boolean }>;
  periodStart: string;
  periodEnd: string;
  checkedAt: string;
  sourceCollectedAt: string;
  freshnessHours: number;
  totals: { purchases: number; purchaseValue: number; shopifyOrders: number; shopifyNetRevenue: number };
}

type FunnelDiagnosisName =
  | 'NOT_ENOUGH_DATA' | 'TRACKING_PROBLEM' | 'CREATIVE_PROBLEM'
  | 'TRAFFIC_OR_SITE_HANDOFF_PROBLEM' | 'PRODUCT_PAGE_OR_OFFER_PROBLEM'
  | 'CHECKOUT_PROBLEM' | 'ECONOMICS_PROBLEM' | 'NO_CLEAR_BOTTLENECK' | 'HEALTHY_FUNNEL';
interface FunnelDiagnosisResult {
  scope: { level: 'account' | 'campaign'; id: string; name: string };
  primaryDiagnosis: FunnelDiagnosisName;
  severity: 'INFO' | 'WARNING' | 'CRITICAL';
  confidence: 'LOW' | 'MEDIUM' | 'HIGH';
  evidence: Array<{
    key: string; label: string; value: number | string | null; unit: string;
    numerator?: number; denominator?: number; minimumSample?: number;
    badBelow?: number; healthyAtOrAbove?: number; sampleSufficient: boolean;
    interpretation: 'HEALTHY' | 'PROBLEM' | 'INCONCLUSIVE' | 'PREREQUISITE';
  }>;
  reasons: string[];
  recommendations: string[];
  evaluatedAt: string;
  period: { preset: DatePreset; start: string; end: string; sourceCollectedAt: string };
  freshness: { hours: number; stale: boolean };
  automationPolicy: { mode: 'ADVICE_ONLY'; actionTaken: false };
}

type CreativeEvidenceState = 'NOT_ENOUGH_DATA' | 'UNLABELED' | 'COLLECTING_DATA' | 'NOT_COMPARABLE' | 'COMPARABLE' | 'LEADING_SIGNAL' | 'LAGGING_SIGNAL' | 'INCONCLUSIVE';
interface CreativeLabel {
  accountId: string; adId: string; creativeId: string | null; originalAdName: string; currentAdName: string;
  angle: string; hook: string; concept: string; format: string; creatorType: string; cta: string; offer: string;
  notes?: string; productIdentity?: string; testGroup?: string; createdAt: string; updatedAt: string;
}
interface CreativeMatrixItem {
  adId: string; creativeId: string | null; adName: string; campaignId: string; campaignName: string;
  label: CreativeLabel | null; metrics: { spend: number; impressions: number; clicks: number; landingPageViews: number; addToCart: number; initiateCheckout: number; purchases: number; purchaseValue: number; outboundCtr: number | null; cpa: number | null; roas: number | null; frequency: number | null };
  state: CreativeEvidenceState; confidence: 'NONE' | 'LOW' | 'MEDIUM'; reasons: string[];
  evidence: { metric: string; value: number; comparatorValue: number; comparatorAdName: string; relativeDifference: number; explanation: string } | null;
  diagnosisAnnotation: string | null;
}
interface CreativeMatrix {
  state: CreativeEvidenceState; trackingStatus: TrackingHealthStatus; trackingNote: string;
  coverage: { total: number; labeled: number; unlabeled: number };
  cells: Array<{ id: string; basis: 'DECLARED_TEST_GROUP' | 'CAMPAIGN_PRODUCT'; name: string; state: CreativeEvidenceState; confidence: 'NONE' | 'LOW' | 'MEDIUM'; comparable: boolean; comparisonMode: 'CONVERSION' | 'UPPER_FUNNEL' | 'NONE'; confounders: string[]; items: CreativeMatrixItem[] }>;
  ungrouped: CreativeMatrixItem[]; evaluatedAt: string; phaseBoundary: string;
  automationPolicy: { mode: 'ADVICE_ONLY'; actionTaken: false };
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
  const { tx } = useTranslation();
  const { t } = useTranslation();
  const [campaigns, setCampaigns] = useState<Campaign[]>([]);
  const [datePreset, setDatePreset] = useState<DatePreset>('last_7d');
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [syncing, setSyncing] = useState(false);
  const [syncResult, setSyncResult] = useState('');
  const [trackingHealth, setTrackingHealth] = useState<TrackingHealthSnapshot | null>(null);
  const [accountDiagnosis, setAccountDiagnosis] = useState<FunnelDiagnosisResult | null>(null);
  const [campaignDiagnoses, setCampaignDiagnoses] = useState<Record<string, FunnelDiagnosisResult>>({});
  const [diagnosisEvaluating, setDiagnosisEvaluating] = useState(false);
  const [diagnosisError, setDiagnosisError] = useState('');
  const [creativeMatrix, setCreativeMatrix] = useState<CreativeMatrix | null>(null);
  const [creativeLabels, setCreativeLabels] = useState<Record<string, CreativeLabel>>({});
  const [matrixEvaluating, setMatrixEvaluating] = useState(false);
  const [matrixError, setMatrixError] = useState('');
  const [safeActionTarget, setSafeActionTarget] = useState<SafeActionTarget | null>(null);
  const [safeActionLogRefresh, setSafeActionLogRefresh] = useState(0);
  const [setupHelpOpen, openSetupHelp, closeSetupHelp] = useSetupHelpAutoOpen();
  const [pageTab, setPageTab] = useState<PageTab>('overview');
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);

  // Query-string fragment appended to every Meta fetch so the server-side
  // resolver picks up the currently switched account. When null/empty, the
  // server falls back to the legacy default in settings.
  const accountParam = activeAccountId ? `&account_id=${encodeURIComponent(activeAccountId)}` : '';

  // Ad sets
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [adsets, setAdsets] = useState<Record<string, AdSet[]>>({});
  const [ads, setAds] = useState<Record<string, Ad[]>>({});
  const [adsetsLoading, setAdsetsLoading] = useState<Record<string, boolean>>({});
  const [adsetsError, setAdsetsError] = useState<Record<string, string>>({});

  // Alerts
  const [alerts, setAlerts] = useState<Alert[]>([]);
  const [alertsLoading, setAlertsLoading] = useState(true);
  const [resolving, setResolving] = useState<Record<number, boolean>>({});

  // AI Analysis
  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysisError, setAnalysisError] = useState('');
  const [aiExpanded, setAiExpanded] = useState(true);

  const loadCampaigns = useCallback(async (preset: DatePreset) => {
    try {
      const [res, diagnosisRes, matrixRes] = await Promise.all([
        fetch(`/api/meta/campaigns?date_preset=${preset}${accountParam}`),
        fetch(`/api/meta/funnel-diagnosis?date_preset=${preset}&limit=30${accountParam}`),
        fetch(`/api/meta/creative-matrix?date_preset=${preset}${accountParam}`),
      ]);
      const [data, diagnosisData, matrixData] = await Promise.all([res.json(), diagnosisRes.json(), matrixRes.json()]);
      if (!res.ok) {
        setError(data.error || 'Failed to load campaigns');
        setCampaigns([]);
      } else {
        setCampaigns(data.campaigns || []);
        setTrackingHealth(data.tracking_health ?? null);
      }
      if (diagnosisRes.ok) {
        const currentCampaigns = (diagnosisData.current?.campaigns ?? []) as FunnelDiagnosisResult[];
        setAccountDiagnosis(diagnosisData.current?.account ?? null);
        setCampaignDiagnoses(Object.fromEntries(currentCampaigns.map(item => [item.scope.id, item])));
      }
      if (matrixRes.ok) {
        setCreativeMatrix(matrixData.matrix ?? null);
        setCreativeLabels(Object.fromEntries(((matrixData.labels ?? []) as CreativeLabel[]).map(item => [item.adId, item])));
      }
    } catch {
      setError(tx("Network error — could not reach the server"));
    }
    setLoading(false);
  }, [tx]);

  const loadAlerts = useCallback(async () => {
    try {
      const res = await fetch('/api/meta/alerts');
      const data = await res.json();
      if (res.ok) setAlerts(data.alerts ?? []);
    } catch { /* silent */ }
    setAlertsLoading(false);
  }, []);

  useEffect(() => {
    void Promise.resolve().then(() => loadCampaigns(datePreset));
  }, [datePreset, loadCampaigns]);
  useEffect(() => {
    void Promise.resolve().then(() => loadAlerts());
  }, [loadAlerts]);

  function refreshCampaigns(preset = datePreset) {
    setLoading(true);
    setError('');
    setExpanded(new Set());
    setAdsets({});
    setAds({});
    void loadCampaigns(preset);
  }

  function selectDatePreset(preset: DatePreset) {
    if (preset === datePreset) {
      refreshCampaigns(preset);
      return;
    }
    setDatePreset(preset);
    setLoading(true);
    setError('');
    setExpanded(new Set());
    setAdsets({});
    setAds({});
  }

  async function syncInsights() {
    setSyncing(true);
    setSyncResult('');
    try {
      const days = datePreset === 'today' ? 2 : datePreset === 'last_7d' ? 8 : 31;
      const [metaRes, shopifyRes] = await Promise.all([
        fetch(`/api/meta/insights/sync?date_preset=${datePreset}${accountParam}`, { method: 'POST' }),
        fetch(`/api/shopify/reconciliation/sync?days=${days}`, { method: 'POST' }),
      ]);
      const [metaData, shopifyData] = await Promise.all([metaRes.json(), shopifyRes.json()]);
      if (!metaRes.ok) throw new Error(metaData.error || 'Meta insight sync failed');
      const trackingRes = await fetch(`/api/meta/tracking-health?date_preset=${datePreset}${accountParam}`, { method: 'POST' });
      const trackingData = await trackingRes.json();
      if (!trackingRes.ok) throw new Error(trackingData.error || 'Tracking health evaluation failed');
      setTrackingHealth(trackingData.snapshot ?? null);
      const failed = metaData.partial_failures?.length ?? 0;
      const shopifyFailures = (shopifyData.stores ?? []).filter((store: { ok: boolean }) => !store.ok).length;
      const shopifyMessage = shopifyRes.ok
        ? ` · ${shopifyData.orders} Shopify orders${shopifyFailures ? ` · ${shopifyFailures} store connection failed` : ''}`
        : ` · Shopify: ${shopifyData.error || 'sync failed'}`;
      setSyncResult(`${metaData.campaigns} campaigns · ${metaData.adsets} ad sets · ${metaData.ads} ads${shopifyMessage}${failed ? ` · ${failed} failed` : ''}`);
      refreshCampaigns();
    } catch (syncError: unknown) {
      setSyncResult(syncError instanceof Error ? syncError.message : 'Insight sync failed');
    } finally {
      setSyncing(false);
    }
  }

  async function evaluateFunnel() {
    setDiagnosisEvaluating(true);
    setDiagnosisError('');
    try {
      const res = await fetch(`/api/meta/funnel-diagnosis?date_preset=${datePreset}${accountParam}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Funnel evaluation failed');
      const evaluatedCampaigns = (data.campaigns ?? []) as FunnelDiagnosisResult[];
      setAccountDiagnosis(data.account ?? null);
      setCampaignDiagnoses(Object.fromEntries(evaluatedCampaigns.map(item => [item.scope.id, item])));
    } catch (evaluationError: unknown) {
      setDiagnosisError(evaluationError instanceof Error ? evaluationError.message : 'Funnel evaluation failed');
    } finally {
      setDiagnosisEvaluating(false);
    }
  }

  async function evaluateCreativeMatrix() {
    setMatrixEvaluating(true);
    setMatrixError('');
    try {
      const res = await fetch(`/api/meta/creative-matrix?date_preset=${datePreset}${accountParam}`, { method: 'POST' });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Creative matrix evaluation failed');
      setCreativeMatrix(data.matrix ?? null);
      setCreativeLabels(Object.fromEntries(((data.labels ?? []) as CreativeLabel[]).map(item => [item.adId, item])));
    } catch (matrixEvaluationError: unknown) {
      setMatrixError(matrixEvaluationError instanceof Error ? matrixEvaluationError.message : 'Creative matrix evaluation failed');
    } finally {
      setMatrixEvaluating(false);
    }
  }

  function creativeLabelSaved(label: CreativeLabel) {
    setCreativeLabels(current => ({ ...current, [label.adId]: label }));
    void evaluateCreativeMatrix();
  }

  function reviewMetaStatus(objectType: 'campaign' | 'adset' | 'ad', objectId: string, currentStatus: string) {
    setSafeActionTarget({
      action: currentStatus === 'ACTIVE' ? 'PAUSE_META_OBJECT' : 'RESUME_META_OBJECT',
      objectType, objectId, datePreset, evidenceHref: '/ad-manager',
    });
  }

  function applyConfirmedSafeAction(request: ConfirmedSafeActionRequest) {
    const status = request.afterStatus;
    const object = request.review.object;
    if (!status) return;
    if (object.type === 'campaign') {
      setCampaigns(current => current.map(item => item.id === object.id ? { ...item, status } : item));
      void refreshCampaigns();
    } else if (object.type === 'adset' && object.campaignId) {
      setAdsets(current => ({ ...current, [object.campaignId!]: (current[object.campaignId!] ?? [])
        .map(item => item.id === object.id ? { ...item, status } : item) }));
    } else if (object.type === 'ad' && object.campaignId) {
      setAds(current => ({ ...current, [object.campaignId!]: (current[object.campaignId!] ?? [])
        .map(item => item.id === object.id ? { ...item, status, effective_status: status } : item) }));
    }
    setSafeActionLogRefresh(value => value + 1);
  }

  async function toggleExpanded(campaignId: string) {
    const next = new Set(expanded);
    if (next.has(campaignId)) { next.delete(campaignId); setExpanded(next); return; }
    next.add(campaignId);
    setExpanded(next);
    if (adsets[campaignId] && ads[campaignId]) return;
    setAdsetsLoading(prev => ({ ...prev, [campaignId]: true }));
    setAdsetsError(prev => ({ ...prev, [campaignId]: '' }));
    try {
      const [adSetsRes, adsRes] = await Promise.all([
        fetch(`/api/meta/campaigns/${campaignId}/adsets?date_preset=${datePreset}${accountParam}`),
        fetch(`/api/meta/campaigns/${campaignId}/ads?date_preset=${datePreset}${accountParam}`),
      ]);
      const [adSetsData, adsData] = await Promise.all([adSetsRes.json(), adsRes.json()]);
      if (!adSetsRes.ok || !adsRes.ok) {
        setAdsetsError(prev => ({
          ...prev,
          [campaignId]: adSetsData.error || adsData.error || 'Failed to load campaign details',
        }));
      } else {
        setAdsets(prev => ({ ...prev, [campaignId]: adSetsData.adsets ?? [] }));
        setAds(prev => ({ ...prev, [campaignId]: adsData.ads ?? [] }));
      }
    } catch {
      setAdsetsError(prev => ({ ...prev, [campaignId]: 'Network error' }));
    }
    setAdsetsLoading(prev => ({ ...prev, [campaignId]: false }));
  }

  async function resolveAlert(id: number) {
    setResolving(prev => ({ ...prev, [id]: true }));
    try {
      const response = await fetch('/api/meta/safe-actions', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'RESOLVE_ALERT', requestKey: `ui-alert-${id}-${crypto.randomUUID()}`,
          alertId: id, note: 'Resolved by a human from the Ad Manager alert surface.' }),
      });
      if (response.ok) {
        setAlerts(prev => prev.filter(alert => alert.id !== id));
        setSafeActionLogRefresh(value => value + 1);
      }
    } finally {
      setResolving(prev => ({ ...prev, [id]: false }));
    }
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
      <TopBar title={t('adManager.title')} subtitle={t('adManager.subtitle')} />
      <div style={{ padding: 24 }}>
      {/* Sticky top bar: account switcher (left) + actions (right) */}
      <div className="flex justify-between items-center mb-4 flex-wrap gap-3">
        <AccountSwitcher activeAccountId={activeAccountId} onChange={setActiveAccountId} />
        <div className="flex gap-1.5 items-center flex-wrap">
          <button
            onClick={openSetupHelp}
            className="s-btn s-btn-secondary s-btn-sm"
            title={tx("Step-by-step setup guide")}
            aria-label={tx("Open setup help")}
          >
            ? {tx("Setup Help")}
          </button>
          <Link href="/ad-manager/create" className="s-btn s-btn-primary no-underline"><StaticText text={"+ New Campaign"} /></Link>
          {(['today', 'last_7d', 'last_30d'] as DatePreset[]).map(p => (
            <button key={p} onClick={() => selectDatePreset(p)} className="s-pill" data-active={datePreset === p}>
              {tx(DATE_LABELS[p])}
            </button>
          ))}
          {syncResult && <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{syncResult}</span>}
          <button onClick={syncInsights} disabled={syncing || loading} className="s-btn s-btn-accent-outline s-btn-sm">
            {syncing ? tx("Syncing...") : tx("Sync All Insights")}
          </button>
          <button onClick={() => refreshCampaigns()} disabled={loading} className="s-btn s-btn-secondary s-btn-sm">
            {loading ? '...' : tx("Refresh")}
          </button>
        </div>
      </div>

      {/* Tab strip */}
      <div className="flex gap-1.5 mb-6 flex-wrap" role="tablist" aria-label="Ad Manager sections">
        {TAB_ORDER.map(t => {
          const active = pageTab === t.id;
          const badge = t.id === 'alerts' && alerts.length > 0 ? alerts.length : null;
          return (
            <button
              key={t.id}
              role="tab"
              aria-selected={active}
              onClick={() => setPageTab(t.id)}
              className="s-pill"
              data-active={active}
              style={active ? { background: 'var(--accent)', color: 'var(--accent-text)', borderColor: 'var(--accent)' } : {}}
            >
              <span style={{ marginRight: 6 }}>{t.emoji}</span>
              {tx(t.label)}
              {badge && (
                <span style={{
                  marginLeft: 6, padding: '0 6px', borderRadius: 20,
                  background: active ? 'rgba(255,255,255,0.25)' : 'var(--danger)',
                  color: '#fff', fontSize: 10, fontWeight: 700,
                }}>{badge}</span>
              )}
            </button>
          );
        })}
      </div>

      {/* ═══ OVERVIEW tab ═══ */}
      {pageTab === 'overview' && (
        <>
          {/* Stat tiles */}
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 16, marginBottom: 24 }}>
            <StatTile label={tx("Total Spend")} value={`$${totalSpend.toFixed(2)}`} sub={tx(DATE_LABELS[datePreset])} color="var(--accent)" />
            <StatTile label={tx("Active Campaigns")} value={String(activeCount)} sub={`of ${campaigns.length} total`} color="var(--success)" />
            <StatTile
              label={tx("Avg ROAS")}
              value={avgROAS === 0 ? '—' : `${avgROAS.toFixed(2)}x`}
              sub="Return on ad spend"
              color={avgROAS >= 2 ? 'var(--success)' : avgROAS >= 1 ? 'var(--warning)' : avgROAS === 0 ? 'var(--text-muted)' : 'var(--danger)'}
            />
            <StatTile
              label={tx("Purchases")}
              value={String(totalPurchases)}
              sub={tx(DATE_LABELS[datePreset])}
              color={totalPurchases > 0 ? 'var(--success)' : 'var(--text-muted)'}
            />
          </div>
          <OverviewPanel campaigns={campaigns} days={30} activeAccountId={activeAccountId} />
        </>
      )}

      {/* ═══ MAP tab ═══ */}
      {pageTab === 'map' && <MapPanel datePreset={datePreset} activeAccountId={activeAccountId} />}

      {/* ═══ OPTIMIZER tab ═══ */}
      {pageTab === 'optimizer' && <AutoOptimizerCenter datePreset={datePreset} />}

      {/* ═══ RECOMMENDATIONS tab ═══ */}
      {pageTab === 'recommendations' && (
        <>
          <RecommendationCenter datePreset={datePreset} onActionRecorded={() => setSafeActionLogRefresh(value => value + 1)} onMetaActionConfirmed={applyConfirmedSafeAction} />
          <SafeActionCenter refreshKey={safeActionLogRefresh} />
        </>
      )}

      {/* ═══ TRACKING HEALTH tab ═══ */}
      {pageTab === 'tracking' && <TrackingHealthCard snapshot={trackingHealth} syncing={syncing} onSync={() => void syncInsights()} />}

      {/* ═══ FUNNEL tab ═══ */}
      {pageTab === 'funnel' && (
        <FunnelDiagnosisCard
          diagnosis={accountDiagnosis}
          evaluating={diagnosisEvaluating}
          error={diagnosisError}
          onEvaluate={() => void evaluateFunnel()}
        />
      )}

      {/* ═══ CREATIVE MATRIX tab ═══ */}
      {pageTab === 'creative' && (
        <CreativeMatrixCard matrix={creativeMatrix} evaluating={matrixEvaluating} error={matrixError} onEvaluate={() => void evaluateCreativeMatrix()} />
      )}

      {/* AI Insights — shown on Overview tab */}
      {pageTab === 'overview' && (
      <div style={{
        marginBottom: 20, background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 12, overflow: 'hidden',
      }}>
        <div style={{
          padding: '14px 20px', display: 'flex', justifyContent: 'space-between', alignItems: 'center',
          background: 'rgba(140,180,61,0.04)', borderBottom: aiExpanded ? '1px solid var(--border)' : 'none',
        }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <span style={{ fontSize: 16 }}>◉</span>
            <span style={{ fontWeight: 600, fontSize: 14 }}><StaticText text={"AI Insights"} /></span>
            {analysis && (
              <HealthBadge health={analysis.account_health} />
            )}
          </div>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            {analysisError && (
              <span style={{ fontSize: 11, color: 'var(--danger)' }}>{analysisError}</span>
            )}
            <button onClick={runAnalysis} disabled={analyzing} className="s-btn s-btn-accent-outline s-btn-sm">
              {analyzing ? tx("Analyzing...") : analysis ? tx("Re-run Analysis") : tx("Run Analysis")}
            </button>
            <button onClick={() => setAiExpanded(x => !x)} className="s-btn s-btn-ghost s-btn-xs">
              {aiExpanded ? '▲' : '▼'}
            </button>
          </div>
        </div>

        {aiExpanded && (
          <div style={{ padding: '20px' }}>
            {!analysis && !analyzing && !analysisError && (
              <div style={{ color: 'var(--text-muted)', fontSize: 13, textAlign: 'center', padding: '12px 0' }}>
                <StaticText text={"Click \"Run Analysis\" to get Claude-powered insights on your campaigns."} /></div>
            )}
            {analyzing && (
              <div style={{ color: 'var(--text-muted)', fontSize: 13, textAlign: 'center', padding: '12px 0' }}>
                <StaticText text={"Analyzing your campaigns with Claude..."} /></div>
            )}
            {analysis && (
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16 }}>
                <InsightCard icon="◆" label={tx("Account Health")} color="var(--accent)">
                  <div style={{ fontSize: 13 }}>{analysis.health_reason}</div>
                </InsightCard>
                <InsightCard icon="▲" label={tx("Best Performer")} color="var(--success)">
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>{analysis.best_performer.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{analysis.best_performer.reason}</div>
                </InsightCard>
                <InsightCard icon="▼" label={tx("Worst Performer")} color="var(--danger)">
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>{analysis.worst_performer.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{analysis.worst_performer.action}</div>
                </InsightCard>
                <InsightCard icon="◈" label={tx("Audience Suggestion")} color="var(--warning)">
                  <div style={{ fontSize: 13 }}>{analysis.audience_suggestion}</div>
                </InsightCard>
                <div style={{ gridColumn: '1 / -1' }}>
                  <InsightCard icon="◎" label={tx("Test Next Week")} color="var(--accent)">
                    <div style={{ fontSize: 13 }}>{analysis.test_idea}</div>
                  </InsightCard>
                </div>
              </div>
            )}
          </div>
        )}
      </div>

      )}
      {/* Alerts panel — shown on Alerts tab */}
      {pageTab === 'alerts' && (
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
            <span style={{ fontWeight: 600, fontSize: 14 }}><StaticText text={"Legacy Alerts"} /></span>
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
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}><StaticText text={"Loading..."} /></span>
            )}
          </div>
          <div style={{ maxWidth: 520, textAlign: 'right', fontSize: 10, color: 'var(--text-muted)' }}>
            Meta-only threshold generation is disabled. Use Controlled Auto-Optimizer for gated local alerts; existing alerts remain reviewable and resolvable.
          </div>
        </div>

        {!alertsLoading && alerts.length === 0 && (
          <div style={{ padding: '16px 20px', fontSize: 13, color: 'var(--text-muted)' }}>
            <StaticText text={"No open legacy alerts. Meta-only rule generation is disabled; use Controlled Auto-Optimizer evaluation."} /></div>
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

      )}

      {/* ═══ CAMPAIGNS tab ═══ */}
      {pageTab === 'campaigns' && (<>
      {/* Not configured */}
      {isNotConfigured && (
        <div className="s-empty">
          <div className="s-empty-icon">◎</div>
          <div className="s-empty-title"><StaticText text={"Meta Ads not connected"} /></div>
          <div className="s-empty-desc" style={{ marginBottom: 20 }}>
            <StaticText text={"Add your Ad Account ID and System User Token to start tracking campaigns."} /></div>
          <Link href="/settings" className="s-btn s-btn-primary no-underline"><StaticText text={"Go to Settings"} /></Link>
        </div>
      )}

      {/* Other errors */}
      {!loading && error && !error.includes(tx("not configured")) && (
        <div className="rounded-xl p-4 mb-6 text-[13px]" style={{ background: 'var(--danger-light)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--danger)' }}>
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
        <div className="s-empty">
          <div className="s-empty-desc"><StaticText text={"No campaigns found for this period."} /></div>
        </div>
      )}

      {/* Campaign list */}
      {!loading && campaigns.length > 0 && (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {campaigns.map(campaign => (
            <CampaignCard
              key={campaign.id}
              campaign={campaign}
              toggling={false}
              onToggle={() => reviewMetaStatus('campaign', campaign.id, campaign.status)}
              expanded={expanded.has(campaign.id)}
              onToggleExpand={() => toggleExpanded(campaign.id)}
              adsets={adsets[campaign.id] ?? null}
              ads={ads[campaign.id] ?? null}
              adsetsLoading={!!adsetsLoading[campaign.id]}
              adsetsError={adsetsError[campaign.id] ?? ''}
              onToggleAdSet={(adset) => reviewMetaStatus('adset', adset.id, adset.status)}
              onToggleAd={(ad) => reviewMetaStatus('ad', ad.id, ad.status)}
              togglingObject={() => false}
              campaignAlerts={alerts.filter(a => a.campaign_id === campaign.id)}
              diagnosis={campaignDiagnoses[campaign.id] ?? null}
              creativeLabels={creativeLabels}
              onCreativeLabelSaved={creativeLabelSaved}
              onEconomicsSaved={() => refreshCampaigns()}
            />
          ))}
        </div>
      )}
      </>)}
      </div>
      {safeActionTarget && <SafeActionModal
        target={safeActionTarget}
        onClose={() => { setSafeActionTarget(null); setSafeActionLogRefresh(value => value + 1); }}
        onConfirmedSuccess={applyConfirmedSafeAction}
      />}
      <SetupHelpModal open={setupHelpOpen} onClose={closeSetupHelp} />
    </div>
  );
}

// ─── Sub-components ──────────────────────────────────────────────────────────

function creativeStateStyle(state: CreativeEvidenceState) {
  if (state === 'LEADING_SIGNAL') return { color: 'var(--success)', bg: 'rgba(52,211,153,.08)' };
  if (state === 'LAGGING_SIGNAL' || state === 'NOT_COMPARABLE') return { color: 'var(--warning)', bg: 'rgba(251,191,36,.08)' };
  return { color: 'var(--text-muted)', bg: 'var(--surface-2)' };
}

function CreativeMatrixCard({ matrix, evaluating, error, onEvaluate }: {
  matrix: CreativeMatrix | null; evaluating: boolean; error: string; onEvaluate: () => void;
}) {
  const [stateFilter, setStateFilter] = useState<'ALL' | CreativeEvidenceState>('ALL');
  const [groupFilter, setGroupFilter] = useState<'ALL' | 'DECLARED_TEST_GROUP' | 'CAMPAIGN_PRODUCT'>('ALL');
  const cells = (matrix?.cells ?? []).filter(cell =>
    (stateFilter === 'ALL' || cell.state === stateFilter || cell.items.some(item => item.state === stateFilter))
    && (groupFilter === 'ALL' || cell.basis === groupFilter));
  const style = creativeStateStyle(matrix?.state ?? 'NOT_ENOUGH_DATA');
  return (
    <div style={{ marginBottom: 20, border: `1px solid ${style.color}`, borderRadius: 12, overflow: 'hidden', background: 'var(--surface)' }}>
      <div style={{ padding: '14px 18px', display: 'flex', justifyContent: 'space-between', gap: 12, background: style.bg }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14 }}>Creative Testing Matrix</strong>
            <span style={{ color: style.color, fontWeight: 800, fontSize: 10 }}>{(matrix?.state ?? 'NOT_ENOUGH_DATA').replaceAll('_', ' ')}</span>
            <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>ADVICE ONLY · NO ACTION TAKEN</span>
          </div>
          <div style={{ marginTop: 4, fontSize: 11, color: 'var(--text-muted)' }}>
            {matrix ? `${matrix.coverage.labeled}/${matrix.coverage.total} labeled · ${matrix.coverage.unlabeled} unlabeled · tracking ${matrix.trackingStatus}` : 'Evaluate after ads exist, then add explicit manual labels in the campaign → ad drill-down.'}
          </div>
        </div>
        <button className="s-btn s-btn-accent-outline s-btn-sm" disabled={evaluating} onClick={onEvaluate}>
          {evaluating ? 'Evaluating...' : matrix ? 'Refresh Matrix' : 'Evaluate Matrix'}
        </button>
      </div>
      <div style={{ padding: '12px 18px', borderTop: '1px solid var(--border)' }}>
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{matrix?.trackingNote ?? 'No persisted matrix yet.'}</div>
        {error && <div style={{ color: 'var(--danger)', fontSize: 11, marginTop: 6 }}>{error}</div>}
        {matrix && matrix.coverage.total === 0 && <div className="s-empty" style={{ marginTop: 10 }}><div className="s-empty-desc">Meta is reachable, but this account has no ads in the selected period. No labels or performance were invented.</div></div>}
        {matrix && matrix.coverage.total > 0 && (
          <>
            <div style={{ display: 'flex', gap: 8, marginTop: 10 }}>
              <select className="s-input" value={stateFilter} onChange={event => setStateFilter(event.target.value as typeof stateFilter)}>
                <option value="ALL">All evidence states</option>
                {(['NOT_ENOUGH_DATA', 'UNLABELED', 'COLLECTING_DATA', 'NOT_COMPARABLE', 'COMPARABLE', 'LEADING_SIGNAL', 'LAGGING_SIGNAL', 'INCONCLUSIVE'] as CreativeEvidenceState[]).map(state => <option key={state}>{state}</option>)}
              </select>
              <select className="s-input" value={groupFilter} onChange={event => setGroupFilter(event.target.value as typeof groupFilter)}>
                <option value="ALL">All grouping bases</option><option value="DECLARED_TEST_GROUP">Declared test group</option><option value="CAMPAIGN_PRODUCT">Campaign + product</option>
              </select>
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8, marginTop: 10 }}>
              {cells.map(cell => (
                <div key={cell.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}>
                    <strong style={{ fontSize: 12 }}>{cell.name}</strong>
                    <span style={{ fontSize: 10, color: creativeStateStyle(cell.state).color }}>{cell.state.replaceAll('_', ' ')} · {cell.comparisonMode.replaceAll('_', ' ')} · {cell.confidence}</span>
                  </div>
                  {cell.confounders.length > 0 && <div style={{ marginTop: 4, fontSize: 10, color: 'var(--warning)' }}>{cell.confounders.join(' ')}</div>}
                  <div style={{ overflowX: 'auto', marginTop: 7 }}><table style={{ width: '100%', borderCollapse: 'collapse', fontSize: 10 }}><thead><tr style={{ color: 'var(--text-muted)', textAlign: 'left' }}><th>Ad / labels</th><th>State</th><th>Spend</th><th>Imp.</th><th>Clicks / CTR</th><th>LPV · ATC · CO</th><th>Purchases</th><th>CPA / ROAS</th></tr></thead><tbody>
                    {cell.items.map(item => <tr key={item.adId} style={{ borderTop: '1px solid var(--border)' }}><td style={{ padding: '6px 4px' }}><strong>{item.adName}</strong><div style={{ color: 'var(--text-muted)' }}>{item.label ? `${item.label.angle} · ${item.label.hook} · ${item.label.format}` : 'UNLABELED'}</div></td><td style={{ color: creativeStateStyle(item.state).color }}>{item.state.replaceAll('_', ' ')}<div>{item.confidence}</div></td><td>${item.metrics.spend.toFixed(2)}</td><td>{item.metrics.impressions.toLocaleString()}</td><td>{item.metrics.clicks} / {item.metrics.outboundCtr == null ? '—' : `${(item.metrics.outboundCtr * 100).toFixed(2)}%`}</td><td>{item.metrics.landingPageViews} · {item.metrics.addToCart} · {item.metrics.initiateCheckout}</td><td>{item.metrics.purchases}</td><td>{item.metrics.cpa == null ? '—' : `$${item.metrics.cpa.toFixed(2)}`} / {item.metrics.roas == null ? '—' : `${item.metrics.roas.toFixed(2)}x`}<div style={{ maxWidth: 260, color: 'var(--text-muted)' }}>{item.evidence?.explanation ?? item.reasons[0]}</div></td></tr>)}
                  </tbody></table></div>
                </div>
              ))}
              {matrix.ungrouped.length > 0 && <div style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 10, fontSize: 11 }}><strong>Unlabeled ads ({matrix.ungrouped.length})</strong><div style={{ color: 'var(--text-muted)', marginTop: 4 }}>{matrix.ungrouped.map(item => item.adName).join(' · ')}</div></div>}
              {cells.length === 0 && matrix.ungrouped.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>No test cells match these filters.</div>}
            </div>
          </>
        )}
        {matrix && <div style={{ marginTop: 9, fontSize: 10, color: 'var(--text-muted)' }}>{matrix.phaseBoundary}</div>}
      </div>
    </div>
  );
}

function TrackingHealthCard({ snapshot, syncing, onSync }: { snapshot: TrackingHealthSnapshot | null; syncing: boolean; onSync: () => void }) {
  const style = {
    HEALTHY: { color: 'var(--success)', bg: 'rgba(52,211,153,.08)' },
    WARNING: { color: 'var(--warning)', bg: 'rgba(251,191,36,.08)' },
    CRITICAL: { color: 'var(--danger)', bg: 'rgba(248,113,113,.08)' },
    NOT_ENOUGH_DATA: { color: 'var(--text-muted)', bg: 'var(--surface-2)' },
  }[snapshot?.status ?? 'NOT_ENOUGH_DATA'];
  const important = snapshot?.checks.filter(item => item.status !== 'HEALTHY').slice(0, 4) ?? [];
  return (
    <div style={{ marginBottom: 20, border: `1px solid ${style.color}`, borderRadius: 12, overflow: 'hidden', background: 'var(--surface)' }}>
      <div style={{ padding: '14px 18px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, background: style.bg }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14 }}>Pixel + CAPI Tracking Health</strong>
            <span style={{ color: style.color, fontWeight: 800, fontSize: 10 }}>{snapshot?.status ?? 'NOT_ENOUGH_DATA'}</span>
            <span style={{ color: snapshot?.scalingEligible ? 'var(--success)' : 'var(--danger)', fontWeight: 800, fontSize: 10 }}>
              {snapshot?.scalingEligible ? 'SCALING ELIGIBLE' : 'SCALING BLOCKED'}
            </span>
          </div>
          <div style={{ marginTop: 5, color: 'var(--text-muted)', fontSize: 11 }}>
            {snapshot ? `${snapshot.periodStart} → ${snapshot.periodEnd} · checked ${new Date(snapshot.checkedAt).toLocaleString()} · ${snapshot.freshnessHours.toFixed(1)}h source age` : 'No evaluation saved yet. Connected/optimized is not proof of healthy tracking.'}
          </div>
        </div>
        <button className="s-btn s-btn-accent-outline s-btn-sm" disabled={syncing} onClick={onSync}>{syncing ? 'Evaluating...' : 'Sync & Evaluate'}</button>
      </div>
      <div style={{ padding: '12px 18px', display: 'grid', gridTemplateColumns: 'minmax(220px, .8fr) minmax(300px, 1.2fr)', gap: 16 }}>
        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
          {snapshot ? `Meta ${snapshot.totals.purchases} purchases / $${snapshot.totals.purchaseValue.toFixed(2)} · Shopify ${snapshot.totals.shopifyOrders} orders / $${snapshot.totals.shopifyNetRevenue.toFixed(2)} net` : 'Run a read-only evaluation to compare Meta and Shopify over the exact same period.'}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {(important.length ? important : [{ key: 'healthy', status: 'HEALTHY' as const, explanation: 'Observable checks passed; unavailable diagnostics remain explicitly unscored.', observable: true }]).map(item => (
            <div key={item.key} style={{ fontSize: 11, color: item.status === 'CRITICAL' ? 'var(--danger)' : item.status === 'WARNING' ? 'var(--warning)' : 'var(--text-muted)' }}>
              <strong>{item.status.replaceAll('_', ' ')}:</strong> {item.explanation}
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function diagnosisStyle(diagnosis: FunnelDiagnosisResult | null) {
  if (diagnosis?.severity === 'CRITICAL') return { color: 'var(--danger)', bg: 'rgba(248,113,113,.08)' };
  if (diagnosis?.severity === 'WARNING') return { color: 'var(--warning)', bg: 'rgba(251,191,36,.08)' };
  if (diagnosis?.primaryDiagnosis === 'HEALTHY_FUNNEL') return { color: 'var(--success)', bg: 'rgba(52,211,153,.08)' };
  return { color: 'var(--text-muted)', bg: 'var(--surface-2)' };
}

function evidenceValue(item: FunnelDiagnosisResult['evidence'][number]) {
  if (item.value === null) return '—';
  if (item.unit === 'ratio' && typeof item.value === 'number') return `${(item.value * 100).toFixed(1)}%`;
  if (item.unit === 'currency' && typeof item.value === 'number') return `$${item.value.toFixed(2)}`;
  return String(item.value).replaceAll('_', ' ');
}

function FunnelDiagnosisCard({ diagnosis, evaluating, error, onEvaluate }: {
  diagnosis: FunnelDiagnosisResult | null; evaluating: boolean; error: string; onEvaluate: () => void;
}) {
  const style = diagnosisStyle(diagnosis);
  const flaggedEvidence = diagnosis?.evidence.filter(item =>
    item.interpretation === 'PROBLEM' || item.interpretation === 'INCONCLUSIVE',
  ) ?? [];
  const visibleEvidence = (flaggedEvidence.length > 0 ? flaggedEvidence : diagnosis?.evidence.filter(item =>
    ['tracking_health', 'outbound_ctr', 'click_to_lpv', 'lpv_to_atc', 'atc_to_checkout', 'checkout_to_purchase'].includes(item.key),
  ) ?? []).slice(0, 6);
  return (
    <div style={{ marginBottom: 20, border: `1px solid ${style.color}`, borderRadius: 12, overflow: 'hidden', background: 'var(--surface)' }}>
      <div style={{ padding: '14px 18px', display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 12, background: style.bg }}>
        <div>
          <div style={{ display: 'flex', alignItems: 'center', gap: 9, flexWrap: 'wrap' }}>
            <strong style={{ fontSize: 14 }}>Deterministic Funnel Diagnosis</strong>
            <span style={{ color: style.color, fontWeight: 800, fontSize: 10 }}>
              {(diagnosis?.primaryDiagnosis ?? 'NOT_ENOUGH_DATA').replaceAll('_', ' ')}
            </span>
            <span style={{ color: 'var(--text-muted)', fontWeight: 700, fontSize: 10 }}>
              CONFIDENCE {diagnosis?.confidence ?? 'LOW'}
            </span>
          </div>
          <div style={{ marginTop: 5, color: 'var(--text-muted)', fontSize: 11 }}>
            {diagnosis
              ? `${diagnosis.period.start} → ${diagnosis.period.end} · evaluated ${new Date(diagnosis.evaluatedAt).toLocaleString()} · source age ${diagnosis.freshness.hours.toFixed(1)}h`
              : 'No saved diagnosis. Evaluation requires tracking evidence before judging downstream stages.'}
          </div>
        </div>
        <button className="s-btn s-btn-accent-outline s-btn-sm" disabled={evaluating} onClick={onEvaluate}>
          {evaluating ? 'Evaluating...' : diagnosis ? 'Refresh Diagnosis' : 'Evaluate Funnel'}
        </button>
      </div>
      <div style={{ padding: '14px 18px', display: 'grid', gridTemplateColumns: 'minmax(240px, 1fr) minmax(280px, 1fr)', gap: 18 }}>
        <div style={{ fontSize: 12 }}>
          <div style={{ marginBottom: 6 }}><strong>Reason:</strong> {diagnosis?.reasons[0] ?? 'Awaiting evidence.'}</div>
          <div style={{ color: 'var(--text-muted)' }}><strong>Recommendation:</strong> {diagnosis?.recommendations[0] ?? 'Keep monitoring; no action is assumed.'}</div>
          {error && <div style={{ color: 'var(--danger)', marginTop: 7 }}>{error}</div>}
        </div>
        <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
          {visibleEvidence.length > 0 ? visibleEvidence.map(item => (
            <div key={item.key} style={{ fontSize: 11, color: item.interpretation === 'PROBLEM' ? 'var(--danger)' : 'var(--text-muted)' }}>
              <strong>{item.label}:</strong> {evidenceValue(item)}
              {item.minimumSample !== undefined && ` · sample ${item.denominator ?? item.value ?? 0}/${item.minimumSample}`}
              {item.badBelow !== undefined && ` · problem below ${(item.badBelow * 100).toFixed(0)}%`}
            </div>
          )) : <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Run evaluation to expose stage evidence and sample gates.</div>}
          <div style={{ marginTop: 4, color: 'var(--warning)', fontSize: 10, fontWeight: 700 }}>ADVICE ONLY · NO ACTION TAKEN · NO SPEND OR CAMPAIGN MUTATION</div>
        </div>
      </div>
    </div>
  );
}

function CampaignDiagnosisPanel({ diagnosis }: { diagnosis: FunnelDiagnosisResult | null }) {
  const style = diagnosisStyle(diagnosis);
  const keyEvidence = diagnosis?.evidence.find(item => item.interpretation === 'PROBLEM')
    ?? diagnosis?.evidence.find(item => item.interpretation === 'INCONCLUSIVE')
    ?? diagnosis?.evidence.find(item => item.key === 'checkout_to_purchase')
    ?? diagnosis?.evidence.find(item => item.key === 'tracking_health');
  return (
    <div style={{ marginTop: 12, padding: '10px 12px', borderRadius: 8, border: `1px solid ${style.color}`, background: style.bg }}>
      <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap', marginBottom: 5 }}>
        <strong style={{ fontSize: 11 }}>FUNNEL DIAGNOSIS</strong>
        <span style={{ color: style.color, fontSize: 10, fontWeight: 800 }}>
          {(diagnosis?.primaryDiagnosis ?? 'NOT_ENOUGH_DATA').replaceAll('_', ' ')}
        </span>
        <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>CONFIDENCE {diagnosis?.confidence ?? 'LOW'}</span>
      </div>
      <div style={{ fontSize: 11 }}>{diagnosis?.reasons[0] ?? 'No campaign diagnosis saved for this period.'}</div>
      {keyEvidence && (
        <div style={{ marginTop: 4, color: 'var(--text-muted)', fontSize: 11 }}>
          <strong>Evidence:</strong> {keyEvidence.label} {evidenceValue(keyEvidence)}
          {keyEvidence.minimumSample !== undefined && ` · minimum sample ${keyEvidence.minimumSample}`}
          {keyEvidence.badBelow !== undefined && ` · problem below ${(keyEvidence.badBelow * 100).toFixed(0)}%`}
        </div>
      )}
      <div style={{ marginTop: 4, color: 'var(--text-muted)', fontSize: 11 }}>
        <strong>Recommendation:</strong> {diagnosis?.recommendations[0] ?? 'Use account Evaluate Funnel to refresh read-only evidence.'}
      </div>
      <div style={{ marginTop: 5, color: 'var(--text-muted)', fontSize: 10 }}>
        {diagnosis ? `${diagnosis.period.start} → ${diagnosis.period.end} · source age ${diagnosis.freshness.hours.toFixed(1)}h · ` : ''}
        <strong style={{ color: 'var(--warning)' }}>ADVICE ONLY · NO ACTION TAKEN</strong>
      </div>
    </div>
  );
}

function StatTile({ label, value, sub, color }: {
  label: string; value: string; sub: string; color: string;
}) {
  return (
    <div className="s-stat" style={{ padding: '20px 24px' }}>
      <div className="s-stat-label">{label}</div>
      <div className="s-stat-value" style={{ fontSize: 26, color, lineHeight: 1 }}>{value}</div>
      <div className="s-stat-sub">{sub}</div>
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
  const { tx } = useTranslation();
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
        {isCritical ? tx("CRITICAL") : tx("WARNING")}
      </div>
      <div style={{ flex: 1, minWidth: 0 }}>
        <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 3 }}>
          {tx(ALERT_TYPE_LABELS[alert.type] ?? alert.type)}
        </div>
        <div style={{ fontSize: 13 }}>{alert.message}</div>
      </div>
      <button onClick={onResolve} disabled={resolving} className="s-btn s-btn-secondary s-btn-xs flex-shrink-0">
        {resolving ? '...' : tx("Resolve")}
      </button>
    </div>
  );
}

function CampaignCard({
  campaign, toggling, onToggle,
  expanded, onToggleExpand,
  adsets, ads, adsetsLoading, adsetsError,
  onToggleAdSet, onToggleAd, togglingObject,
  campaignAlerts, diagnosis, creativeLabels, onCreativeLabelSaved, onEconomicsSaved,
}: {
  campaign: Campaign;
  toggling: boolean;
  onToggle: () => void;
  expanded: boolean;
  onToggleExpand: () => void;
  adsets: AdSet[] | null;
  ads: Ad[] | null;
  adsetsLoading: boolean;
  adsetsError: string;
  onToggleAdSet: (adset: AdSet) => void;
  onToggleAd: (ad: Ad) => void;
  togglingObject: (id: string) => boolean;
  campaignAlerts: Alert[];
  diagnosis: FunnelDiagnosisResult | null;
  creativeLabels: Record<string, CreativeLabel>;
  onCreativeLabelSaved: (label: CreativeLabel) => void;
  onEconomicsSaved: () => void;
}) {
  const { tx } = useTranslation();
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
                  ${campaign.daily_budget}<StaticText text={"/day"} /></span>
              )}
              {campaignAlerts.length > 0 && (
                <span style={{
                  fontSize: 10, fontWeight: 600, padding: '1px 6px', borderRadius: 20,
                  background: hasCritical ? 'rgba(248,113,113,0.12)' : 'rgba(251,191,36,0.12)',
                  color: hasCritical ? 'var(--danger)' : 'var(--warning)',
                  border: `1px solid ${hasCritical ? 'rgba(248,113,113,0.3)' : 'rgba(251,191,36,0.3)'}`,
                }}>
                  {campaignAlerts.length} {' '}<StaticText text={"alert"} />{campaignAlerts.length !== 1 ? 's' : ''}
                </span>
              )}
            </div>
          </div>
          <div className="flex gap-2 flex-shrink-0">
            <button onClick={onToggleExpand} className="s-pill" data-active={expanded}>
              {expanded ? tx("▲ Ad Sets & Ads") : tx("▼ Ad Sets & Ads")}
            </button>
            <button onClick={onToggle} disabled={toggling} className={`s-btn s-btn-sm ${isActive ? 's-btn-danger' : ''}`}
              style={!isActive ? { background: 'var(--success-light)', color: 'var(--success)', border: '1px solid var(--success)' } : {}}>
              {toggling ? '...' : isActive ? tx("Pause") : tx("Resume")}
            </button>
          </div>
        </div>

        {/* Metrics */}
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(90px, 1fr))', gap: 10 }}>
          <Metric label={tx("Spend")} value={`$${campaign.spend}`} />
          <Metric label="CPM" value={campaign.cpm === '0.00' ? '—' : `$${campaign.cpm}`} />
          <Metric label={tx("Link Clicks")} value={campaign.link_clicks.toLocaleString()} />
          <Metric label="CTR" value={`${campaign.ctr}%`} />
          <Metric label="LPV" value={campaign.landing_page_views.toLocaleString()} />
          <Metric label="ATC" value={campaign.add_to_cart.toLocaleString()} />
          <Metric label={tx("Purchases")} value={campaign.purchases.toLocaleString()} />
          <Metric label="ROAS" value={roas === 0 ? '—' : `${campaign.roas}x`} color={roasColor} />
        </div>

        <FunnelStrip metrics={campaign} />

        {/* Frequency warning */}
        {freq > 0 && (
          <div style={{
            marginTop: 10, padding: '8px 12px', borderRadius: 8, fontSize: 12,
            display: 'flex', justifyContent: 'space-between', alignItems: 'center',
            background: freqWarning ? 'rgba(248,113,113,0.06)' : 'var(--surface-2)',
            border: freqWarning ? '1px solid rgba(248,113,113,0.2)' : '1px solid var(--border)',
          }}>
            <span style={{ color: 'var(--text-muted)' }}><StaticText text={"Frequency"} /></span>
            <span style={{ fontWeight: 600, color: freqWarning ? 'var(--danger)' : 'var(--text)' }}>
              {campaign.frequency}
              {freqWarning && <span style={{ fontWeight: 400, marginLeft: 6, fontSize: 11 }}><StaticText text={"creative fatigue risk"} /></span>}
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
            <span style={{ color: 'var(--text-muted)' }}><StaticText text={"Purchase efficiency"} /></span>
            <span style={{ fontWeight: 700, color: 'var(--success)' }}>
              {campaign.purchases} {tx("purchases")} · ${campaign.purchase_value} {tx("value")} · ${campaign.cpa} CPA · ${campaign.aov} AOV
            </span>
          </div>
        )}

        <CampaignDiagnosisPanel diagnosis={diagnosis} />
        <EconomicsPanel campaign={campaign} onSaved={onEconomicsSaved} />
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
            <div style={{ padding: '20px', color: 'var(--text-muted)', fontSize: 13 }}><StaticText text={"No ad sets found."} /></div>
          )}
          {!adsetsLoading && !adsetsError && adsets !== null && adsets.length > 0 && (
            <div style={{ padding: '16px 20px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 2 }}>
                <StaticText text={"Ad Sets ("} />{adsets.length})
              </div>
              {adsets.map(adset => (
                <AdSetRow
                  key={adset.id}
                  adset={adset}
                  ads={(ads ?? []).filter(ad => ad.adset_id === adset.id)}
                  toggling={togglingObject(adset.id)}
                  onToggle={() => onToggleAdSet(adset)}
                  onToggleAd={onToggleAd}
                  togglingObject={togglingObject}
                  creativeLabels={creativeLabels}
                  onCreativeLabelSaved={onCreativeLabelSaved}
                />
              ))}
              {(ads ?? []).filter(ad => !ad.adset_id || !adsets.some(adset => adset.id === ad.adset_id)).map(ad => (
                <AdRow
                  key={ad.id}
                  ad={ad}
                  toggling={togglingObject(ad.id)}
                  onToggle={() => onToggleAd(ad)}
                  label={creativeLabels[ad.id] ?? null}
                  onLabelSaved={onCreativeLabelSaved}
                />
              ))}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

const ECONOMICS_FIELDS: Array<{ key: keyof EconomicsProfile; label: string; suffix?: string }> = [
  { key: 'selling_price', label: 'Selling price' },
  { key: 'supplier_cost', label: 'Supplier cost / unit' },
  { key: 'inbound_freight', label: 'Inbound freight / unit' },
  { key: 'prep_receiving', label: 'Prep receiving / unit' },
  { key: 'pick_pack', label: 'Pick & pack / order' },
  { key: 'outbound_shipping', label: 'US shipping / order' },
  { key: 'payment_fee_percent', label: 'Payment fee', suffix: '%' },
  { key: 'payment_fee_fixed', label: 'Payment fixed fee' },
  { key: 'refund_reserve_percent', label: 'Refund reserve', suffix: '%' },
  { key: 'average_discount_percent', label: 'Average discount', suffix: '%' },
  { key: 'other_variable_cost', label: 'Other cost / order' },
  { key: 'target_profit_margin_percent', label: 'Target profit margin', suffix: '%' },
];

function EconomicsPanel({ campaign, onSaved }: { campaign: Campaign; onSaved: () => void }) {
  const { tx } = useTranslation();
  const economics = campaign.economics;
  const [editing, setEditing] = useState(false);
  const [loading, setLoading] = useState(false);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const [products, setProducts] = useState<ShopifyEconomicsProduct[]>([]);
  const [profiles, setProfiles] = useState<EconomicsProfile[]>([]);
  const [selected, setSelected] = useState('');
  const [form, setForm] = useState<Record<string, string>>({});

  const statusStyle = {
    NOT_LINKED: { label: 'PRODUCT NOT LINKED', color: 'var(--danger)', bg: 'rgba(248,113,113,.08)' },
    COST_DATA_INCOMPLETE: { label: 'COST DATA INCOMPLETE', color: 'var(--warning)', bg: 'rgba(251,191,36,.08)' },
    ATTRIBUTION_INCOMPLETE: { label: 'ATTRIBUTION INCOMPLETE', color: 'var(--warning)', bg: 'rgba(251,191,36,.08)' },
    READY: { label: 'ECONOMICS READY', color: 'var(--success)', bg: 'rgba(52,211,153,.08)' },
  }[economics.status];

  function applyProduct(product: ShopifyEconomicsProduct, availableProfiles = profiles) {
    const existing = availableProfiles.find(profile =>
      profile.store_id === product.storeId && profile.product_id === String(product.shopifyId) && !profile.variant_id,
    );
    const defaults: Record<string, string> = {
      selling_price: product.price || '0', supplier_cost: '', inbound_freight: '', prep_receiving: '',
      pick_pack: '', outbound_shipping: '', payment_fee_percent: '2.9', payment_fee_fixed: '0.30',
      refund_reserve_percent: '5', average_discount_percent: '0', other_variable_cost: '0',
      target_profit_margin_percent: '15',
    };
    if (existing) {
      for (const field of ECONOMICS_FIELDS) defaults[field.key] = String(existing[field.key] ?? '');
    }
    setSelected(`${product.storeId}:${product.shopifyId}`);
    setForm(defaults);
  }

  async function openEditor() {
    setEditing(true);
    if (products.length > 0) return;
    setLoading(true);
    setError('');
    try {
      const [productsRes, profilesRes] = await Promise.all([
        fetch('/api/shopify/products?status=active'),
        fetch('/api/shopify/economics/profiles'),
      ]);
      const [productsData, profilesData] = await Promise.all([productsRes.json(), profilesRes.json()]);
      if (!productsRes.ok) throw new Error(productsData.error || 'Could not load Shopify products');
      if (!profilesRes.ok) throw new Error(profilesData.error || 'Could not load economics profiles');
      const nextProducts = productsData.products ?? [];
      const nextProfiles = profilesData.profiles ?? [];
      setProducts(nextProducts);
      setProfiles(nextProfiles);
      const mapped = economics.mapping
        ? nextProducts.find((product: ShopifyEconomicsProduct) =>
            product.storeId === economics.mapping?.store_id
            && String(product.shopifyId) === economics.mapping?.product_id)
        : null;
      if (mapped) applyProduct(mapped, nextProfiles);
    } catch (loadError: unknown) {
      setError(loadError instanceof Error ? loadError.message : 'Could not load economics setup');
    } finally {
      setLoading(false);
    }
  }

  async function save() {
    const product = products.find(item => `${item.storeId}:${item.shopifyId}` === selected);
    if (!product) { setError('Select a Shopify product.'); return; }
    if (ECONOMICS_FIELDS.some(field => form[field.key] === '' || Number(form[field.key]) < 0)) {
      setError('Complete every cost field. Use 0 when a cost does not apply.');
      return;
    }
    setSaving(true);
    setError('');
    try {
      const profilePayload = Object.fromEntries(ECONOMICS_FIELDS.map(field => [field.key, Number(form[field.key])]));
      const profileRes = await fetch('/api/shopify/economics/profiles', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          store_id: product.storeId, product_id: String(product.shopifyId), variant_id: '',
          product_title: product.title, currency: 'USD', ...profilePayload,
        }),
      });
      const profileData = await profileRes.json();
      if (!profileRes.ok) throw new Error(profileData.error || 'Could not save cost profile');
      const mappingRes = await fetch('/api/meta/economics/mappings', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          campaign_id: campaign.id, campaign_name: campaign.name, store_id: product.storeId,
          product_id: String(product.shopifyId), variant_id: '', product_title: product.title,
        }),
      });
      const mappingData = await mappingRes.json();
      if (!mappingRes.ok) throw new Error(mappingData.error || 'Could not link campaign');
      setEditing(false);
      onSaved();
    } catch (saveError: unknown) {
      setError(saveError instanceof Error ? saveError.message : 'Could not save economics');
    } finally {
      setSaving(false);
    }
  }

  return (
    <div style={{ marginTop: 10, border: '1px solid var(--border)', borderRadius: 9, overflow: 'hidden' }}>
      <div style={{ padding: '10px 12px', display: 'flex', gap: 10, alignItems: 'center', justifyContent: 'space-between', background: statusStyle.bg }}>
        <div style={{ minWidth: 0 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
            <span style={{ fontSize: 10, fontWeight: 800, color: statusStyle.color }}>{tx(statusStyle.label)}</span>
            {economics.mapping && <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{economics.mapping.product_title}</span>}
            {economics.safe_to_scale && <span className="s-badge s-badge-success" style={{ fontSize: 9 }}>SCALE ELIGIBLE</span>}
            {!economics.safe_to_scale && <span className="s-badge" style={{ fontSize: 9, color: 'var(--danger)', border: '1px solid rgba(248,113,113,.3)' }}>SCALING BLOCKED</span>}
            {economics.tracking_health && <span style={{ fontSize: 9, fontWeight: 700, color: economics.tracking_health === 'HEALTHY' ? 'var(--success)' : 'var(--warning)' }}>TRACKING {economics.tracking_health}</span>}
          </div>
          <div style={{ marginTop: 4, fontSize: 11, color: 'var(--text-muted)' }}>
            {economics.status === 'NOT_LINKED' && tx('Link this campaign to a Shopify product before making profit decisions.')}
            {economics.status === 'COST_DATA_INCOMPLETE' && tx('Complete all product, PrepLarge, shipping, payment, and reserve costs.')}
            {economics.status === 'ATTRIBUTION_INCOMPLETE' && tx('Profit is locked because Shopify orders do not have an exact campaign UTM match.')}
            {economics.status === 'READY' && `${economics.shopify.attributed_orders} Shopify orders · $${economics.shopify.net_revenue.toFixed(2)} net revenue · $${economics.actual.contribution_profit?.toFixed(2) ?? '—'} contribution profit`}
          </div>
        </div>
        <button className="s-btn s-btn-secondary s-btn-xs" onClick={() => editing ? setEditing(false) : void openEditor()}>
          {editing ? tx('Close') : economics.mapping ? tx('Edit Economics') : tx('Set Up Economics')}
        </button>
      </div>

      {economics.projected?.complete && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(75px, 1fr))', borderTop: '1px solid var(--border)' }}>
          <MiniEconomics label="Break-even CPA" value={`$${economics.projected.break_even_cpa?.toFixed(2)}`} />
          <MiniEconomics label="Target CPA" value={`$${economics.projected.target_cpa?.toFixed(2)}`} />
          <MiniEconomics label="Break-even ROAS" value={`${economics.projected.break_even_roas?.toFixed(2) ?? '—'}x`} />
          <MiniEconomics label="Shopify orders" value={String(economics.shopify.attributed_orders)} />
          <MiniEconomics label="Actual CPA" value={economics.actual.actual_cpa == null ? '—' : `$${economics.actual.actual_cpa.toFixed(2)}`} />
          <MiniEconomics label="Profit margin" value={economics.actual.margin_percent == null ? '—' : `${economics.actual.margin_percent.toFixed(1)}%`} />
        </div>
      )}

      {editing && (
        <div style={{ padding: 14, borderTop: '1px solid var(--border)', background: 'var(--surface-2)' }}>
          {loading ? <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{tx('Loading Shopify products...')}</div> : (
            <>
              <label className="s-label">{tx('Shopify product')}</label>
              <select className="s-input w-full" value={selected} onChange={event => {
                const product = products.find(item => `${item.storeId}:${item.shopifyId}` === event.target.value);
                if (product) applyProduct(product);
              }}>
                <option value="">{tx('Select a product')}</option>
                {products.map(product => (
                  <option key={`${product.storeId}:${product.shopifyId}`} value={`${product.storeId}:${product.shopifyId}`}>
                    {product.storeName} — {product.title} (${product.price})
                  </option>
                ))}
              </select>
              {products.length === 0 && <div style={{ marginTop: 8, fontSize: 11, color: 'var(--warning)' }}>{tx('No active Shopify products found.')}</div>}
              {selected && (
                <div style={{ marginTop: 12, display: 'grid', gridTemplateColumns: 'repeat(4, minmax(120px, 1fr))', gap: 10 }}>
                  {ECONOMICS_FIELDS.map(field => (
                    <label key={field.key} style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                      {tx(field.label)} {field.suffix ?? '(USD)'}
                      <input className="s-input w-full" type="number" min="0" max={field.suffix ? 100 : undefined} step="0.01"
                        value={form[field.key] ?? ''}
                        onChange={event => setForm(current => ({ ...current, [field.key]: event.target.value }))} />
                    </label>
                  ))}
                </div>
              )}
              {error && <div style={{ color: 'var(--danger)', fontSize: 11, marginTop: 10 }}>{error}</div>}
              <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 12 }}>
                <button className="s-btn s-btn-primary s-btn-sm" disabled={saving || !selected} onClick={() => void save()}>
                  {saving ? tx('Saving...') : tx('Save Costs & Link Campaign')}
                </button>
              </div>
            </>
          )}
        </div>
      )}
    </div>
  );
}

function MiniEconomics({ label, value }: { label: string; value: string }) {
  return (
    <div style={{ padding: '8px 10px', borderRight: '1px solid var(--border)' }}>
      <div style={{ fontSize: 9, color: 'var(--text-muted)' }}>{label}</div>
      <div style={{ marginTop: 2, fontSize: 11, fontWeight: 700 }}>{value}</div>
    </div>
  );
}

function AdSetRow({ adset, ads, toggling, onToggle, onToggleAd, togglingObject, creativeLabels, onCreativeLabelSaved }: {
  adset: AdSet;
  ads: Ad[];
  toggling: boolean;
  onToggle: () => void;
  onToggleAd: (ad: Ad) => void;
  togglingObject: (id: string) => boolean;
  creativeLabels: Record<string, CreativeLabel>;
  onCreativeLabelSaved: (label: CreativeLabel) => void;
}) {
  const { tx } = useTranslation();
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
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}><StaticText text={"Age"} />{' '}{adset.targeting.age_min}–{adset.targeting.age_max ?? '65+'}</span>
            )}
            {adset.daily_budget && (
              <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>${adset.daily_budget}<StaticText text={"/day"} /></span>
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
          {toggling ? '...' : isActive ? tx("Pause") : tx("Resume")}
        </button>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(82px, 1fr))', gap: 8 }}>
        <Metric label={tx("Spend")} value={`$${adset.spend}`} />
        <Metric label="CPM" value={adset.cpm === '0.00' ? '—' : `$${adset.cpm}`} />
        <Metric label={tx("Link Clicks")} value={adset.link_clicks.toLocaleString()} />
        <Metric label="CTR" value={`${adset.ctr}%`} />
        <Metric label="LPV" value={adset.landing_page_views.toLocaleString()} />
        <Metric label="ATC" value={adset.add_to_cart.toLocaleString()} />
        <Metric label={tx("Purchases")} value={adset.purchases.toLocaleString()} />
        <Metric label="ROAS" value={roas === 0 ? '—' : `${adset.roas}x`} color={roasColor} />
      </div>
      <FunnelStrip metrics={adset} />
      {adset.targeting?.interests && adset.targeting.interests.length > 0 && (
        <div style={{ marginTop: 10, display: 'flex', flexWrap: 'wrap', gap: 6 }}>
          {adset.targeting.interests.slice(0, 6).map(interest => (
            <span key={interest} className="s-badge s-badge-accent" style={{ fontSize: 10 }}>{interest}</span>
          ))}
          {adset.targeting.interests.length > 6 && (
            <span style={{ fontSize: 10, color: 'var(--text-muted)', alignSelf: 'center' }}>
              +{adset.targeting.interests.length - 6} {' '}<StaticText text={"more"} /></span>
          )}
        </div>
      )}
      {ads.length > 0 && (
        <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)', display: 'flex', flexDirection: 'column', gap: 8 }}>
          <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
            {ads.length} {ads.length === 1 ? tx("Ad") : tx("Ads")}
          </div>
          {ads.map(ad => (
            <AdRow
              key={ad.id}
              ad={ad}
              toggling={togglingObject(ad.id)}
              onToggle={() => onToggleAd(ad)}
              label={creativeLabels[ad.id] ?? null}
              onLabelSaved={onCreativeLabelSaved}
            />
          ))}
        </div>
      )}
    </div>
  );
}

const CREATIVE_LABEL_FIELDS = [
  ['angle', 'Angle'], ['hook', 'Hook'], ['concept', 'Concept'], ['format', 'Format'],
  ['creatorType', 'Creator type'], ['cta', 'CTA'], ['offer', 'Offer'],
] as const;

function AdRow({ ad, toggling, onToggle, label, onLabelSaved }: {
  ad: Ad; toggling: boolean; onToggle: () => void; label: CreativeLabel | null; onLabelSaved: (label: CreativeLabel) => void;
}) {
  const { tx } = useTranslation();
  const isActive = ad.status === 'ACTIVE';
  const roas = Number.parseFloat(ad.roas);
  const roasColor = roas >= 2 ? 'var(--success)' : roas >= 1 ? 'var(--warning)' : roas === 0 ? 'var(--text-muted)' : 'var(--danger)';
  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [labelError, setLabelError] = useState('');
  const [form, setForm] = useState<Record<string, string>>({});
  function openLabels() {
    setForm(Object.fromEntries([...CREATIVE_LABEL_FIELDS.map(([key]) => [key, label?.[key] ?? '']),
      ['productIdentity', label?.productIdentity ?? ''], ['testGroup', label?.testGroup ?? ''], ['notes', label?.notes ?? '']]));
    setLabelError(''); setEditing(true);
  }
  async function saveLabels() {
    if (CREATIVE_LABEL_FIELDS.some(([key]) => !form[key]?.trim())) { setLabelError('Complete all seven taxonomy fields. Labels are manual and are never inferred.'); return; }
    setSaving(true); setLabelError('');
    try {
      const res = await fetch('/api/meta/creative-matrix', { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        adId: ad.id, creativeId: ad.creative?.id ?? null, adName: ad.name, taxonomy: form,
      }) });
      const data = await res.json();
      if (!res.ok) throw new Error(data.details?.join(', ') || data.error || 'Could not save labels');
      onLabelSaved(data.label as CreativeLabel); setEditing(false);
    } catch (saveError: unknown) { setLabelError(saveError instanceof Error ? saveError.message : 'Could not save labels'); }
    finally { setSaving(false); }
  }

  return (
    <div style={{ background: 'var(--surface-2)', border: '1px solid var(--border)', borderRadius: 8, padding: 12 }}>
      <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
        <div
          aria-label={ad.creative?.name || tx("Ad creative")}
          style={{
            width: 46, height: 46, borderRadius: 7, flexShrink: 0,
            border: '1px solid var(--border)', background: 'var(--surface)',
            backgroundImage: ad.creative?.thumbnail_url ? `url(${ad.creative.thumbnail_url})` : undefined,
            backgroundSize: 'cover', backgroundPosition: 'center',
          }}
        />
        <div style={{ flex: 1, minWidth: 0 }}>
          <div style={{ fontSize: 12, fontWeight: 650, overflow: 'hidden', whiteSpace: 'nowrap', textOverflow: 'ellipsis' }}>{ad.name}</div>
          <div style={{ marginTop: 4, display: 'flex', gap: 8, alignItems: 'center' }}>
            <StatusBadge active={isActive} />
            <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>{ad.effective_status}</span>
            {ad.creative?.destination_url && (
              <a href={ad.creative.destination_url} target="_blank" rel="noreferrer" style={{ color: 'var(--accent)', fontSize: 10 }}>
                {tx("Landing page")}
              </a>
            )}
            <span style={{ color: label ? 'var(--success)' : 'var(--warning)', fontSize: 10 }}>{label ? 'LABELED' : 'UNLABELED'}</span>
          </div>
          {label && <div style={{ marginTop: 4, fontSize: 9, color: 'var(--text-muted)' }}>{label.angle} · {label.hook} · {label.concept} · {label.format} · {label.creatorType} · {label.cta} · {label.offer}</div>}
        </div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(5, minmax(58px, 1fr))', gap: 6 }}>
          <MiniMetric label={tx("Spend")} value={`$${ad.spend}`} />
          <MiniMetric label="CTR" value={`${ad.ctr}%`} />
          <MiniMetric label="LPV" value={String(ad.landing_page_views)} />
          <MiniMetric label="CPA" value={ad.cpa === '0.00' ? '—' : `$${ad.cpa}`} />
          <MiniMetric label="ROAS" value={roas === 0 ? '—' : `${ad.roas}x`} color={roasColor} />
        </div>
        <div style={{ display: 'flex', gap: 5 }}>
          <button onClick={() => editing ? setEditing(false) : openLabels()} className="s-btn s-btn-accent-outline s-btn-xs">{editing ? 'Close labels' : label ? 'Edit labels' : 'Add labels'}</button>
          <button onClick={onToggle} disabled={toggling} className="s-btn s-btn-secondary s-btn-xs">
            {toggling ? '...' : isActive ? tx("Pause") : tx("Resume")}
          </button>
        </div>
      </div>
      {editing && <div style={{ marginTop: 10, paddingTop: 10, borderTop: '1px solid var(--border)' }}>
        <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 8 }}>Explicit manual taxonomy · no copy/thumbnail inference</div>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, minmax(110px, 1fr))', gap: 7 }}>
          {CREATIVE_LABEL_FIELDS.map(([key, fieldLabel]) => <label key={key} style={{ fontSize: 9, color: 'var(--text-muted)' }}>{fieldLabel}<input className="s-input w-full" maxLength={80} value={form[key] ?? ''} onChange={event => setForm(current => ({ ...current, [key]: event.target.value }))} /></label>)}
          <label style={{ fontSize: 9, color: 'var(--text-muted)' }}>Product identity (recommended)<input className="s-input w-full" maxLength={80} value={form.productIdentity ?? ''} onChange={event => setForm(current => ({ ...current, productIdentity: event.target.value }))} /></label>
          <label style={{ fontSize: 9, color: 'var(--text-muted)' }}>Declared test group<input className="s-input w-full" maxLength={80} value={form.testGroup ?? ''} onChange={event => setForm(current => ({ ...current, testGroup: event.target.value }))} /></label>
          <label style={{ fontSize: 9, color: 'var(--text-muted)', gridColumn: 'span 2' }}>Notes<input className="s-input w-full" maxLength={500} value={form.notes ?? ''} onChange={event => setForm(current => ({ ...current, notes: event.target.value }))} /></label>
        </div>
        {labelError && <div style={{ color: 'var(--danger)', fontSize: 10, marginTop: 6 }}>{labelError}</div>}
        <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 8 }}><button className="s-btn s-btn-primary s-btn-xs" disabled={saving} onClick={() => void saveLabels()}>{saving ? 'Saving...' : 'Save manual labels'}</button></div>
      </div>}
    </div>
  );
}

function FunnelStrip({ metrics }: { metrics: PerformanceMetrics }) {
  const { tx } = useTranslation();
  const stages = [
    [tx("Link clicks"), metrics.link_clicks],
    ['LPV', metrics.landing_page_views],
    ['ATC', metrics.add_to_cart],
    [tx("Checkout"), metrics.initiate_checkout],
    [tx("Purchases"), metrics.purchases],
  ] as const;

  return (
    <div style={{ marginTop: 10, display: 'grid', gridTemplateColumns: 'repeat(5, 1fr)', border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
      {stages.map(([label, value], index) => (
        <div key={label} style={{ padding: '7px 10px', background: 'var(--surface-2)', borderRight: index < stages.length - 1 ? '1px solid var(--border)' : 'none', display: 'flex', justifyContent: 'space-between', gap: 8 }}>
          <span style={{ color: 'var(--text-muted)', fontSize: 10 }}>{label}</span>
          <strong style={{ fontSize: 11 }}>{value.toLocaleString()}</strong>
        </div>
      ))}
    </div>
  );
}

function MiniMetric({ label, value, color }: { label: string; value: string; color?: string }) {
  return (
    <div style={{ textAlign: 'right' }}>
      <div style={{ fontSize: 9, color: 'var(--text-muted)' }}>{label}</div>
      <div style={{ fontSize: 11, fontWeight: 700, color: color || 'var(--text)' }}>{value}</div>
    </div>
  );
}

function StatusBadge({ active }: { active: boolean }) {
  const { tx } = useTranslation();
  return (
    <span className={`s-badge ${active ? 's-badge-success' : 's-badge-muted'}`}>
      <span className="w-1.5 h-1.5 rounded-full inline-block" style={{ background: active ? 'var(--success)' : 'var(--text-muted)' }} />
      {active ? tx("ACTIVE") : tx("PAUSED")}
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
