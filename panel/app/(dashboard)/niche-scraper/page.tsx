'use client';

/* Sellora Niche Scraper — V2
   Problem-first product intelligence engine.

   Two tabs at the top:
     Explore Products  →  V2 pipeline (this rewrite)
     TrendTrack        →  WinningProductsPanel (unchanged)

   The Explore tab is stateful — it drives a research_run through the /v2/run
   state machine, polls status until the pipeline lands on COMPLETED / FAILED /
   CANCELLED, then reads /v2/products for scored opportunities.

   Score presentation follows the dropshipping-sellora-ai-mentor rubric:
   every product carries a 0-100 final score, per-gate 1-5 (with nulls
   labelled "pending Phase X"), hard-stops surfaced, and a mentor verdict
   (TEST_NOW / STRONG_TEST / WATCH / REJECT). */

import { useState, useCallback, useEffect, useRef, Fragment } from 'react';
import { useTranslation } from '@/lib/i18n';
import TopBar from '@/components/TopBar';
import WinningProductsPanel from '@/components/niche-scraper/WinningProductsPanel';

/* ─── Constants ─────────────────────────────────────────────── */

const COUNTRIES = [
  { code: 'US', label: 'United States', flag: '🇺🇸' },
  { code: 'GB', label: 'United Kingdom', flag: '🇬🇧' },
  { code: 'DE', label: 'Germany',        flag: '🇩🇪' },
  { code: 'FR', label: 'France',         flag: '🇫🇷' },
  { code: 'AU', label: 'Australia',      flag: '🇦🇺' },
  { code: 'CA', label: 'Canada',         flag: '🇨🇦' },
  { code: 'IT', label: 'Italy',          flag: '🇮🇹' },
  { code: 'ES', label: 'Spain',          flag: '🇪🇸' },
  { code: 'TR', label: 'Türkiye',        flag: '🇹🇷' },
];

/* Approved niches from the mentor skill — banned categories are omitted. */
const NICHES = [
  'pets', 'baby', 'maternity', 'parenting',
  'pain-relief', 'orthopedics',
  'beauty-tools', 'skincare',
  'home', 'kitchen', 'home-gadgets',
  'fitness', 'wfh-ergonomics',
  'automotive', 'car-accessories',
  'travel', 'gardening', 'garden-outdoor',
  'kids-education', 'educational-toys',
];

const DEPTHS: Array<{ value: 1 | 2 | 3; label: string; hint: string }> = [
  { value: 1, label: 'Fast',   hint: '~4 problems/niche · 3 queries/problem · 10 ads/probe' },
  { value: 2, label: 'Normal', hint: '~8 problems/niche · 4-6 queries · 15 ads/probe' },
  { value: 3, label: 'Deep',   hint: '~14 problems/niche · 8 queries · 20 ads/probe' },
];

const BUDGET_MARKS = [0.5, 1, 2, 5];

/* ─── Types (mirror /v2/products + /v2/run shapes) ─────────── */

type StageStatus = 'pending' | 'running' | 'done' | 'failed' | 'skipped';
type Verdict = 'TEST_NOW' | 'STRONG_TEST' | 'WATCH' | 'REJECT' | 'PENDING';

interface StageRow {
  run_id: number;
  stage: string;
  status: StageStatus;
  started_at: string | null;
  completed_at: string | null;
  progress: Record<string, unknown>;
  cost_usd: number;
  error: string | null;
  attempts: number;
}

interface RunRow {
  id: number;
  country: string;
  niches: string[];
  depth: 1 | 2 | 3;
  budget_usd: number;
  spent_usd: number;
  reserved_usd: number;
  state: string;
  current_stage: string | null;
  error: string | null;
  created_at: string;
  completed_at: string | null;
}

interface BudgetState { budget: number; spent: number; reserved: number; remaining: number; }
type CostsByProvider = Record<string, number>;

/* /v2/run/details response shape. Small tables the UI renders directly
   under the stage stepper so the user can see what each stage produced. */
interface PipelineProblem {
  id: number; niche: string; name: string; summary: string;
  painLevel: number; commercialPotential: number;
  trendDirection: string | null; confidence: number;
  accepted: boolean; rejectReason: string | null;
}
interface PipelineQuery {
  id: number; query: string; type: string; priority: number;
  language: string; problem: string; niche: string;
}
interface PipelineCluster {
  id: number; name: string; adCount: number;
  distinctDomains: number; distinctPages: number;
  medianAdAge: number | null; shortlisted: boolean; image: string | null;
}
interface PipelineDetails {
  counts: { problems: number; queries: number; clusters: number; shortlisted: number };
  probeSummary: Record<string, { count: number; spent: number; ads: number }>;
  problems: PipelineProblem[];
  queries: PipelineQuery[];
  clusters: PipelineCluster[];
}

interface ScoredProduct {
  id: number;
  name: string;
  category: string | null;
  cjPid: string | null;
  image: string | null;
  storeUrl: string | null;
  metaAdLibraryUrl: string;
  adCount: number;
  distinctDomains: number;
  distinctPages: number;
  medianAdAge: number | null;
  clusterConfidence: number;
  adAgeSample: number[];
  score: {
    final: number | null;
    raw: number | null;
    saturationPenalty: number;
    verdict: Verdict;
    gates: Record<'g1'|'g2'|'g3'|'g4'|'g5'|'g6'|'g7', number | null>;
    hardStops: string[];
    topReasons: string[];
    evidence: Record<string, unknown>;
    nextAction: string | null;
  };
  supplier: { cogs: number; method: string; url: string } | null;
  economics: { sellPrice: number; markup: number | null; contribution: number | null; maxCac: number | null } | null;
  problem: { name: string; summary: string; painLevel: number | null; trendDirection: string | null } | null;
}

/* ─── Verdict styling ──────────────────────────────────────── */

const VERDICT_STYLE: Record<Verdict, { bg: string; color: string; label: string; emoji: string }> = {
  TEST_NOW:    { bg: 'rgba(16,185,129,0.15)', color: '#10b981', label: 'TEST NOW',    emoji: '🔥' },
  STRONG_TEST: { bg: 'rgba(59,130,246,0.15)', color: '#3b82f6', label: 'STRONG TEST', emoji: '🟢' },
  WATCH:       { bg: 'rgba(245,158,11,0.15)', color: '#f59e0b', label: 'WATCH',       emoji: '🟡' },
  REJECT:      { bg: 'rgba(239,68,68,0.15)',  color: '#ef4444', label: 'REJECT',      emoji: '🔴' },
  PENDING:     { bg: 'rgba(148,163,184,0.15)', color: '#64748b', label: 'PENDING',    emoji: '⏳' },
};

/* Human-readable stage labels for the stepper. */
const STAGE_LABELS: Record<string, string> = {
  PROBLEM_RESEARCH:    '1. Problem Research',
  SEARCH_PACK:         '2. Search Terms',
  META_PROBE:          '3. Scraping Meta Ads',
  NORMALIZATION:       '4. Cleanup + Blocklist',
  CLUSTERING:          '5. Grouping Products',
  BRAND_FILTER:        '6. Filtering Brands',
  RISK_ANALYSIS:       '7. Landing + Shopify Pull',
  SUPPLIER_ANALYSIS:   '8. Supplier Match',
  ECONOMICS_ANALYSIS:  '9. Economics',
  SCORING:             '10. Ranking',
  MOMENTUM_SNAPSHOT:   '11. Snapshot',
};

/* ─── Page ──────────────────────────────────────────────────── */

export default function NicheScraperPage() {
  const { t } = useTranslation();
  const [libraryTab, setLibraryTab] = useState<'explore' | 'winning'>('explore');

  return (
    <div>
      <TopBar
        title={t('nicheScraper.title')}
        subtitle={libraryTab === 'explore'
          ? 'Problem-first product intelligence · mentor-rubric scoring'
          : 'TrendTrack · evidence-first winner validation'}
      />

      <div className="px-4 pt-4 sm:px-7">
        <div className="inline-flex rounded-xl p-1" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
          {([
            { key: 'explore' as const, label: 'Explore Products' },
            { key: 'winning' as const, label: 'TrendTrack' },
          ]).map(item => (
            <button
              key={item.key}
              onClick={() => setLibraryTab(item.key)}
              className="rounded-lg px-4 py-2 text-sm font-semibold transition-all"
              style={{
                background: libraryTab === item.key ? 'var(--surface)' : 'transparent',
                color: libraryTab === item.key ? 'var(--accent)' : 'var(--text-muted)',
                boxShadow: libraryTab === item.key ? '0 1px 3px rgba(0,0,0,.12)' : 'none',
              }}
            >
              {item.label}
            </button>
          ))}
        </div>
      </div>

      {libraryTab === 'winning' ? <WinningProductsPanel /> : <ExploreTab />}
    </div>
  );
}

/* ─── Explore tab ──────────────────────────────────────────── */

/* localStorage key for the in-flight run id — lets a user close the tab
   and come back without losing the pipeline's progress. Server keeps
   running the current stage regardless of the client; on remount the
   client picks up wherever the state machine left off. */
const RUN_KEY = 'sellora.v2.currentRunId';

function ExploreTab() {
  const [country, setCountry] = useState('US');
  const [niches, setNiches] = useState<string[]>(['pets']);
  const [depth, setDepth] = useState<1 | 2 | 3>(2);
  const [budget, setBudget] = useState(1);

  const [runId, setRunId] = useState<number | null>(null);
  const [run, setRun] = useState<RunRow | null>(null);
  const [stages, setStages] = useState<StageRow[]>([]);
  const [details, setDetails] = useState<PipelineDetails | null>(null);
  const [budgetState, setBudgetState] = useState<BudgetState | null>(null);
  const [costsByProvider, setCostsByProvider] = useState<CostsByProvider>({});
  const [products, setProducts] = useState<ScoredProduct[]>([]);
  const [verdictCounts, setVerdictCounts] = useState<Record<string, number>>({});
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);
  const [expandedId, setExpandedId] = useState<number | null>(null);
  const [pooled, setPooled] = useState<Set<number>>(new Set());
  const [showRejected, setShowRejected] = useState(false);

  const abortRef = useRef(false);

  /* Resume on mount: if there's a persisted runId, pick up its state.
     The dispatcher loop below will drive it forward from where it is. */
  useEffect(() => {
    const stored = typeof window !== 'undefined' ? window.localStorage.getItem(RUN_KEY) : null;
    if (stored) {
      const id = Number(stored);
      if (Number.isFinite(id)) setRunId(id);
    }
  }, []);

  const toggleNiche = (n: string) => {
    setNiches(prev => prev.includes(n) ? prev.filter(x => x !== n) : [...prev, n]);
  };

  const startRun = useCallback(async () => {
    if (starting || niches.length === 0) return;
    setStarting(true);
    setError(null);
    setProducts([]);
    setStages([]);
    setRun(null);
    setBudgetState(null);
    setRunId(null);
    abortRef.current = false;

    try {
      const res = await fetch('/api/niche-scraper/v2/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ country, niches, depth, budgetUsd: budget }),
      });
      const data = await res.json() as { runId?: number; run?: RunRow; error?: string };
      if (!res.ok || data.error || !data.runId) {
        setError(data.error ?? 'Failed to start run');
        setStarting(false);
        return;
      }
      setRunId(data.runId);
      setRun(data.run ?? null);
      if (typeof window !== 'undefined') {
        window.localStorage.setItem(RUN_KEY, String(data.runId));
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setStarting(false);
    }
  }, [country, niches, depth, budget, starting]);

  /* Explicit clear: wipes the persisted run and returns to setup view. */
  const clearRun = useCallback(() => {
    abortRef.current = true;
    setRunId(null);
    setRun(null);
    setStages([]);
    setProducts([]);
    setVerdictCounts({});
    setBudgetState(null);
    setCostsByProvider({});
    setError(null);
    if (typeof window !== 'undefined') {
      window.localStorage.removeItem(RUN_KEY);
    }
  }, []);

  /* Drive the pipeline. One POST ?action=next per tick until terminal.
     Independent of the status GET so a slow stage doesn't starve UI updates. */
  useEffect(() => {
    if (!runId) return;
    abortRef.current = false;
    let cancelled = false;

    (async () => {
      let idle = 0;
      /* eslint-disable-next-line no-constant-condition */
      while (!cancelled && !abortRef.current) {
        try {
          const statusRes = await fetch(`/api/niche-scraper/v2/run?runId=${runId}`);
          const status = await statusRes.json() as {
            run?: RunRow; stages?: StageRow[]; budget?: BudgetState;
            costsByProvider?: CostsByProvider; error?: string;
          };
          if (!statusRes.ok || status.error) {
            setError(status.error ?? `HTTP ${statusRes.status}`);
            break;
          }
          if (status.run) setRun(status.run);
          if (status.stages) setStages(status.stages);
          if (status.budget) setBudgetState(status.budget);
          if (status.costsByProvider) setCostsByProvider(status.costsByProvider);

          /* Expose runId globally so the Export-CSV link inside a child
             component can reach it without prop-drilling. */
          if (typeof window !== 'undefined') {
            (window as unknown as { __sellora_run_id?: number }).__sellora_run_id = runId;
          }

          if (status.run && ['COMPLETED', 'FAILED', 'CANCELLED'].includes(status.run.state)) {
            await loadProducts(runId, setProducts, setVerdictCounts);
            break;
          }

          /* Also load products periodically so partial results appear
             while the pipeline is still running — user can watch scores
             land instead of staring at a blank grid. */
          if (status.run?.state === 'SCORING') {
            await loadProducts(runId, setProducts, setVerdictCounts);
          }

          /* Live pipeline details — refresh every tick so problems and
             queries show up right after their stages complete. Cheap
             query (max ~400 small rows). */
          await loadDetails(runId, setDetails);

          /* Advance one stage. If the router returns a `deferred` note
             the same stage is still running — small idle backoff to avoid
             hammering the Vercel function. */
          const nextRes = await fetch(
            `/api/niche-scraper/v2/run?runId=${runId}&action=next`,
            { method: 'POST' },
          );
          const nextData = await nextRes.json() as {
            terminal?: boolean; stage?: string; error?: string;
            outcome?: { done: boolean; note?: string };
          };
          if (nextData.error) {
            setError(`Stage ${nextData.stage}: ${nextData.error}`);
          }
          if (nextData.terminal) {
            await loadProducts(runId, setProducts, setVerdictCounts);
            break;
          }
          if (nextData.outcome?.done === false) {
            idle = Math.min(idle + 1, 6);
          } else {
            idle = 0;
          }
          await new Promise(r => setTimeout(r, 800 + idle * 400));
        } catch (e) {
          setError((e as Error).message);
          break;
        }
      }
    })();

    return () => { cancelled = true; abortRef.current = true; };
  }, [runId]);

  const cancel = useCallback(async () => {
    if (!runId) return;
    abortRef.current = true;
    try {
      await fetch(`/api/niche-scraper/v2/run?runId=${runId}&action=cancel`, { method: 'POST' });
    } catch { /* ignore */ }
  }, [runId]);

  const addToPool = useCallback(async (p: ScoredProduct) => {
    try {
      const res = await fetch('/api/niche-scraper/pool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          product_name: p.name,
          product_image: p.image,
          score: p.score.final ?? 0,
          signal: mapVerdictToSignal(p.score.verdict),
          why: p.score.topReasons.join(' · '),
          ad_count: p.adCount,
          replication_count: p.distinctPages,
          days_running: p.medianAdAge ?? 0,
          store_link: p.supplier?.url ?? '',
          store_domain: '',
          current_marketplace: country,
          recommended_marketplace: country,
          page_name: '',
          page_likes: 0,
          ad_copy: p.problem?.summary ?? '',
          ad_library_url: '',
          meta_json: JSON.stringify({
            v2: true,
            runId, gates: p.score.gates, verdict: p.score.verdict,
            hardStops: p.score.hardStops, evidence: p.score.evidence,
            supplier: p.supplier, economics: p.economics,
            problem: p.problem,
          }),
        }),
      });
      if (res.ok) {
        setPooled(prev => new Set(prev).add(p.id));
      } else {
        const data = await res.json().catch(() => ({})) as { error?: string };
        setError(data.error ?? 'Could not add to pool');
      }
    } catch (e) {
      setError((e as Error).message);
    }
  }, [country, runId]);

  const running = !!run && !['COMPLETED', 'FAILED', 'CANCELLED'].includes(run.state);
  const canStart = !running && niches.length > 0;

  return (
    <div style={{ padding: '24px 28px', maxWidth: 1400 }}>
      {/* ─── Config ─── */}
      <section className="rounded-xl mb-6" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
        <ConfigBlock label="Market">
          <div className="flex flex-wrap gap-2">
            {COUNTRIES.map(c => (
              <ChoiceChip
                key={c.code}
                active={country === c.code}
                onClick={() => setCountry(c.code)}
                disabled={running}
              >
                <span className="mr-1.5">{c.flag}</span>{c.label}
              </ChoiceChip>
            ))}
          </div>
        </ConfigBlock>

        <ConfigBlock label={`Niches (${niches.length} selected)`}>
          {/* Quick-pick row: select all, clear, or the "Trending" pseudo-mode
              which asks Problem Radar to hunt HOT problems across every
              approved niche rather than one specific vertical. */}
          <div className="flex flex-wrap gap-2 mb-3">
            <button
              onClick={() => setNiches([...NICHES])}
              disabled={running}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer"
              style={{
                background: niches.length === NICHES.length ? 'var(--accent-light)' : 'var(--surface-2)',
                color: niches.length === NICHES.length ? 'var(--accent)' : 'var(--text-secondary)',
                border: `1.5px solid ${niches.length === NICHES.length ? 'var(--accent)' : 'var(--border)'}`,
                opacity: running ? 0.5 : 1,
              }}
            >
              ✓ All Niches
            </button>
            <button
              onClick={() => setNiches(['trending'])}
              disabled={running}
              className="rounded-lg px-3 py-1.5 text-xs font-semibold cursor-pointer"
              style={{
                background: niches.length === 1 && niches[0] === 'trending' ? 'var(--accent-light)' : 'var(--surface-2)',
                color: niches.length === 1 && niches[0] === 'trending' ? '#f97316' : 'var(--text-secondary)',
                border: `1.5px solid ${niches.length === 1 && niches[0] === 'trending' ? '#f97316' : 'var(--border)'}`,
                opacity: running ? 0.5 : 1,
              }}
              title="Ask Problem Radar to find HOT trending problems across ALL niches — no vertical constraint"
            >
              🔥 Trending Now
            </button>
            {niches.length > 0 && (
              <button
                onClick={() => setNiches([])}
                disabled={running}
                className="rounded-lg px-3 py-1.5 text-xs cursor-pointer"
                style={{ background: 'transparent', color: 'var(--text-muted)', border: '1px solid var(--border)', opacity: running ? 0.5 : 1 }}
              >
                Clear
              </button>
            )}
          </div>
          <div className="flex flex-wrap gap-2">
            {NICHES.map(n => (
              <ChoiceChip
                key={n}
                active={niches.includes(n)}
                onClick={() => toggleNiche(n)}
                disabled={running}
              >
                {n}
              </ChoiceChip>
            ))}
          </div>
        </ConfigBlock>

        <ConfigBlock label="Research depth">
          <div className="flex flex-wrap gap-2">
            {DEPTHS.map(d => (
              <button
                key={d.value}
                disabled={running}
                onClick={() => setDepth(d.value)}
                className="rounded-lg px-4 py-2.5 text-sm font-medium transition-all text-left"
                style={{
                  background: depth === d.value ? 'var(--accent-light)' : 'var(--surface)',
                  border: `1.5px solid ${depth === d.value ? 'var(--accent)' : 'var(--border)'}`,
                  color: depth === d.value ? 'var(--accent)' : 'var(--text-secondary)',
                  opacity: running ? 0.5 : 1,
                }}
              >
                <div className="font-bold">{d.label}</div>
                <div className="text-[11px] mt-0.5" style={{ color: 'var(--text-muted)' }}>{d.hint}</div>
              </button>
            ))}
          </div>
        </ConfigBlock>

        <ConfigBlock label={`Research budget: $${budget.toFixed(2)}`}>
          <div className="flex items-center gap-3">
            <input
              type="range" min={0.5} max={5} step={0.25}
              value={budget}
              disabled={running}
              onChange={e => setBudget(Number(e.target.value))}
              className="flex-1"
              style={{ accentColor: 'var(--accent)' }}
            />
            <div className="flex gap-1.5">
              {BUDGET_MARKS.map(m => (
                <button
                  key={m}
                  disabled={running}
                  onClick={() => setBudget(m)}
                  className="text-xs rounded px-2 py-1"
                  style={{
                    background: Math.abs(budget - m) < 0.01 ? 'var(--accent-light)' : 'var(--surface-2)',
                    color: Math.abs(budget - m) < 0.01 ? 'var(--accent)' : 'var(--text-secondary)',
                    border: '1px solid var(--border)',
                  }}
                >${m.toFixed(2)}</button>
              ))}
            </div>
          </div>
          <div className="text-xs mt-2" style={{ color: 'var(--text-muted)' }}>
            Hard ceiling on everything the run spends. When exhausted, stages downgrade gracefully — they never overspend.
          </div>
        </ConfigBlock>

        <div className="p-5 flex gap-3">
          {!running ? (
            <button
              onClick={startRun}
              disabled={!canStart || starting}
              className="s-btn s-btn-accent"
            >
              {starting ? 'Creating run…' : `Start research (${niches.length} niche${niches.length === 1 ? '' : 's'}, ${country}, $${budget.toFixed(2)})`}
            </button>
          ) : (
            <button onClick={cancel} className="s-btn s-btn-danger">Cancel run</button>
          )}
          {run && (
            <div className="text-xs self-center" style={{ color: 'var(--text-muted)' }}>
              Run #{run.id} · {run.state}
            </div>
          )}
        </div>
      </section>

      {/* ─── Error ─── */}
      {/* Two error surfaces:
          - `error` = local state (network/API call error)
          - `run.error` = stage-declared critical error persisted to DB by
            the dispatcher (e.g. Claude auth failure). Distinct because
            the pipeline can COMPLETE while any single stage self-reports
            a critical reason for zero output. */}
      {(error || run?.error) && (
        <div className="rounded-xl px-4 py-3 mb-4" style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', color: '#ef4444' }}>
          {error && <div>{error}</div>}
          {run?.error && !error && <div>{run.error}</div>}
        </div>
      )}

      {/* ─── Live pipeline + budget ─── */}
      {run && (
        <div className="grid gap-4 mb-4" style={{ gridTemplateColumns: 'minmax(0, 1fr) 320px' }}>
          <PipelineStepper stages={stages} run={run} />
          {budgetState && <BudgetWidget state={budgetState} costsByProvider={costsByProvider} />}
        </div>
      )}

      {/* ─── Pipeline data (what each stage actually produced) ─── */}
      {run && details && (details.counts.problems > 0 || details.counts.queries > 0 || details.counts.clusters > 0) && (
        <PipelineDataPanel details={details} />
      )}

      {/* ─── Results ─── */}
      {products.length > 0 && (
        <ResultsGrid
          products={products}
          verdictCounts={verdictCounts}
          expandedId={expandedId}
          onExpand={setExpandedId}
          onAddToPool={addToPool}
          pooled={pooled}
          showRejected={showRejected}
          onToggleShowRejected={() => setShowRejected(v => !v)}
          onClear={clearRun}
          runComplete={run?.state === 'COMPLETED'}
        />
      )}

      {run?.state === 'COMPLETED' && products.length === 0 && (
        <EmptyState country={country} niches={niches} onClear={clearRun} />
      )}
    </div>
  );
}

/* ─── Sub-components ───────────────────────────────────────── */

function ConfigBlock({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="p-5" style={{ borderBottom: '1px solid var(--border)' }}>
      <div className="text-sm font-semibold mb-3" style={{ color: 'var(--text)' }}>{label}</div>
      {children}
    </div>
  );
}

function ChoiceChip({
  active, disabled, onClick, children,
}: { active: boolean; disabled?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className="rounded-lg px-3 py-1.5 text-sm font-medium transition-all cursor-pointer"
      style={{
        background: active ? 'var(--accent-light)' : 'var(--surface)',
        border: `1.5px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
        color: active ? 'var(--accent)' : 'var(--text-secondary)',
        opacity: disabled ? 0.5 : 1,
      }}
    >
      {children}
    </button>
  );
}

function PipelineStepper({ stages, run }: { stages: StageRow[]; run: RunRow }) {
  return (
    <div className="rounded-xl p-5" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
      <div className="flex items-center justify-between mb-3">
        <div className="text-sm font-semibold" style={{ color: 'var(--text)' }}>Pipeline</div>
        <div className="text-xs" style={{ color: 'var(--text-muted)' }}>
          {run.state}{run.current_stage ? ` · ${STAGE_LABELS[run.current_stage] ?? run.current_stage}` : ''}
        </div>
      </div>
      <div className="flex flex-col gap-1.5">
        {Object.entries(STAGE_LABELS).map(([stage, label]) => {
          const row = stages.find(s => s.stage === stage);
          const status = row?.status ?? 'pending';
          return (
            <div key={stage} className="flex items-center gap-3 text-xs">
              <StageIcon status={status} />
              <div className="flex-1 min-w-0 truncate">
                <span style={{ color: status === 'pending' ? 'var(--text-muted)' : 'var(--text)' }}>{label}</span>
                {row && Object.keys(row.progress).length > 0 && (
                  <span className="ml-2 font-mono" style={{ color: 'var(--text-muted)' }}>
                    {progressBrief(row.progress)}
                  </span>
                )}
              </div>
              {row && row.cost_usd > 0 && (
                <span className="font-mono text-[10px]" style={{ color: 'var(--text-muted)' }}>
                  ${row.cost_usd.toFixed(3)}
                </span>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}

function StageIcon({ status }: { status: StageStatus }) {
  if (status === 'done')    return <span style={{ color: '#10b981' }}>✓</span>;
  if (status === 'running') return <span className="s-spinner" style={{ width: 12, height: 12 }} />;
  if (status === 'failed')  return <span style={{ color: '#ef4444' }}>✗</span>;
  if (status === 'skipped') return <span style={{ color: '#94a3b8' }}>—</span>;
  return <span style={{ color: 'var(--text-muted)' }}>○</span>;
}

function progressBrief(progress: Record<string, unknown>): string {
  const parts: string[] = [];
  for (const k of ['problemsAccepted', 'queriesGenerated', 'probes', 'killed', 'kept', 'expanded',
                    'normalized', 'clusters', 'brandLike', 'dropshipLike',
                    'operators', 'merges', 'matched', 'observed', 'priced', 'hardStopped',
                    'graded', 'downloaded', 'downloadFailed',
                    'mined', 'totalAngles', 'avgAngles',
                    'snapshots', 'withFingerprint',
                    'assessed', 'scored', 'testNow']) {
    if (k in progress) parts.push(`${k}=${progress[k]}`);
  }
  return parts.join(' ');
}

function BudgetWidget({ state, costsByProvider }: { state: BudgetState; costsByProvider: CostsByProvider }) {
  const pct = state.budget === 0 ? 0 : Math.min(100, (state.spent / state.budget) * 100);
  const providers = Object.entries(costsByProvider).filter(([, v]) => v > 0);
  return (
    <div className="rounded-xl p-5" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
      <div className="text-sm font-semibold mb-3" style={{ color: 'var(--text)' }}>Budget</div>
      <div className="text-2xl font-bold" style={{ color: 'var(--text)' }}>
        ${state.spent.toFixed(3)} <span className="text-sm" style={{ color: 'var(--text-muted)' }}>/ ${state.budget.toFixed(2)}</span>
      </div>
      <div className="mt-2 h-2 rounded-full overflow-hidden" style={{ background: 'var(--surface-2)' }}>
        <div style={{ width: `${pct}%`, height: '100%', background: pct >= 90 ? '#ef4444' : 'var(--accent)', transition: 'width 300ms' }} />
      </div>
      <div className="text-xs mt-1" style={{ color: 'var(--text-muted)' }}>
        Remaining ${state.remaining.toFixed(3)}{state.reserved > 0 && ` · reserved $${state.reserved.toFixed(3)}`}
      </div>
      {providers.length > 0 && (
        <div className="mt-3 pt-3 border-t" style={{ borderColor: 'var(--border)' }}>
          <div className="text-[10px] uppercase tracking-wide mb-1.5" style={{ color: 'var(--text-muted)' }}>By provider</div>
          {providers.map(([p, v]) => (
            <div key={p} className="flex justify-between text-xs">
              <span style={{ color: 'var(--text-secondary)' }}>{p}</span>
              <span className="font-mono" style={{ color: 'var(--text)' }}>${v.toFixed(4)}</span>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function ResultsGrid({
  products, verdictCounts, expandedId, onExpand, onAddToPool, pooled,
  showRejected, onToggleShowRejected, onClear, runComplete,
}: {
  products: ScoredProduct[];
  verdictCounts: Record<string, number>;
  expandedId: number | null;
  onExpand: (id: number | null) => void;
  onAddToPool: (p: ScoredProduct) => void;
  pooled: Set<number>;
  showRejected: boolean;
  onToggleShowRejected: () => void;
  onClear: () => void;
  runComplete: boolean;
}) {
  /* Global verdict counts (from ALL scored, not just top-20). */
  const testNow = verdictCounts['TEST_NOW'] ?? 0;
  const strong = verdictCounts['STRONG_TEST'] ?? 0;
  const watch = verdictCounts['WATCH'] ?? 0;
  const reject = verdictCounts['REJECT'] ?? 0;

  /* Filter: hide REJECTs unless user explicitly asks — cuts noise
     dramatically on typical runs where most candidates fail hard-stops. */
  const visible = showRejected ? products : products.filter(p => p.score.verdict !== 'REJECT');

  return (
    <section>
      <div className="flex items-center gap-3 mb-4 flex-wrap">
        <div className="text-lg font-bold" style={{ color: 'var(--text)' }}>
          Top {products.length}
        </div>
        <div className="flex gap-2 text-xs">
          <StatChip label="🔥 TEST" value={testNow} color="#10b981" />
          <StatChip label="🟢 STRONG" value={strong} color="#3b82f6" />
          <StatChip label="🟡 WATCH"  value={watch}  color="#f59e0b" />
          <StatChip label="🔴 REJECT" value={reject} color="#ef4444" />
        </div>
        <div className="ml-auto flex gap-2">
          <button
            onClick={onToggleShowRejected}
            className="text-xs rounded px-2 py-1"
            style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
          >
            {showRejected ? 'Hide rejected' : `Show rejected (${products.length - visible.length})`}
          </button>
          <a
            href={`/api/niche-scraper/v2/products/csv?runId=${products[0]?.id ? products[0].id : ''}${''}`}
            onClick={e => {
              /* runId is on the run, not on individual products — patched
                 in the wrapper below via runId prop. */
              e.preventDefault();
              const runId = (window as unknown as { __sellora_run_id?: number }).__sellora_run_id;
              if (runId) window.location.href = `/api/niche-scraper/v2/products/csv?runId=${runId}`;
            }}
            className="text-xs rounded px-2 py-1"
            style={{ background: 'var(--accent-light)', color: 'var(--accent)', border: '1px solid var(--accent)' }}
          >
            📥 Export CSV
          </a>
          {runComplete && (
            <button
              onClick={onClear}
              className="text-xs rounded px-2 py-1"
              style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
            >
              Clear results
            </button>
          )}
        </div>
      </div>

      <div className="flex flex-col gap-2">
        {visible.map(p => (
          <ProductCard
            key={p.id}
            product={p}
            expanded={expandedId === p.id}
            onExpand={() => onExpand(expandedId === p.id ? null : p.id)}
            onAddToPool={() => onAddToPool(p)}
            isPooled={pooled.has(p.id)}
          />
        ))}
      </div>
    </section>
  );
}

function StatChip({ label, value, color }: { label: string; value: number; color: string }) {
  return (
    <div className="rounded px-2 py-0.5" style={{ background: `${color}22`, color }}>
      {label} <b>{value}</b>
    </div>
  );
}

function ProductCard({
  product, expanded, onExpand, onAddToPool, isPooled,
}: {
  product: ScoredProduct;
  expanded: boolean;
  onExpand: () => void;
  onAddToPool: () => void;
  isPooled: boolean;
}) {
  const v = VERDICT_STYLE[product.score.verdict];
  const final = product.score.final ?? 0;

  return (
    <div className="rounded-xl overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
      <div className="p-4 flex gap-4">
        {product.image ? (
          <img src={product.image} alt={product.name}
               className="rounded-lg object-cover flex-shrink-0"
               style={{ width: 96, height: 96 }} />
        ) : (
          <div className="rounded-lg flex-shrink-0 flex items-center justify-center"
               style={{ width: 96, height: 96, background: 'var(--surface-2)', color: 'var(--text-muted)' }}>
            no image
          </div>
        )}

        <div className="flex-1 min-w-0">
          <div className="flex items-start gap-3">
            <div className="flex-1 min-w-0">
              <div className="text-base font-bold truncate" style={{ color: 'var(--text)' }}>
                {product.name}
              </div>
              {product.problem && (
                <div className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                  Problem: {product.problem.name}
                </div>
              )}
            </div>
            <div className="text-right">
              <div className="inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-xs font-bold"
                   style={{ background: v.bg, color: v.color }}>
                {v.emoji} {v.label}
              </div>
              <div className="text-2xl font-bold mt-1" style={{ color: 'var(--text)' }}>
                {final.toFixed(0)}<span className="text-sm" style={{ color: 'var(--text-muted)' }}>/100</span>
              </div>
            </div>
          </div>

          <div className="mt-2 flex flex-wrap gap-2 text-xs">
            <span className="s-badge s-badge-muted">{product.adCount} ads</span>
            <OperatorBadge product={product} />
            {product.medianAdAge !== null && (
              <span className="s-badge s-badge-muted">{product.medianAdAge}d median age</span>
            )}
            <BrandRiskBadge product={product} />
            <CreativeHookBadge product={product} />
            <AngleBadge product={product} />
            <MomentumBadge product={product} />
            {product.economics && product.economics.sellPrice > 0 && (
              <PriceBadge product={product} />
            )}
            {product.economics && product.economics.markup !== null && (
              <span className="s-badge s-badge-accent">{product.economics.markup.toFixed(2)}× markup</span>
            )}
            {product.economics && product.economics.contribution !== null && (
              <span className="s-badge s-badge-accent">${product.economics.contribution.toFixed(2)} contrib</span>
            )}
            {product.supplier && (
              <span className="s-badge s-badge-muted">
                {product.supplier.method === 'image' ? '📷 supplier confirmed' : 'title match'}
                {product.supplier.cogs > 0 && ` · $${product.supplier.cogs.toFixed(2)} COGS`}
              </span>
            )}
          </div>

          {product.score.hardStops.length > 0 && (
            <div className="mt-2 text-xs px-2 py-1 rounded" style={{ background: 'rgba(239,68,68,0.1)', color: '#ef4444' }}>
              Hard-stop: {product.score.hardStops.join(', ')}
            </div>
          )}

          <div className="mt-3 flex gap-2">
            <button onClick={onExpand} className="s-btn s-btn-xs s-btn-ghost">
              {expanded ? 'Hide breakdown' : 'Show breakdown'}
            </button>
            <button
              onClick={onAddToPool}
              disabled={isPooled}
              className={`s-btn s-btn-xs ${isPooled ? 's-btn-secondary' : 's-btn-accent-outline'}`}
            >
              {isPooled ? '✓ In pool' : '+ Add to pool'}
            </button>
            {product.supplier?.url && (
              <a href={product.supplier.url} target="_blank" rel="noopener noreferrer"
                 className="s-btn s-btn-xs s-btn-ghost">
                Supplier ↗
              </a>
            )}
          </div>
        </div>
      </div>

      {expanded && <ProductBreakdown product={product} />}
    </div>
  );
}

/* Minimal breakdown — three lines only.
   No 7-gate rubric table, no top-reasons list, no next-action box, no
   problem-evidence details. Operator feedback: this stuff is noise for
   quick triage. When user wants the full picture, the CSV export
   carries every field. */
function ProductBreakdown({ product }: { product: ScoredProduct }) {
  const ev = product.score.evidence as { maxBrandRisk?: number | null };
  const brand = ev.maxBrandRisk;

  const lines: string[] = [];
  /* Prefer the REAL category from the landing page (Shopify product_type)
     over the query's inherited problem label. If neither is available,
     show nothing rather than lying with a wrong niche name. */
  if (product.category) lines.push(`Category: ${product.category}`);
  else if (product.problem?.name) lines.push(`Problem: ${product.problem.name}`);
  const ev2 = product.score.evidence as { mergedFromCount?: number };
  if (ev2.mergedFromCount && ev2.mergedFromCount > 1) {
    lines.push(`Merged from ${ev2.mergedFromCount} clusters (same supplier SKU)`);
  }
  if (product.supplier) {
    lines.push(
      `Supplier: ${product.supplier.method} · COGS $${product.supplier.cogs.toFixed(2)}`,
    );
  }
  if (product.economics?.markup) {
    lines.push(
      `Economics: ${product.economics.markup.toFixed(2)}× markup${
        product.economics.contribution !== null && product.economics.contribution !== undefined
          ? `, $${product.economics.contribution.toFixed(2)} contribution` : ''
      }`,
    );
  }
  if (brand !== null && brand !== undefined) {
    lines.push(`Brand risk: ${brand}/100 ${brand >= 60 ? '(established brand)' : brand <= 30 ? '(dropship-shape)' : ''}`);
  }
  if (product.score.hardStops.length > 0) {
    lines.push(`Hard-stops: ${product.score.hardStops.join(', ')}`);
  }

  if (lines.length === 0) return null;
  return (
    <div className="border-t px-3 py-2 text-xs" style={{ background: 'var(--surface-2)', borderColor: 'var(--border)', color: 'var(--text-secondary)' }}>
      {lines.map((l, i) => <div key={i}>{l}</div>)}
    </div>
  );
}

/* Operator-count badge that surfaces the "N domains collapsed to M operators"
   distinction the pipeline works so hard to make. */
function OperatorBadge({ product }: { product: ScoredProduct }) {
  const ev = product.score.evidence as { distinctOperators?: number; operatorsCollapsedFromDomains?: number };
  const operators = typeof ev.distinctOperators === 'number' ? ev.distinctOperators : product.distinctDomains;
  const collapsed = typeof ev.operatorsCollapsedFromDomains === 'number' ? ev.operatorsCollapsedFromDomains : 0;
  if (operators === 0) return null;
  return (
    <span
      className="s-badge s-badge-muted"
      title={collapsed > 0 ? `${operators} independent operators (${product.distinctDomains} domains — ${collapsed} merged as same owner)` : `${operators} independent operators`}
    >
      {operators} operator{operators === 1 ? '' : 's'}
      {collapsed > 0 && <span style={{ opacity: 0.6 }}> · from {product.distinctDomains}</span>}
    </span>
  );
}

/* Sell-price badge that shows provenance (observed vs assumed). An
   observed price is grounded in a real landing page; an assumed one is
   the retail-multiple heuristic and should read as softer. */
function PriceBadge({ product }: { product: ScoredProduct }) {
  const ev = product.score.evidence as { priceProvenance?: string | null };
  const observed = ev.priceProvenance && ev.priceProvenance !== 'none' && ev.priceProvenance !== 'regex';
  const price = product.economics?.sellPrice ?? 0;
  const color = observed ? '#10b981' : '#94a3b8';
  const label = observed
    ? `observed:${ev.priceProvenance}`
    : `assumed:${ev.priceProvenance ?? 'heuristic'}`;
  return (
    <span
      className="rounded px-2 py-0.5 text-xs"
      style={{ background: `${color}22`, color }}
      title={`Sell price $${price.toFixed(2)} — ${label}. Observed = pulled from a real landing page (JSON-LD, og-meta, or Shopify JSON). Assumed = retail-multiple heuristic.`}
    >
      ${price.toFixed(2)} <span style={{ opacity: 0.6 }}>{observed ? '·obs' : '·est'}</span>
    </span>
  );
}

/* Momentum badge — how many days of snapshot history exist for this
   fingerprint and whether the trend is accelerating. Reads from Phase 8
   snapshots: 'insufficient' = <3 snapshots or <3 days spanned, so score
   uses base G2. */
function MomentumBadge({ product }: { product: ScoredProduct }) {
  const ev = product.score.evidence as { momentumTrend?: string; snapshotCount?: number };
  const trend = ev.momentumTrend;
  const count = ev.snapshotCount ?? 0;
  if (!trend || count === 0) return null;
  const cfg: Record<string, { color: string; label: string }> = {
    accelerating: { color: '#10b981', label: '📈 accelerating' },
    growing:      { color: '#3b82f6', label: '↗ growing' },
    stable:       { color: '#64748b', label: '→ stable' },
    declining:    { color: '#ef4444', label: '↘ declining' },
    insufficient: { color: '#94a3b8', label: `${count} snap${count === 1 ? '' : 's'} · trending soon` },
  };
  const c = cfg[trend] ?? cfg.insufficient;
  return (
    <span
      className="rounded px-2 py-0.5 text-xs"
      style={{ background: `${c.color}22`, color: c.color }}
      title={`${count} snapshot${count === 1 ? '' : 's'} across runs. Accelerating trend lifts G2 to 5/5 (needs ≥3 snaps spanning ≥3 days).`}
    >
      {c.label}
    </span>
  );
}

/* Angle-multiplicity badge — how many distinct avatar × moment × tension
   triples the cluster's ad copies span. The mentor rubric's runway
   proxy: 5+ = healthy creative variations, 1 = one-and-done. */
function AngleBadge({ product }: { product: ScoredProduct }) {
  const ev = product.score.evidence as { distinctAngles?: number | null; dominantAngle?: string | null };
  const n = ev.distinctAngles;
  if (n === null || n === undefined) return null;
  const color = n >= 5 ? '#10b981'
              : n >= 3 ? '#3b82f6'
              : n >= 2 ? '#f59e0b'
              : '#ef4444';
  return (
    <span
      className="rounded px-2 py-0.5 text-xs"
      style={{ background: `${color}22`, color }}
      title={`${n} distinct angle${n === 1 ? '' : 's'} mined from the cluster's ad copies.${ev.dominantAngle ? ` Dominant: ${ev.dominantAngle}` : ''}`}
    >
      angles {n}
    </span>
  );
}

/* Creative-hook badge — shows Haiku's 0-100 score for the best ad in the
   cluster, and a small "reused" tag when the creative looks like generic
   supplier stock. */
function CreativeHookBadge({ product }: { product: ScoredProduct }) {
  const ev = product.score.evidence as { bestHookScore?: number | null; supplierCreativeReuse?: boolean };
  const score = ev.bestHookScore;
  if (score === null || score === undefined) return null;
  const color = score >= 85 ? '#10b981'
              : score >= 70 ? '#3b82f6'
              : score >= 50 ? '#f59e0b'
              : '#ef4444';
  return (
    <span
      className="rounded px-2 py-0.5 text-xs"
      style={{ background: `${color}22`, color }}
      title={`3-sec hook score ${score}/100 (Haiku vision on the ad thumbnail). 85+ = clear problem→product→transformation.`}
    >
      hook {score}/100{ev.supplierCreativeReuse ? ' · reused' : ''}
    </span>
  );
}

function BrandRiskBadge({ product }: { product: ScoredProduct }) {
  const ev = product.score.evidence as { maxBrandRisk?: number | null };
  const risk = ev.maxBrandRisk;
  if (risk === null || risk === undefined) return null;
  const color = risk >= 60 ? '#ef4444' : risk <= 30 ? '#10b981' : '#f59e0b';
  const label = risk >= 60 ? 'brand-like' : risk <= 30 ? 'dropship-like' : 'ambiguous';
  return (
    <span
      className="rounded px-2 py-0.5 text-xs"
      style={{ background: `${color}22`, color }}
      title={`Brand risk ${risk}/100 — ${label}. 0=generic dropship, 100=established brand.`}
    >
      brand {risk}/100
    </span>
  );
}

function GateCell({ gateKey, value, label, hint }: {
  gateKey: string; value: number | null; label: string; hint: string;
}) {
  const pending = value === null;
  const color = pending ? '#94a3b8'
              : value >= 4 ? '#10b981'
              : value >= 3 ? '#f59e0b'
              : '#ef4444';
  return (
    <div className="rounded-lg p-3" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }} title={hint}>
      <div className="flex items-center justify-between">
        <span className="text-[10px] font-semibold uppercase" style={{ color: 'var(--text-muted)' }}>{gateKey}</span>
        <span className="text-lg font-bold" style={{ color }}>{pending ? '—' : `${value}/5`}</span>
      </div>
      <div className="text-xs mt-0.5" style={{ color: 'var(--text)' }}>{label}</div>
      {pending && (
        <div className="text-[10px] mt-1" style={{ color: 'var(--text-muted)' }}>
          Pending Phase 5–8
        </div>
      )}
    </div>
  );
}

/* Live pipeline-data panel. Sits under the stepper + budget widget and
   shows what the LLM/scrape stages actually PRODUCED — the concrete
   problems, queries, and clusters. Refreshes on every next-tick, so the
   user watches numbers materialize as stages complete.

   Three tabs kept intentionally flat: problem list, query list, cluster
   list. Tables are dense — max ~100 rows each — because the point is to
   let the user eyeball whether the LLM's output looks sane. */
function PipelineDataPanel({ details }: { details: PipelineDetails }) {
  const [tab, setTab] = useState<'problems' | 'queries' | 'clusters'>('problems');
  const tabs = [
    { key: 'problems' as const, label: `🎯 Problems (${details.counts.problems})` },
    { key: 'queries'  as const, label: `🔍 Search terms (${details.counts.queries})` },
    { key: 'clusters' as const, label: `📦 Products (${details.counts.shortlisted}/${details.counts.clusters})` },
  ];

  return (
    <div className="rounded-xl mb-6 overflow-hidden" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
      <div className="flex items-center gap-1 p-2" style={{ borderBottom: '1px solid var(--border)' }}>
        {tabs.map(t => (
          <button
            key={t.key}
            onClick={() => setTab(t.key)}
            className="rounded px-3 py-1.5 text-xs font-medium"
            style={{
              background: tab === t.key ? 'var(--accent-light)' : 'transparent',
              color: tab === t.key ? 'var(--accent)' : 'var(--text-muted)',
            }}
          >
            {t.label}
          </button>
        ))}
      </div>

      <div style={{ maxHeight: 360, overflow: 'auto' }}>
        {tab === 'problems' && <ProblemsTable rows={details.problems} />}
        {tab === 'queries'  && <QueriesTable rows={details.queries} />}
        {tab === 'clusters' && <ClustersTable rows={details.clusters} />}
      </div>
    </div>
  );
}

function ProblemsTable({ rows }: { rows: PipelineProblem[] }) {
  if (rows.length === 0) return <EmptyRow label="Problem Radar is still running…" />;
  return (
    <table className="w-full text-xs">
      <thead style={{ background: 'var(--surface-2)', color: 'var(--text-muted)' }}>
        <tr>
          <Th>Niche</Th><Th>Problem</Th><Th align="right">Pain</Th><Th align="right">Commercial</Th><Th align="right">Confidence</Th><Th>Status</Th>
        </tr>
      </thead>
      <tbody>
        {rows.map(p => (
          <tr key={p.id} style={{ borderTop: '1px solid var(--border)' }}>
            <Td muted>{p.niche}</Td>
            <Td strong title={p.summary}>{p.name}</Td>
            <Td align="right">{p.painLevel}/10</Td>
            <Td align="right">{p.commercialPotential}/10</Td>
            <Td align="right">{(p.confidence * 100).toFixed(0)}%</Td>
            <Td>
              {p.accepted
                ? <span style={{ color: '#10b981' }}>✓ accepted</span>
                : <span style={{ color: '#ef4444' }} title={p.rejectReason ?? ''}>✗ rejected</span>}
            </Td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function QueriesTable({ rows }: { rows: PipelineQuery[] }) {
  if (rows.length === 0) return <EmptyRow label="Search terms not generated yet." />;
  /* Group by problem so the user sees which query set solves which pain. */
  const byProblem = new Map<string, PipelineQuery[]>();
  for (const q of rows) {
    const key = q.problem;
    const list = byProblem.get(key) ?? [];
    list.push(q);
    byProblem.set(key, list);
  }
  const groups = Array.from(byProblem.entries());
  const typeColor: Record<string, string> = {
    problem: '#f59e0b', symptom: '#ef4444', solution: '#10b981', benefit: '#3b82f6', emotion: '#a855f7',
  };
  return (
    <div className="text-xs">
      {groups.map(([problem, qs]) => (
        <div key={problem} style={{ borderTop: '1px solid var(--border)' }}>
          <div className="px-3 py-1.5 font-semibold" style={{ background: 'var(--surface-2)', color: 'var(--text)' }}>{problem}</div>
          <div className="p-2 flex flex-wrap gap-1.5">
            {qs.map(q => (
              <span
                key={q.id}
                className="rounded px-2 py-0.5"
                style={{
                  background: `${typeColor[q.type] ?? '#64748b'}22`,
                  color: typeColor[q.type] ?? '#64748b',
                  border: `1px solid ${typeColor[q.type] ?? '#64748b'}44`,
                }}
                title={`type=${q.type} · priority=${q.priority} · lang=${q.language}`}
              >
                {q.query}
              </span>
            ))}
          </div>
        </div>
      ))}
    </div>
  );
}

function ClustersTable({ rows }: { rows: PipelineCluster[] }) {
  if (rows.length === 0) return <EmptyRow label="Clustering hasn't produced products yet." />;
  return (
    <table className="w-full text-xs">
      <thead style={{ background: 'var(--surface-2)', color: 'var(--text-muted)' }}>
        <tr><Th></Th><Th>Product cluster</Th><Th align="right">Ads</Th><Th align="right">Sellers</Th><Th align="right">Days</Th><Th>Shortlist</Th></tr>
      </thead>
      <tbody>
        {rows.map(c => (
          <tr key={c.id} style={{ borderTop: '1px solid var(--border)' }}>
            <Td>
              {c.image ? (
                <img src={c.image} alt="" style={{ width: 24, height: 24, borderRadius: 4, objectFit: 'cover' }} />
              ) : null}
            </Td>
            <Td strong>{c.name.slice(0, 80)}</Td>
            <Td align="right">{c.adCount}</Td>
            <Td align="right">{c.distinctDomains}</Td>
            <Td align="right">{c.medianAdAge ?? '—'}</Td>
            <Td>{c.shortlisted ? <span style={{ color: '#10b981' }}>✓</span> : <span style={{ color: 'var(--text-muted)' }}>—</span>}</Td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

function Th({ children, align }: { children?: React.ReactNode; align?: 'right' | 'left' }) {
  return <th className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wide" style={{ textAlign: align ?? 'left' }}>{children}</th>;
}
function Td({ children, strong, muted, align, title }: {
  children?: React.ReactNode; strong?: boolean; muted?: boolean; align?: 'right' | 'left'; title?: string;
}) {
  return (
    <td
      className="px-3 py-1.5 truncate"
      style={{
        textAlign: align ?? 'left',
        maxWidth: 400,
        color: strong ? 'var(--text)' : muted ? 'var(--text-muted)' : 'var(--text-secondary)',
        fontWeight: strong ? 600 : 400,
      }}
      title={title}
    >
      {children}
    </td>
  );
}
function EmptyRow({ label }: { label: string }) {
  return <div className="px-4 py-6 text-xs text-center" style={{ color: 'var(--text-muted)' }}>{label}</div>;
}

function EmptyState({ country, niches, onClear }: { country: string; niches: string[]; onClear: () => void }) {
  return (
    <div className="rounded-xl p-8 text-center" style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}>
      <div className="text-lg font-semibold" style={{ color: 'var(--text)' }}>
        No opportunities scored
      </div>
      <div className="text-sm mt-2" style={{ color: 'var(--text-muted)' }}>
        Nothing in {niches.join(', ')} ({country}) reached the scoring stage — try a different niche or Deep mode.
      </div>
      <button
        onClick={onClear}
        className="mt-4 text-xs rounded px-3 py-1"
        style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
      >
        Clear results
      </button>
    </div>
  );
}

/* ─── Utils ────────────────────────────────────────────────── */

async function loadProducts(
  runId: number,
  setProducts: (p: ScoredProduct[]) => void,
  setCounts: (c: Record<string, number>) => void,
) {
  try {
    const res = await fetch(`/api/niche-scraper/v2/products?runId=${runId}`);
    if (!res.ok) return;
    const data = await res.json() as { products?: ScoredProduct[]; verdictCounts?: Record<string, number> };
    setProducts(data.products ?? []);
    if (data.verdictCounts) setCounts(data.verdictCounts);
  } catch { /* ignore */ }
}

async function loadDetails(runId: number, setter: (d: PipelineDetails | null) => void) {
  try {
    const res = await fetch(`/api/niche-scraper/v2/run/details?runId=${runId}`);
    if (!res.ok) return;
    const data = await res.json() as PipelineDetails;
    setter(data);
  } catch { /* ignore */ }
}

function mapVerdictToSignal(v: Verdict): string {
  switch (v) {
    case 'TEST_NOW':    return 'test';
    case 'STRONG_TEST': return 'investigate';
    case 'WATCH':       return 'watch';
    case 'REJECT':      return 'skip';
    default:            return 'watch';
  }
}

/* Silences unused-import warning for Fragment kept for future edit surface. */
void Fragment;
