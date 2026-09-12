'use client';

import { Fragment, useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle, Clock3, Coins, Database, ExternalLink, PauseCircle,
  Play, RefreshCw, ShieldAlert, Store, TrendingUp, X,
} from 'lucide-react';
import { useTranslation } from '@/lib/i18n';
import { buildAdLibraryUrl } from '@/lib/ad-sources/types';
import {
  BestMarketCell, ProductImage, SignalBadge,
  type CountryVerdict, type MarketScan, type ScanProgress,
} from './ExploreResultPrimitives';
import type { SupportingAd, WinningCandidate, WinningRun } from '@/lib/trendtrack/types';

interface UiRun extends WinningRun {
  progress: number;
  progressMax: number;
  stageLabel: string;
  configured: boolean;
}
interface LedgerRow {
  stage: string;
  endpoint: string;
  actual_delta: number;
  cache_hit: number;
  success: number;
  created_at: string;
}

const MARKETS = [
  ['US', '🇺🇸 United States'], ['GB', '🇬🇧 United Kingdom'], ['CA', '🇨🇦 Canada'],
  ['AU', '🇦🇺 Australia'], ['DE', '🇩🇪 Germany'], ['FR', '🇫🇷 France'],
  ['IT', '🇮🇹 Italy'], ['ES', '🇪🇸 Spain'],
] as const;
const NICHES = [
  'Pet Care', 'Baby & New Parents', 'Home Gadgets', 'Kitchen', 'Beauty & Wellness',
  'Fitness', 'Car Accessories', 'Travel', 'Cleaning & Organization', 'Garden & Outdoor',
  'Pain Relief & Comfort', 'Kids & Education', 'Personal Safety',
];
const STAGE_LABELS = ['Plan', 'Discover', 'Cluster', 'Validate 1', 'Validate 2', 'Validate 3', 'Store 1', 'Store 2', 'Store 3', 'Deep dive', 'Done'];

type DisplayVerdict = 'TEST' | 'WATCH' | 'REJECT';

function currentMonth(): string {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
}
function number(value: unknown): number { const parsed = Number(value); return Number.isFinite(parsed) ? parsed : 0; }
function compact(value: number): string { return Intl.NumberFormat('en', { notation: 'compact', maximumFractionDigits: 1 }).format(value); }
function displayVerdict(candidate: WinningCandidate): DisplayVerdict {
  const raw = String(candidate.verdict);
  if (raw === 'TEST' || raw === 'TEST NOW' || raw === 'STRONG TEST') return 'TEST';
  if (raw === 'REJECT' || raw === 'SKIP') return 'REJECT';
  return 'WATCH';
}
function signalFor(candidate: WinningCandidate): 'test' | 'watch' | 'skip' {
  const verdict = displayVerdict(candidate);
  return verdict === 'TEST' ? 'test' : verdict === 'WATCH' ? 'watch' : 'skip';
}
function verdictColor(candidate: WinningCandidate): string {
  const verdict = displayVerdict(candidate);
  return verdict === 'TEST' ? '#10b981' : verdict === 'WATCH' ? '#f59e0b' : '#6b7280';
}
function productSearchQuery(candidate: Pick<WinningCandidate, 'name'>): string {
  return candidate.name.split(/[|,–—-]/)[0].trim().slice(0, 60) || candidate.name;
}
function stores(candidate: WinningCandidate): string[] {
  return candidate.storeDomains?.length ? candidate.storeDomains : candidate.domain ? [candidate.domain] : [];
}
function advertiserCount(candidate: WinningCandidate): number {
  return candidate.distinctAdvertiserCount ?? Math.max(candidate.advertiserNames?.length ?? 0, candidate.advertiserIds?.length ?? 0, 1);
}
function storeCount(candidate: WinningCandidate): number {
  return candidate.distinctStoreCount ?? stores(candidate).length;
}
function confidenceScore(candidate: WinningCandidate): number {
  return candidate.confidenceScore ?? (candidate.confidence === 'HIGH' ? 80 : candidate.confidence === 'MEDIUM' ? 55 : 25);
}

function ScoreBar({ label, value, max, color }: { label: string; value: number; max: number; color: string }) {
  return (
    <div>
      <div className="mb-1 flex justify-between text-[11px]" style={{ color: 'var(--text-muted)' }}><span>{label}</span><span>{value}/{max}</span></div>
      <div className="h-1.5 overflow-hidden rounded-full" style={{ background: 'var(--surface-2)' }}><div className="h-full rounded-full" style={{ width: `${Math.min(100, value / max * 100)}%`, background: color }} /></div>
    </div>
  );
}

function SupportingAdCard({ ad, onOpen }: { ad: SupportingAd; onOpen: () => void }) {
  return (
    <button type="button" onClick={onOpen} className="min-w-[250px] max-w-[280px] rounded-xl p-3 text-left" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
      <div className="flex gap-3">
        <ProductImage src={ad.thumbnailUrl} name={ad.headline || ad.advertiser} size={64} />
        <div className="min-w-0 flex-1">
          <div className="truncate text-xs font-semibold" style={{ color: 'var(--text)' }}>{ad.advertiser}</div>
          <div className="mt-1 line-clamp-2 text-[11px]" style={{ color: 'var(--text-secondary)' }}>{ad.headline || ad.copy || 'Creative evidence'}</div>
          <div className="mt-2 text-[10px]" style={{ color: 'var(--text-muted)' }}>{ad.daysRunning}d · {ad.duplicates}× variants · rank {ad.rank ?? '—'}</div>
        </div>
      </div>
    </button>
  );
}

function SupportingAdModal({ ad, onClose }: { ad: SupportingAd; onClose: () => void }) {
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4" style={{ background: 'rgba(0,0,0,.62)' }} onClick={onClose}>
      <div className="max-h-[90vh] w-full max-w-3xl overflow-y-auto rounded-2xl p-5" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }} onClick={event => event.stopPropagation()}>
        <div className="flex items-start justify-between gap-3">
          <div className="flex gap-3"><ProductImage src={ad.thumbnailUrl} name={ad.headline || ad.advertiser} size={92} /><div><h3 className="font-semibold" style={{ color: 'var(--text)' }}>{ad.headline || 'TrendTrack creative'}</h3><div className="mt-1 text-sm" style={{ color: 'var(--text-secondary)' }}>{ad.advertiser}</div><div className="mt-1 text-xs font-mono" style={{ color: 'var(--text-muted)' }}>{ad.domain || 'Store unavailable'}</div></div></div>
          <button type="button" onClick={onClose} className="s-btn s-btn-sm s-btn-ghost" aria-label="Close"><X size={16} /></button>
        </div>
        <div className="mt-5 grid grid-cols-2 gap-2 sm:grid-cols-5">
          {[['Days', ad.daysRunning], ['Variants', ad.duplicates], ['Rank', ad.rank ?? '—'], ['Rank Δ', ad.rankDelta], ['Reach', compact(ad.reach)]].map(([label, value]) => <div key={String(label)} className="rounded-lg p-3" style={{ background: 'var(--surface-2)' }}><div className="text-[10px] uppercase" style={{ color: 'var(--text-muted)' }}>{label}</div><div className="mt-1 font-semibold" style={{ color: 'var(--text)' }}>{value}</div></div>)}
        </div>
        <div className="mt-4 rounded-xl p-4 text-sm leading-relaxed" style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)' }}>{ad.copy || 'No ad copy returned.'}</div>
        <div className="mt-4 flex flex-wrap gap-2">
          {ad.adLibraryUrl ? <a className="s-btn s-btn-sm s-btn-secondary" target="_blank" rel="noopener noreferrer" href={ad.adLibraryUrl}>View Ad <ExternalLink size={13} /></a> : null}
          {ad.landingPageUrl ? <a className="s-btn s-btn-sm s-btn-secondary" target="_blank" rel="noopener noreferrer" href={ad.landingPageUrl}>Visit Store <ExternalLink size={13} /></a> : null}
        </div>
      </div>
    </div>
  );
}

function CandidateDetail({ candidate, onAdOpen }: { candidate: WinningCandidate; onAdOpen: (ad: SupportingAd) => void }) {
  const { tx } = useTranslation();
  const scores = candidate.scores;
  const feasibility = candidate.feasibility;
  const allAdsUrl = buildAdLibraryUrl(productSearchQuery(candidate), candidate.market || 'US');
  const scoreRows: Array<[string, number, number, string]> = [
    ['Momentum', scores.momentum ?? 0, 25, '#10b981'],
    ['Demand', scores.demand ?? 0, 15, '#3b82f6'],
    ['Competition Opportunity', scores.competitionOpportunity ?? 0, 15, '#6366f1'],
    ['Creative Marketability', scores.creativeMarketability ?? (scores as unknown as { marketability?: number }).marketability ?? 0, 15, '#ec4899'],
    ['Economics', scores.economics ?? 0, 15, '#14b8a6'],
    ['Audience Fit', scores.audienceFit ?? 0, 5, '#8b5cf6'],
    ['Timing', scores.timing ?? 0, 5, '#f59e0b'],
    ['Brandability', scores.brandability ?? 0, 5, '#06b6d4'],
  ];
  return (
    <div className="p-5" style={{ background: 'var(--surface-2)', borderTop: '1px solid var(--border)' }}>
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_360px]">
        <div>
          <div className="flex flex-wrap items-center gap-2"><SignalBadge signal={signalFor(candidate)} label={displayVerdict(candidate)} /><span className="s-badge s-badge-muted">{candidate.maturity ?? '—'}</span><span className="s-badge s-badge-muted">{candidate.trendDirection ?? 'UNKNOWN'}</span></div>
          <div className="mt-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {([['Target customer', candidate.targetCustomer], ['Problem', candidate.problem], ['Recommended angle', candidate.angle], ['Risk', candidate.risk]] as Array<[string, string | null]>).map(([label, value]) => <div key={label} className="rounded-lg p-3" style={{ background: 'var(--surface)' }}><div className="text-[10px] font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>{tx(label)}</div><div className="mt-1 text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>{value || 'Unknown'}</div></div>)}
          </div>
          <div className="mt-5"><div className="mb-2 text-xs font-semibold" style={{ color: 'var(--text)' }}>Supporting TrendTrack ads ({candidate.supportingAds.length})</div><div className="flex gap-3 overflow-x-auto pb-2">{candidate.supportingAds.map(ad => <SupportingAdCard key={ad.id} ad={ad} onOpen={() => onAdOpen(ad)} />)}</div></div>
          <div className="mt-3 flex flex-wrap gap-2">
            {candidate.landingPageUrl ? <a href={candidate.landingPageUrl} target="_blank" rel="noopener noreferrer" className="s-btn s-btn-sm s-btn-secondary">Visit Store <ExternalLink size={13} /></a> : null}
            <a href={allAdsUrl} target="_blank" rel="noopener noreferrer" className="s-btn s-btn-sm s-btn-secondary">View All Product Ads <ExternalLink size={13} /></a>
          </div>
        </div>
        <div className="space-y-4">
          <div className="rounded-xl p-4" style={{ background: 'var(--surface)' }}><div className="mb-3 flex items-center justify-between"><span className="text-xs font-semibold" style={{ color: 'var(--text)' }}>Opportunity breakdown</span><strong style={{ color: verdictColor(candidate) }}>{scores.total}/100</strong></div><div className="grid gap-2">{scoreRows.map(([label, value, max, color]) => <ScoreBar key={label} label={tx(label)} value={value} max={max} color={color} />)}</div></div>
          <div className="rounded-xl p-4" style={{ background: 'var(--surface)' }}><div className="flex items-center justify-between"><span className="text-xs font-semibold" style={{ color: 'var(--text)' }}>Evidence confidence</span><strong>{confidenceScore(candidate)}/100 · {candidate.confidence}</strong></div><div className="mt-3 text-[11px]" style={{ color: 'var(--text-muted)' }}>{advertiserCount(candidate)} advertisers · {storeCount(candidate)} stores · High requires 3 advertisers and 2 stores.</div></div>
          <div className="rounded-xl p-4" style={{ background: 'var(--surface)' }}><div className="mb-2 flex items-center gap-2 text-xs font-semibold" style={{ color: 'var(--text)' }}><ShieldAlert size={14} />Feasibility gates</div>{feasibility ? <><div className="grid grid-cols-2 gap-1 text-[11px]" style={{ color: 'var(--text-secondary)' }}><span>Economics: {feasibility.economics}</span><span>Supplier: {feasibility.supplier}</span><span>Shipping: {feasibility.shipping}</span><span>Safety/IP: {feasibility.safety}/{feasibility.ipPolicy}</span></div>{feasibility.blockers.length ? <div className="mt-2 text-[11px]" style={{ color: 'var(--danger)' }}>{feasibility.blockers.join(' · ')}</div> : <div className="mt-2 text-[11px]" style={{ color: '#f59e0b' }}>{feasibility.unknowns.slice(0, 3).join(' · ')}</div>}</> : <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>Not available for this historical run.</div>}</div>
        </div>
      </div>
    </div>
  );
}

export default function WinningProductsPanel() {
  const { tx } = useTranslation();
  const [config, setConfig] = useState<{ configured: boolean; defaultCreditCap?: number } | null>(null);
  const [runs, setRuns] = useState<UiRun[]>([]);
  const [active, setActive] = useState<UiRun | null>(null);
  const [ledger, setLedger] = useState<LedgerRow[]>([]);
  const [niche, setNiche] = useState('Pet Care');
  const [market, setMarket] = useState('US');
  const [month, setMonth] = useState(currentMonth());
  const [monthEnd, setMonthEnd] = useState(currentMonth());
  const [mode, setMode] = useState<'standard' | 'deep'>('deep');
  const [creditCap, setCreditCap] = useState(250);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [verdictFilter, setVerdictFilter] = useState<'all' | DisplayVerdict>('all');
  const [marketScans, setMarketScans] = useState<Record<string, MarketScan>>({});
  const [scanProgress, setScanProgress] = useState<Record<string, ScanProgress>>({});
  const [addedToPool, setAddedToPool] = useState<Set<string>>(new Set());
  const [poolIds, setPoolIds] = useState<Record<string, number>>({});
  const [selectedAd, setSelectedAd] = useState<SupportingAd | null>(null);

  const refreshRuns = useCallback(async () => {
    const response = await fetch('/api/niche-scraper/winning-products');
    if (!response.ok) return;
    const data = await response.json() as { runs?: UiRun[] };
    setRuns(data.runs ?? []);
  }, []);

  const loadRun = useCallback(async (id: number) => {
    const response = await fetch(`/api/niche-scraper/winning-products?id=${id}`);
    const data = await response.json() as { run?: UiRun; ledger?: LedgerRow[]; error?: string };
    if (!response.ok || !data.run) throw new Error(data.error || tx('Could not load run.'));
    setActive(data.run); setLedger(data.ledger ?? []);
    return data.run;
  }, [tx]);

  useEffect(() => {
    let cancelled = false;
    void Promise.all([
      fetch('/api/niche-scraper/winning-products?action=config').then(response => response.json()).catch(() => ({ configured: false })),
      fetch('/api/niche-scraper/winning-products').then(response => response.ok ? response.json() : { runs: [] }).catch(() => ({ runs: [] })),
      fetch('/api/niche-scraper/pool').then(response => response.ok ? response.json() : { items: [] }).catch(() => ({ items: [] })),
    ]).then(([configuration, runData, poolData]) => {
      if (cancelled) return;
      setConfig(configuration as { configured: boolean; defaultCreditCap?: number });
      setRuns((runData as { runs?: UiRun[] }).runs ?? []);
      const rows = (poolData as { items?: Array<Record<string, unknown>> }).items ?? [];
      setAddedToPool(new Set(rows.map(row => String(row.product_name ?? '').toLowerCase()).filter(Boolean)));
      setPoolIds(Object.fromEntries(rows.map(row => [String(row.product_name ?? '').toLowerCase(), Number(row.id)]).filter(([name, id]) => name && id)));
    });
    return () => { cancelled = true; };
  }, []);

  const drive = useCallback(async (initial: UiRun) => {
    setBusy(true); setError(null); let run = initial;
    try {
      for (let guard = 0; guard < 16 && run.status === 'pending'; guard += 1) {
        const response = await fetch('/api/niche-scraper/winning-products', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'advance', id: run.id }) });
        const data = await response.json() as { run?: UiRun; ledger?: LedgerRow[]; error?: string };
        if (!response.ok || !data.run) throw new Error(data.error || tx('Stage failed.'));
        run = data.run; setActive(run); setLedger(data.ledger ?? []);
        if (run.status !== 'pending') break;
        await new Promise(resolve => setTimeout(resolve, 180));
      }
      await refreshRuns();
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : tx('Winning Products run failed.'));
      try { await loadRun(run.id); } catch { /* persisted state remains */ }
    } finally { setBusy(false); }
  }, [loadRun, refreshRuns, tx]);

  const create = useCallback(async () => {
    setBusy(true); setError(null); setExpandedKey(null);
    try {
      const response = await fetch('/api/niche-scraper/winning-products', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'create', niche, market, month, monthEnd, mode, creditCap }) });
      const data = await response.json() as { run?: UiRun; error?: string };
      if (!response.ok || !data.run) throw new Error(data.error || tx('Could not create run.'));
      setActive(data.run); setLedger([]); await drive(data.run);
    } catch (cause) { setError(cause instanceof Error ? cause.message : tx('Could not create run.')); setBusy(false); }
  }, [creditCap, drive, market, mode, month, monthEnd, niche, tx]);

  const resume = useCallback(async () => {
    if (!active) return;
    setBusy(true); setError(null);
    try {
      const response = await fetch('/api/niche-scraper/winning-products', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ action: 'resume', id: active.id, creditCap }) });
      const data = await response.json() as { run?: UiRun; error?: string };
      if (!response.ok || !data.run) throw new Error(data.error || tx('Could not resume run.'));
      await drive(data.run);
    } catch (cause) { setError(cause instanceof Error ? cause.message : tx('Could not resume run.')); setBusy(false); }
  }, [active, creditCap, drive, tx]);

  const handleMarketScan = useCallback(async (candidate: WinningCandidate) => {
    const post = async (payload: Record<string, unknown>) => {
      const response = await fetch('/api/niche-scraper/market-scan', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload) });
      const data = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error((data as { error?: string }).error || `HTTP ${response.status}`);
      return data;
    };
    const query = productSearchQuery(candidate);
    try {
      const plan = await post({ action: 'plan', query, name: candidate.name, image: candidate.imageUrl, sourceCountry: candidate.market || market }) as { countries: string[]; terms: Record<string, string[]>; imageHash: string | null };
      const verdicts: CountryVerdict[] = []; let apifyAds = 0;
      for (let index = 0; index < plan.countries.length; index += 1) {
        const country = plan.countries[index];
        setScanProgress(previous => ({ ...previous, [candidate.key]: { done: index, total: plan.countries.length, current: country } }));
        try {
          const result = await post({ action: 'scan', query, name: candidate.name, country, imageHash: plan.imageHash, terms: plan.terms?.[country] }) as { verdict: CountryVerdict; apifyAds: number };
          verdicts.push(result.verdict); apifyAds += result.apifyAds ?? 0;
        } catch (cause) {
          verdicts.push({ country, adCount: null, distinctAdvertisers: null, imageMatches: 0, trendIndex: null, trendDirection: null, feasibility: 1, score: null, verdict: 'unknown', confidence: 'low', reasons: [`Scan failed: ${(cause as Error).message}`], gpsr: false, adLibraryUrl: '', queriesUsed: [query] });
        }
      }
      const { scan } = await post({ action: 'rank', name: candidate.name, sourceCountry: candidate.market || market, verdicts, apifyAds }) as { scan: MarketScan };
      setMarketScans(previous => ({ ...previous, [candidate.key]: scan }));
      const poolId = poolIds[candidate.name.toLowerCase()];
      if (poolId) void fetch('/api/niche-scraper/pool', { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: poolId, market_scan_json: JSON.stringify(scan) }) });
    } catch (cause) { setError(`${tx('Market scan failed:')} ${(cause as Error).message}`); }
    finally { setScanProgress(previous => { const next = { ...previous }; delete next[candidate.key]; return next; }); }
  }, [market, poolIds, tx]);

  const handleAddToPool = useCallback(async (candidate: WinningCandidate) => {
    const scan = marketScans[candidate.key]; const firstAd = candidate.supportingAds[0];
    try {
      const response = await fetch('/api/niche-scraper/pool', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({
        product_name: candidate.name, product_image: candidate.imageUrl ?? '', score: candidate.scores.total,
        signal: signalFor(candidate), why: candidate.evidence.slice(0, 3).join(' · '), ad_count: candidate.adCount,
        replication_count: candidate.duplicates, days_running: candidate.daysRunning, store_link: candidate.landingPageUrl,
        store_domain: candidate.domain, current_marketplace: candidate.market, recommended_marketplace: scan?.best ?? '',
        market_scan_json: scan ? JSON.stringify(scan) : null, page_name: firstAd?.advertiser ?? candidate.advertiserNames[0] ?? '',
        page_likes: 0, ad_copy: firstAd?.copy ?? '', ad_library_url: firstAd?.adLibraryUrl || buildAdLibraryUrl(productSearchQuery(candidate), candidate.market || 'US'),
        meta_json: JSON.stringify({ source: 'trendtrack', runId: active?.id, opportunity: candidate.scores, confidenceScore: confidenceScore(candidate), confidence: candidate.confidence, maturity: candidate.maturity, trendDirection: candidate.trendDirection, advertisers: candidate.advertiserNames, stores: stores(candidate), feasibility: candidate.feasibility, economics: candidate.economics, supportingAds: candidate.supportingAds, pooledAt: new Date().toISOString() }),
      }) });
      const data = await response.json().catch(() => ({})) as { id?: number; error?: string };
      if (!response.ok) throw new Error(data.error || `HTTP ${response.status}`);
      const key = candidate.name.toLowerCase(); setAddedToPool(previous => new Set(previous).add(key));
      if (data.id) setPoolIds(previous => ({ ...previous, [key]: data.id! }));
    } catch (cause) { setError(`${tx('Could not add')} "${candidate.name}" ${tx('to the pool:')} ${(cause as Error).message}`); }
  }, [active, marketScans, tx]);

  const candidates = useMemo(() => active?.candidates.slice(0, 20) ?? [], [active]);
  const filtered = candidates.filter(candidate => {
    const matchVerdict = verdictFilter === 'all' || displayVerdict(candidate) === verdictFilter;
    const haystack = `${candidate.name} ${candidate.domain} ${candidate.advertiserNames.join(' ')}`.toLowerCase();
    return matchVerdict && haystack.includes(search.trim().toLowerCase());
  });
  const actualUsage = useMemo(() => ledger.reduce((sum, row) => sum + number(row.actual_delta), 0), [ledger]);
  const discoveredAds = new Set(candidates.flatMap(candidate => candidate.supportingAds.map(ad => ad.id))).size;

  if (config && !config.configured) return <div className="p-7"><div className="mx-auto max-w-2xl rounded-xl p-6" style={{ background: 'var(--surface)', border: '1px solid rgba(245,158,11,.35)' }}><div className="flex gap-3"><AlertTriangle color="#f59e0b" /><div><h2 className="font-semibold" style={{ color: 'var(--text)' }}>{tx('TrendTrack setup required')}</h2><p className="mt-2 text-sm" style={{ color: 'var(--text-secondary)' }}>{tx('Add a TrendTrack key in Admin → API Connections. The key remains server-only.')}</p></div></div></div></div>;

  return (
    <div className="p-4 sm:p-7" style={{ maxWidth: 1500 }}>
      {selectedAd ? <SupportingAdModal ad={selectedAd} onClose={() => setSelectedAd(null)} /> : null}
      <div className="grid gap-5 xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="min-w-0 space-y-5">
          <section className="rounded-xl p-5" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
            <div className="mb-4"><h2 className="text-lg font-semibold" style={{ color: 'var(--text)' }}>TrendTrack Niche Product Finder</h2><p className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>Discovers and clusters up to 20 real products, then deep-validates only the strongest three.</p></div>
            <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-6">
              <label className="text-xs" style={{ color: 'var(--text-muted)' }}>{tx('Niche')}<select value={niche} onChange={event => setNiche(event.target.value)} disabled={busy} className="s-input mt-1 w-full">{NICHES.map(item => <option key={item}>{tx(item)}</option>)}</select></label>
              <label className="text-xs" style={{ color: 'var(--text-muted)' }}>{tx('Market')}<select value={market} onChange={event => setMarket(event.target.value)} disabled={busy} className="s-input mt-1 w-full">{MARKETS.map(([code, label]) => <option key={code} value={code}>{tx(label)}</option>)}</select></label>
              <label className="text-xs" style={{ color: 'var(--text-muted)' }}>First-seen from<input type="month" value={month} max={monthEnd} onChange={event => { setMonth(event.target.value); if (event.target.value > monthEnd) setMonthEnd(event.target.value); }} disabled={busy} className="s-input mt-1 w-full" /></label>
              <label className="text-xs" style={{ color: 'var(--text-muted)' }}>Through month<input type="month" value={monthEnd} min={month} onChange={event => setMonthEnd(event.target.value)} disabled={busy} className="s-input mt-1 w-full" /></label>
              <label className="text-xs" style={{ color: 'var(--text-muted)' }}>Research mode<select value={mode} onChange={event => { const next = event.target.value as 'standard' | 'deep'; setMode(next); setCreditCap(next === 'deep' ? 250 : 100); }} disabled={busy} className="s-input mt-1 w-full"><option value="standard">Standard · 30 ads / 2 finalists</option><option value="deep">Deep · 60 ads / 3 finalists</option></select></label>
              <label className="text-xs" style={{ color: 'var(--text-muted)' }}>Credit ceiling<input type="number" min={1} max={250} value={creditCap} onChange={event => setCreditCap(Math.max(1, Math.min(250, Number(event.target.value) || 1)))} disabled={busy} className="s-input mt-1 w-full" /></label>
            </div>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-3"><p className="max-w-3xl text-[11px] leading-relaxed" style={{ color: 'var(--text-muted)' }}>Product discovery uses five search lanes in one bounded query. Endpoint reservations use observed worst-case costs before any paid request starts. Empty results are never padded or invented.</p><button onClick={create} disabled={busy || !config?.configured} className="s-btn s-btn-primary"><Play size={15} />{busy ? 'Researching…' : 'Find 10–20 Products'}</button></div>
          </section>

          {error ? <div className="rounded-xl p-4 text-sm" style={{ background: 'var(--danger-light)', color: 'var(--danger)', border: '1px solid rgba(239,68,68,.3)' }}><strong>Error:</strong> {error}</div> : null}

          {active ? <section className="rounded-xl p-5" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}><div className="flex flex-wrap items-center justify-between gap-3"><div><div className="text-sm font-semibold" style={{ color: 'var(--text)' }}>{active.stageLabel}</div><div className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>#{active.id} · {active.niche} · {active.market} · {active.month}{active.monthEnd && active.monthEnd !== active.month ? ` → ${active.monthEnd}` : ''} · {active.mode || 'deep'}</div></div><div className="flex items-center gap-3 text-xs"><span><Coins size={13} className="mr-1 inline" />{actualUsage || active.actualCredits}/{active.creditCap}</span>{active.cacheHits ? <span style={{ color: '#10b981' }}><Database size={13} className="mr-1 inline" />{active.cacheHits} cached</span> : null}</div></div><div className="mt-4 h-2 overflow-hidden rounded-full" style={{ background: 'var(--surface-2)' }}><div className="h-full rounded-full" style={{ width: `${active.progress / active.progressMax * 100}%`, background: active.status === 'paused' ? '#f59e0b' : '#10b981' }} /></div><div className="mt-2 grid grid-cols-6 gap-1 sm:grid-cols-11">{STAGE_LABELS.map((label, index) => <div key={label} className="truncate text-center text-[9px]" style={{ color: index <= active.progress ? 'var(--text-secondary)' : 'var(--text-muted)' }}>{label}</div>)}</div>{active.semantic ? <div className="mt-2 text-[10px]" style={{ color: active.semantic.clustering === 'available' ? '#10b981' : 'var(--text-muted)' }}>Semantic planning: {active.semantic.planning} · clustering: {active.semantic.clustering} · {active.semantic.note}</div> : null}{busy ? <div className="mt-4 flex items-center gap-2 text-xs" style={{ color: 'var(--accent)' }}><span className="s-spinner" style={{ width: 14, height: 14 }} />Advancing one credit-bounded stage…</div> : null}{active.status === 'paused' || active.status === 'error' ? <div className="mt-4 flex items-center justify-between gap-3 rounded-lg p-3" style={{ background: active.status === 'paused' ? 'rgba(245,158,11,.08)' : 'var(--danger-light)' }}><div className="flex gap-2 text-xs"><PauseCircle size={16} />{active.error || 'Run paused at a safe resume point.'}</div><button onClick={resume} disabled={busy} className="s-btn s-btn-sm s-btn-secondary"><RefreshCw size={13} />Resume</button></div> : null}</section> : null}

          {candidates.length ? <>
            <section className="grid grid-cols-2 gap-3 sm:grid-cols-5">{[['Ads discovered', discoveredAds], ['Product clusters', candidates.length], ['Candidates remaining', candidates.filter(candidate => displayVerdict(candidate) !== 'REJECT').length], ['Deep validated', Math.min(active?.mode === 'standard' ? 2 : 3, candidates.filter(candidate => candidate.validation).length)], ['Credits used', `${actualUsage || active?.actualCredits || 0}/${active?.creditCap || creditCap}`]].map(([label, value]) => <div key={String(label)} className="rounded-xl p-3" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}><div className="text-[10px] uppercase" style={{ color: 'var(--text-muted)' }}>{label}</div><div className="mt-1 text-xl font-bold" style={{ color: 'var(--text)' }}>{value}</div></div>)}</section>
            {candidates.length < 10 ? <div className="rounded-xl p-3 text-xs" style={{ background: 'rgba(245,158,11,.08)', border: '1px solid rgba(245,158,11,.3)', color: '#f59e0b' }}>TrendTrack produced only {candidates.length} defensible product clusters. Sellora did not invent rows to reach ten.</div> : null}
            <div className="flex flex-wrap gap-2 rounded-xl p-3" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}><div className="flex gap-1">{(['all', 'TEST', 'WATCH', 'REJECT'] as const).map(item => <button key={item} onClick={() => setVerdictFilter(item)} className={`s-btn s-btn-xs ${verdictFilter === item ? 's-btn-primary' : 's-btn-ghost'}`}>{item} <span className="ml-1">{item === 'all' ? candidates.length : candidates.filter(candidate => displayVerdict(candidate) === item).length}</span></button>)}</div><input value={search} onChange={event => setSearch(event.target.value)} placeholder="Search products…" className="s-input ml-auto" style={{ maxWidth: 260 }} /></div>
            <section className="overflow-x-auto rounded-xl" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}><table className="s-table min-w-[1120px]"><thead><tr><th style={{ width: 56 }}></th><th>Product</th><th>Opportunity</th><th>Confidence</th><th>Why</th><th>Ads</th><th>Stores</th><th>Economics</th><th>Store</th><th>Market</th><th>Best Market</th><th></th></tr></thead><tbody>{filtered.map(candidate => <Fragment key={candidate.key}><tr onClick={() => setExpandedKey(expandedKey === candidate.key ? null : candidate.key)} style={{ cursor: 'pointer' }}><td><ProductImage src={candidate.imageUrl} name={candidate.name} /></td><td style={{ maxWidth: 260 }}><div className="text-sm font-semibold" style={{ color: 'var(--text)' }}>#{candidates.indexOf(candidate) + 1} {candidate.name}</div><div className="mt-1 flex flex-wrap items-center gap-1"><SignalBadge signal={signalFor(candidate)} label={displayVerdict(candidate)} /><span className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{candidate.maturity ?? '—'} · {candidate.trendDirection ?? 'UNKNOWN'}</span></div></td><td><strong className="text-lg" style={{ color: verdictColor(candidate) }}>{candidate.scores.total}</strong><div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>/100</div></td><td><strong>{confidenceScore(candidate)}</strong><div className="text-[10px]" style={{ color: candidate.confidence === 'HIGH' ? '#10b981' : 'var(--text-muted)' }}>{candidate.confidence}</div></td><td style={{ maxWidth: 250 }}><div className="line-clamp-3 text-xs" style={{ color: 'var(--text-secondary)' }}>{candidate.evidence.slice(0, 3).join(' · ')}</div></td><td className="text-center"><strong>{candidate.adCount}</strong><div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{candidate.creativeLaunchVelocity} new</div></td><td className="text-center"><strong>{storeCount(candidate)}</strong><div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>{advertiserCount(candidate)} adv.</div></td><td><span className="text-xs" style={{ color: candidate.feasibility?.economics === 'verified' ? '#10b981' : '#f59e0b' }}>{candidate.feasibility?.economics ?? 'unknown'}</span>{candidate.price ? <div className="text-[10px]">{candidate.price}</div> : null}</td><td>{candidate.landingPageUrl ? <a href={candidate.landingPageUrl} target="_blank" rel="noopener noreferrer" onClick={event => event.stopPropagation()} className="text-xs hover:underline" style={{ color: 'var(--accent)' }}>{candidate.domain || 'Visit →'}</a> : '—'}</td><td><span className="text-xs">{candidate.market}</span></td><td><BestMarketCell scan={marketScans[candidate.key]} progress={scanProgress[candidate.key]} fallback="" onScan={() => handleMarketScan(candidate)} /></td><td>{addedToPool.has(candidate.name.toLowerCase()) ? <span className="text-xs" style={{ color: '#10b981' }}>✓ Added</span> : <button onClick={event => { event.stopPropagation(); void handleAddToPool(candidate); }} className="s-btn s-btn-xs s-btn-accent-outline">+ Pool</button>}</td></tr>{expandedKey === candidate.key ? <tr><td colSpan={12} style={{ padding: 0 }}><CandidateDetail candidate={candidate} onAdOpen={setSelectedAd} /></td></tr> : null}</Fragment>)}</tbody></table>{!filtered.length ? <div className="p-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>No products match the current filter.</div> : null}</section>
          </> : null}
        </div>

        <aside className="space-y-4"><div className="rounded-xl p-4" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}><div className="mb-3 flex items-center justify-between"><h3 className="text-sm font-semibold">Recent runs</h3><button onClick={refreshRuns} className="s-btn s-btn-xs s-btn-ghost"><RefreshCw size={13} /></button></div><div className="space-y-2">{runs.length ? runs.map(run => <button key={run.id} onClick={() => { setCreditCap(Math.min(250, run.creditCap)); setMode(run.mode || 'deep'); setMonth(run.month); setMonthEnd(run.monthEnd || run.month); void loadRun(run.id).catch(cause => setError(cause.message)); }} className="w-full rounded-lg p-3 text-left" style={{ background: active?.id === run.id ? 'var(--accent-light)' : 'var(--surface-2)', border: `1px solid ${active?.id === run.id ? 'var(--accent)' : 'transparent'}` }}><div className="flex justify-between gap-2"><span className="truncate text-xs font-semibold">{run.niche}</span><span className="text-[9px] uppercase">{run.status}</span></div><div className="mt-1 flex justify-between text-[10px]" style={{ color: 'var(--text-muted)' }}><span>{run.market} · {run.month}</span><span>{run.candidates.length} products</span></div></button>) : <div className="py-5 text-center text-xs" style={{ color: 'var(--text-muted)' }}>No TrendTrack runs yet.</div>}</div></div><div className="rounded-xl p-4 text-xs" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}><div className="mb-2 flex items-center gap-2 font-semibold" style={{ color: 'var(--text)' }}><Clock3 size={14} />Credit safety</div><ul className="space-y-2"><li>• 250-credit hard planning ceiling</li><li>• Endpoint reservation before dispatch</li><li>• Actual balance-delta ledger</li><li>• 24-hour positive-result cache</li><li>• Safe persisted pause and resume</li></ul></div><div className="rounded-xl p-4 text-xs" style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}><div className="mb-2 flex items-center gap-2 font-semibold" style={{ color: 'var(--text)' }}><Store size={14} />Decision policy</div><p>Opportunity ranks products. Confidence measures evidence. Unknown economics stays WATCH; safety, policy, or shipping blockers force REJECT.</p><div className="mt-3 flex items-center gap-2"><TrendingUp size={14} />HIGH requires 3 advertisers + 2 stores.</div></div></aside>
      </div>
    </div>
  );
}
