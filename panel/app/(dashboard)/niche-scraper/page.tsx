'use client';
import { useState, useCallback, Fragment } from 'react';
import { useTranslation } from '@/lib/i18n';
import TopBar from '@/components/TopBar';
/* Shared with the overnight review page so a verdict never reads one
   colour on one screen and another elsewhere. */
import { VERDICT_CONFIG, FLAG } from '@/lib/market-display';

/* ─── Types ─────────────────────────────────────────────────── */
interface MetaProduct {
  id: string;
  name: string;
  image: string;
  score: number;
  why: string;
  signal: 'test' | 'investigate' | 'watch' | 'skip';
  adCount: number;
  adVariants: number;
  daysRunning: number;
  storeLink: string;
  storeDomain: string;
  currentMarketplace: string;
  recommendedMarketplace: string;
  pageName: string;
  pageLikes: number;
  hasVideo: boolean;
  adCopy: string;
  adLibraryUrl: string;
  ctaText: string;
  distinctDomains: number;
  domains: string[];
  euReach: number | null;
  collationDelta: number | null;
  supplier?: SupplierMatch | null;
}

/* Mirrors SupplierMatch in lib/supplier-match.ts. `null` means the
   supplier pass hasn't reached this product yet (deadline); `matched:
   false` means it looked and found nothing. */
interface SupplierMatch {
  matched: boolean;
  supplier: 'cj' | null;
  pid: string | null;
  title: string | null;
  cogs: number | null;
  image: string | null;
  url: string | null;
  confidence: number;
  method: 'image' | 'title-strong' | 'title-weak' | 'none';
  reason: string | null;
  query: string;
  candidates: number;
}

/* Mirrors CountryVerdict / MarketScan in lib/market-gap.ts.
   `adCount: null` means the lookup FAILED — never render it as "0 ads",
   which would read as an opportunity. */
interface CountryVerdict {
  country: string;
  adCount: number | null;
  distinctAdvertisers: number | null;
  imageMatches: number;
  trendIndex: number | null;
  trendDirection: 'rising' | 'flat' | 'declining' | null;
  feasibility: number;
  score: number | null;
  verdict: 'go' | 'early' | 'saturated' | 'skip' | 'unknown';
  confidence: 'high' | 'medium' | 'low';
  reasons: string[];
  gpsr: boolean;
  adLibraryUrl: string;
  queriesUsed: string[];
}

interface MarketScan {
  scannedAt: string;
  sourceCountry: string;
  productName: string;
  best: string | null;
  verdicts: CountryVerdict[];
  cost: { apifyAds: number; apifyUsd: number };
}

/* Live progress while the client walks the country list. */
interface ScanProgress {
  done: number;
  total: number;
  current: string;
}

interface RejectionStats {
  domain: number;
  offerType: Record<string, number>;
}

interface RunStats {
  totalAdsScraped: number;
  distinctAdvertisers: number;
  productsFound: number;
  multiSellerProducts: number;
  testNow: number;
  investigate: number;
  watch: number;
  rejected?: RejectionStats;
}

type Signal = 'all' | 'test' | 'investigate' | 'watch' | 'skip';

/* ─── Constants ─────────────────────────────────────────────── */
const MARKETPLACES = [
  { code: 'US', label: 'United States', flag: '🇺🇸' },
  { code: 'GB', label: 'United Kingdom', flag: '🇬🇧' },
  { code: 'DE', label: 'Germany', flag: '🇩🇪' },
  { code: 'FR', label: 'France', flag: '🇫🇷' },
  { code: 'AU', label: 'Australia', flag: '🇦🇺' },
  { code: 'CA', label: 'Canada', flag: '🇨🇦' },
  { code: 'NL', label: 'Netherlands', flag: '🇳🇱' },
  { code: 'IT', label: 'Italy', flag: '🇮🇹' },
  { code: 'ES', label: 'Spain', flag: '🇪🇸' },
  { code: 'BR', label: 'Brazil', flag: '🇧🇷' },
];

const NICHES = [
  'All Niches', 'Pet Care', 'Baby & New Parents', 'Home Gadgets', 'Kitchen',
  'Beauty & Wellness', 'Fitness', 'Car Accessories', 'Travel',
  'Cleaning & Organization', 'Garden & Outdoor', 'Pain Relief & Comfort',
  'Kids & Education', 'Personal Safety',
];

const SIGNAL_CONFIG: Record<string, { color: string; bg: string; border: string; label: string; icon: string }> = {
  test:        { color: '#10b981', bg: 'rgba(16,185,129,0.12)', border: 'rgba(16,185,129,0.3)', label: 'Test Now', icon: '🔥' },
  investigate: { color: '#6366f1', bg: 'rgba(99,102,241,0.12)', border: 'rgba(99,102,241,0.3)', label: 'Investigate', icon: '🔍' },
  watch:       { color: '#f59e0b', bg: 'rgba(245,158,11,0.12)', border: 'rgba(245,158,11,0.3)', label: 'Watch', icon: '👁' },
  skip:        { color: '#6b7280', bg: 'rgba(107,114,128,0.12)', border: 'rgba(107,114,128,0.3)', label: 'Skip', icon: '—' },
};

/* ─── Signal Badge ──────────────────────────────────────────── */
function SignalBadge({ signal }: { signal: string }) {
  const cfg = SIGNAL_CONFIG[signal] ?? SIGNAL_CONFIG.skip;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
      style={{ background: cfg.bg, color: cfg.color, border: `1px solid ${cfg.border}` }}
    >
      {cfg.icon} {cfg.label}
    </span>
  );
}

/* ─── Product Image ─────────────────────────────────────────── */
function ProductImage({ src, name }: { src: string; name: string }) {
  const [err, setErr] = useState(false);
  if (!src || err) {
    return (
      <div
        className="flex items-center justify-center rounded-lg text-lg"
        style={{ width: 56, height: 56, background: 'var(--surface-2)', color: 'var(--text-muted)', flexShrink: 0 }}
      >
        {name?.[0]?.toUpperCase() ?? '?'}
      </div>
    );
  }
  return (
    <img
      src={src}
      alt={name}
      onError={() => setErr(true)}
      className="rounded-lg object-cover"
      style={{ width: 56, height: 56, flexShrink: 0 }}
    />
  );
}

/* ─── Marketplace Selector Cards ────────────────────────────── */
function MarketplaceSelector({
  selected,
  onSelect,
}: {
  selected: string;
  onSelect: (code: string) => void;
}) {
  return (
    <div className="flex flex-wrap gap-2">
      {MARKETPLACES.map(m => (
        <button
          key={m.code}
          onClick={() => onSelect(m.code)}
          className="flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-all cursor-pointer"
          style={{
            background: selected === m.code ? 'var(--accent-light)' : 'var(--surface)',
            border: `1.5px solid ${selected === m.code ? 'var(--accent)' : 'var(--border)'}`,
            color: selected === m.code ? 'var(--accent)' : 'var(--text-secondary)',
          }}
        >
          <span className="text-base">{m.flag}</span>
          <span>{m.label}</span>
        </button>
      ))}
    </div>
  );
}

/* ─── Stat Card ─────────────────────────────────────────────── */
function StatCard({ label, value, accent }: { label: string; value: number | string; accent?: boolean }) {
  return (
    <div
      className="rounded-xl px-5 py-3.5"
      style={{
        background: accent ? 'var(--accent-light)' : 'var(--surface)',
        border: `1px solid ${accent ? 'var(--accent)' : 'var(--border)'}`,
      }}
    >
      <div className="text-[11px] font-medium uppercase tracking-wide" style={{ color: 'var(--text-muted)' }}>
        {label}
      </div>
      <div
        className="text-xl font-bold mt-0.5"
        style={{ color: accent ? 'var(--accent)' : 'var(--text)' }}
      >
        {value}
      </div>
    </div>
  );
}

/* ─── Best-market cell ──────────────────────────────────────────
   Four states, and keeping them visually distinct is the point of the
   whole feature: not scanned, scanning, scanned-with-a-winner, and
   scanned-with-no-winner. The last one is a real result — "we checked
   every market and none of them are worth it" — so it must not look
   like the first.
   ─────────────────────────────────────────────────────────────── */
function BestMarketCell({
  scan, progress, fallback, onScan,
}: {
  scan?: MarketScan;
  progress?: ScanProgress;
  fallback: string;
  onScan: () => void;
}) {
  if (progress) {
    return (
      <div className="text-xs" style={{ color: 'var(--accent)' }}>
        <div className="font-medium">{FLAG[progress.current] ?? ''} {progress.current}…</div>
        <div style={{ color: 'var(--text-muted)' }}>{progress.done}/{progress.total}</div>
      </div>
    );
  }

  if (!scan) {
    return (
      <div>
        <button
          onClick={e => { e.stopPropagation(); onScan(); }}
          className="s-btn s-btn-xs s-btn-accent-outline"
          title="Check every other market for competing ads and search demand"
        >
          🌍 Scan
        </button>
        {fallback && (
          <div className="text-[10px] mt-1" style={{ color: 'var(--text-muted)' }}>
            {fallback}
          </div>
        )}
      </div>
    );
  }

  if (!scan.best) {
    const allUnknown = scan.verdicts.every(v => v.verdict === 'unknown');
    return (
      <div
        className="text-xs"
        title={allUnknown
          ? 'Every lookup failed — this is not a result, retry it'
          : scan.verdicts.map(v => `${v.country}: ${v.verdict}`).join(', ')}
      >
        <span style={{ color: allUnknown ? 'var(--text-muted)' : '#ef4444' }}>
          {allUnknown ? '⚪ lookup failed' : '🔴 no gap found'}
        </span>
      </div>
    );
  }

  const top = scan.verdicts.find(v => v.country === scan.best)!;
  const cfg = VERDICT_CONFIG[top.verdict] ?? VERDICT_CONFIG.unknown;

  return (
    <div title={top.reasons.join(' · ')}>
      <div
        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold"
        style={{ background: cfg.bg, color: cfg.color }}
      >
        {FLAG[top.country] ?? ''} {top.country} {cfg.label}
      </div>
      <div className="text-[10px] mt-1 flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
        <span>{top.score}</span>
        {/* Confidence is surfaced, not hidden: a GO built on an
            untranslated query is exactly the false gap this warns about. */}
        {top.confidence !== 'high' && (
          <span title="Lower confidence — see reasons" style={{ color: '#f59e0b' }}>
            ⚠ {top.confidence}
          </span>
        )}
        {top.gpsr && <span title="EU GPSR: Responsible Person required">⚖</span>}
      </div>
    </div>
  );
}

/* ─── Supplier match cell ───────────────────────────────────── */
function SupplierCell({ match }: { match?: SupplierMatch | null }) {
  // Undefined/null = the supplier pass never reached this row (deadline
  // or the pass failed). Distinct from a confirmed no-match.
  if (!match) {
    return <span className="text-xs" style={{ color: 'var(--text-muted)' }}>—</span>;
  }

  if (!match.matched) {
    return (
      <span
        className="text-xs font-medium"
        style={{ color: 'var(--danger, #ef4444)' }}
        title={match.reason ? `${match.reason} (searched "${match.query}")` : `searched "${match.query}"`}
      >
        none
      </span>
    );
  }

  /* Image-confirmed is the only tier worth trusting on its own: the
     seller is running the supplier's own photo. Title-only matches are
     shown but visually demoted. */
  const confirmed = match.method === 'image';
  const cogs = match.cogs !== null ? `$${match.cogs.toFixed(2)}` : '—';

  return (
    <a
      href={match.url ?? '#'}
      target="_blank"
      rel="noopener noreferrer"
      onClick={e => e.stopPropagation()}
      className="inline-block"
      title={`${match.title ?? ''}\n${match.method} match · confidence ${match.confidence} · ${match.candidates} listings`}
      style={{ textDecoration: 'none' }}
    >
      <div
        className="text-sm font-semibold"
        style={{ color: confirmed ? 'var(--success)' : 'var(--text)' }}
      >
        {cogs}
      </div>
      <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
        {confirmed ? '📷 confirmed' : `${Math.round(match.confidence * 100)}% title`}
      </div>
    </a>
  );
}

/* ─── Progress Steps ────────────────────────────────────────── */
function ScrapeProgress({ step, twoPass }: { step: number; twoPass: boolean }) {
  const steps = twoPass
    ? [
        { label: 'Building search queries', icon: '🔍' },
        { label: 'Pass 1: Scraping ads', icon: '📡' },
        { label: 'Pass 2: Product noun search', icon: '🎯' },
        { label: 'Clustering & scoring', icon: '📊' },
        { label: 'Matching suppliers', icon: '📦' },
      ]
    : [
        { label: 'Building search queries', icon: '🔍' },
        { label: 'Scraping Meta Ad Library', icon: '📡' },
        { label: 'Filtering & hashing', icon: '🧠' },
        { label: 'Clustering & scoring', icon: '📊' },
        { label: 'Matching suppliers', icon: '📦' },
      ];

  return (
    <div
      className="rounded-xl p-8 flex flex-col items-center gap-6"
      style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
    >
      <div className="s-spinner" style={{ width: 40, height: 40 }} />
      <div className="text-center">
        <div className="text-base font-semibold mb-1" style={{ color: 'var(--text)' }}>
          Discovering winning products...
        </div>
        <div className="text-sm" style={{ color: 'var(--text-muted)' }}>
          This may take 2-4 minutes. Quality over speed.
        </div>
      </div>
      <div className="flex gap-3 mt-2">
        {steps.map((s, i) => (
          <div
            key={i}
            className="flex items-center gap-2 rounded-lg px-3 py-2 text-xs font-medium transition-all"
            style={{
              background: i <= step ? 'var(--accent-light)' : 'var(--surface-2)',
              color: i <= step ? 'var(--accent)' : 'var(--text-muted)',
              border: `1px solid ${i === step ? 'var(--accent)' : 'transparent'}`,
            }}
          >
            <span>{s.icon}</span>
            {s.label}
            {i < step && <span className="text-green-500">✓</span>}
            {i === step && <span className="s-spinner" style={{ width: 14, height: 14 }} />}
          </div>
        ))}
      </div>
    </div>
  );
}

/* ─── Product Row (expanded detail) ─────────────────────────── */
function ProductDetail({ product, onClose }: { product: MetaProduct; onClose: () => void }) {
  return (
    <tr>
      <td colSpan={11} style={{ padding: 0 }}>
        <div
          className="p-5 flex gap-5"
          style={{ background: 'var(--surface-2)', borderBottom: '1px solid var(--border)' }}
        >
          {/* Image */}
          {product.image && (
            <img
              src={product.image}
              alt={product.name}
              className="rounded-lg object-cover"
              style={{ width: 120, height: 120, flexShrink: 0 }}
            />
          )}

          {/* Info */}
          <div className="flex-1 min-w-0">
            <div className="flex items-center gap-3 mb-3">
              <span className="text-base font-bold" style={{ color: 'var(--text)' }}>{product.pageName}</span>
              <SignalBadge signal={product.signal} />
              {product.pageLikes > 0 && (
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {product.pageLikes.toLocaleString()} page likes
                </span>
              )}
            </div>

            {/* Ad copy preview */}
            {product.adCopy && (
              <div
                className="text-sm leading-relaxed mb-3 rounded-lg p-3"
                style={{ color: 'var(--text-secondary)', background: 'var(--surface)', maxWidth: 600 }}
              >
                &ldquo;{product.adCopy.slice(0, 200)}{product.adCopy.length > 200 ? '...' : ''}&rdquo;
              </div>
            )}

            {/* Meta pills */}
            <div className="flex gap-2 flex-wrap">
              <span className="s-badge s-badge-accent">
                {product.adVariants}× ad variants
              </span>
              <span className="s-badge s-badge-muted">
                {product.daysRunning} days running
              </span>
              <span className="s-badge s-badge-muted">
                {product.adCount} ad{product.adCount !== 1 ? 's' : ''}
              </span>
              {product.distinctDomains >= 2 && (
                <span className="s-badge s-badge-accent">
                  {product.distinctDomains} stores
                </span>
              )}
              {product.euReach !== null && product.euReach > 0 && (
                <span className="s-badge s-badge-accent">
                  {product.euReach >= 1000 ? `${Math.round(product.euReach / 1000)}K` : product.euReach} EU reach
                </span>
              )}
              {product.collationDelta !== null && product.collationDelta > 0 && (
                <span className="s-badge s-badge-accent">
                  +{product.collationDelta} stores vs last scan
                </span>
              )}
              {product.hasVideo && (
                <span className="s-badge s-badge-muted">📹 Video ad</span>
              )}
              {product.ctaText && (
                <span className="s-badge s-badge-muted">CTA: {product.ctaText}</span>
              )}
            </div>

            {/* Domains list */}
            {product.domains && product.domains.length > 0 && (
              <div className="flex gap-1.5 flex-wrap mt-2">
                {product.domains.map(d => (
                  <span
                    key={d}
                    className="text-[10px] rounded px-1.5 py-0.5 font-mono"
                    style={{ background: 'var(--surface)', color: 'var(--text-secondary)', border: '1px solid var(--border)' }}
                  >
                    {d}
                  </span>
                ))}
              </div>
            )}

            {/* Links */}
            <div className="flex gap-3 mt-3">
              {product.storeLink && (
                <a
                  href={product.storeLink}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="s-btn s-btn-sm s-btn-secondary"
                >
                  🔗 Visit Store
                </a>
              )}
              {product.adLibraryUrl && (
                <a
                  href={product.adLibraryUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="s-btn s-btn-sm s-btn-ghost"
                >
                  📢 View Ad
                </a>
              )}
              <button onClick={onClose} className="s-btn s-btn-sm s-btn-ghost ml-auto">
                Close
              </button>
            </div>
          </div>
        </div>
      </td>
    </tr>
  );
}

/* ─── Main Page ──────────────────────────────────────────────── */
export default function NicheScraperPage() {
  const { t } = useTranslation();
  const [market, setMarket] = useState('US');
  const [niche, setNiche] = useState('All Niches');
  const [products, setProducts] = useState<MetaProduct[]>([]);
  const [stats, setStats] = useState<RunStats | null>(null);
  const [running, setRunning] = useState(false);
  const [progressStep, setProgressStep] = useState(0);
  const [error, setError] = useState<string | null>(null);
  /* Non-fatal: the scan succeeded, only the supplier pass didn't. Shown
     as a warning so scores aren't silently missing the sourcing axis. */
  const [supplierNote, setSupplierNote] = useState<string | null>(null);
  const [signalFilter, setSignalFilter] = useState<Signal>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [addedToPool, setAddedToPool] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  const [twoPass, setTwoPass] = useState(false);
  const [marketScans, setMarketScans] = useState<Record<string, MarketScan>>({});
  const [scanProgress, setScanProgress] = useState<Record<string, ScanProgress>>({});

  const pollUntilDone = useCallback(async (runId: string): Promise<string> => {
    for (;;) {
      await new Promise(r => setTimeout(r, 5000));
      const res = await fetch(`/api/niche-scraper/run?action=status&runId=${runId}`);
      const data = await res.json() as { status: string; datasetId?: string };
      if (data.status === 'SUCCEEDED') return data.datasetId ?? '';
      if (['FAILED', 'ABORTED', 'TIMED-OUT'].includes(data.status)) {
        throw new Error(`Apify run ${data.status}`);
      }
    }
  }, []);

  const handleRun = useCallback(async () => {
    setRunning(true);
    setError(null);
    setSupplierNote(null);
    setProducts([]);
    setStats(null);
    setExpandedId(null);
    setProgressStep(0);

    try {
      // Step 1: Start the actor (~2s)
      setProgressStep(0);
      const startRes = await fetch('/api/niche-scraper/run', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          niche: niche === 'All Niches' ? 'all' : niche.toLowerCase(),
          market,
          twoPass,
        }),
      });
      const startData = await startRes.json() as {
        runId?: string; datasetId?: string;
        market?: string; niche?: string;
        error?: string;
      };
      if (!startRes.ok || startData.error) {
        setError(startData.error ?? 'Failed to start scraping');
        return;
      }

      // Step 2: Poll until pass 1 finishes (2-5 min)
      setProgressStep(1);
      await pollUntilDone(startData.runId!);
      const pass1DatasetId = startData.datasetId!;

      // Step 3 (optional): Two-pass search
      let finalDatasetId = pass1DatasetId;
      if (twoPass) {
        setProgressStep(2);
        const pass2Res = await fetch(
          `/api/niche-scraper/run?action=pass2&pass1DatasetId=${pass1DatasetId}&market=${startData.market}`,
        );
        const pass2Data = await pass2Res.json() as {
          runId?: string; datasetId?: string;
          skip?: boolean; error?: string;
        };
        if (pass2Data.runId && !pass2Data.skip) {
          await pollUntilDone(pass2Data.runId);
          finalDatasetId = pass2Data.datasetId!;
        }
      }

      // Step 4: Fetch results and score (~5s)
      setProgressStep(3);
      const nicheKey = niche === 'All Niches' ? 'all' : niche.toLowerCase();
      const resultsUrl = `/api/niche-scraper/run?action=results&datasetId=${finalDatasetId}&market=${startData.market}&niche=${encodeURIComponent(nicheKey)}&twoPass=${twoPass}&pass1DatasetId=${pass1DatasetId}`;
      const resultsRes = await fetch(resultsUrl);
      const resultsData = await resultsRes.json() as {
        products?: MetaProduct[];
        stats?: RunStats;
        error?: string;
      };

      if (!resultsRes.ok || resultsData.error) {
        setError(resultsData.error ?? 'Failed to process results');
        return;
      }

      setProducts(resultsData.products ?? []);
      setStats(resultsData.stats ?? null);

      /* Step 5: supplier match. Separate call because CJ throttles to
         ~1 req/sec; results are already on screen while this runs, and a
         failure here must not discard the scan. */
      if ((resultsData.products?.length ?? 0) > 0) {
        setProgressStep(4);
        try {
          const supRes = await fetch(
            `/api/niche-scraper/run?action=supplier&niche=${encodeURIComponent(nicheKey)}`,
          );
          const supData = await supRes.json() as { products?: MetaProduct[]; error?: string };
          if (supRes.ok && supData.products?.length) {
            setProducts(supData.products);
          } else if (supData.error) {
            setSupplierNote(supData.error);
          }
        } catch {
          setSupplierNote('Supplier matching failed — scores exclude sourcing');
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  }, [market, niche, twoPass, pollUntilDone]);

  /* ─── Market gap scan ──────────────────────────────────────────
     Drives lib/market-gap.ts one country at a time.

     The loop lives here, in the browser, rather than in the route,
     because Vercel Hobby kills a function at 60s and five countries
     cannot finish inside one. Looping client-side means each request
     is a self-contained country, a slow market cannot take the others
     down with it, and the row fills in as results land instead of
     hanging on a single long request.

     Sequential, not Promise.all: parallel requests would start five
     Apify runs at once and Google Trends rate-limits hard under
     concurrency. The whole scan is ~5 short requests, not one long one.
     ────────────────────────────────────────────────────────────── */
  const handleMarketScan = useCallback(async (product: MetaProduct) => {
    const post = async (payload: Record<string, unknown>) => {
      const res = await fetch('/api/niche-scraper/market-scan', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || `HTTP ${res.status}`);
      return res.json();
    };

    /* Product name is the ad headline — long, brand-laden, and useless
       as a search term. Take the leading noun phrase, which is what the
       Ad Library actually matches on. */
    const query = product.name.split(/[|,–—-]/)[0].trim().slice(0, 60) || product.name;

    try {
      const plan = await post({
        action: 'plan',
        query,
        name: product.name,
        image: product.image,
        sourceCountry: product.currentMarketplace || market,
      }) as {
        countries: string[];
        terms: Record<string, string[]>;
        imageHash: string | null;
      };

      const verdicts: CountryVerdict[] = [];
      let apifyAds = 0;

      for (let i = 0; i < plan.countries.length; i++) {
        const country = plan.countries[i];
        setScanProgress(prev => ({
          ...prev,
          [product.id]: { done: i, total: plan.countries.length, current: country },
        }));

        try {
          const r = await post({
            action: 'scan',
            query,
            name: product.name,
            country,
            imageHash: plan.imageHash,
            terms: plan.terms?.[country],
          }) as { verdict: CountryVerdict; apifyAds: number };
          verdicts.push(r.verdict);
          apifyAds += r.apifyAds ?? 0;
        } catch (e) {
          /* One country failing must not lose the others. Record it as
             an explicit UNKNOWN so the UI shows a gap in coverage
             rather than silently omitting the market. */
          verdicts.push({
            country, adCount: null, distinctAdvertisers: null, imageMatches: 0,
            trendIndex: null, trendDirection: null, feasibility: 1,
            score: null, verdict: 'unknown', confidence: 'low',
            reasons: [`Scan failed: ${(e as Error).message}`],
            gpsr: false, adLibraryUrl: '', queriesUsed: [query],
          });
        }
      }

      const { scan } = await post({
        action: 'rank',
        name: product.name,
        sourceCountry: product.currentMarketplace || market,
        verdicts,
        apifyAds,
      }) as { scan: MarketScan };

      setMarketScans(prev => ({ ...prev, [product.id]: scan }));
    } catch (e) {
      setError(`Market scan failed: ${(e as Error).message}`);
    } finally {
      setScanProgress(prev => {
        const next = { ...prev };
        delete next[product.id];
        return next;
      });
    }
  }, [market]);

  const handleAddToPool = useCallback(async (product: MetaProduct) => {
    /* If a gap scan was run, its winner supersedes the run's static
       recommendation — it is the measured answer, not a heuristic. The
       full scan travels with the product so the team can see the
       reasoning rather than trusting a bare country code. */
    const scan = marketScans[product.id];
    try {
      await fetch('/api/niche-scraper/pool', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          product_name: product.name,
          product_image: product.image,
          score: product.score,
          signal: product.signal,
          why: product.why,
          ad_count: product.adCount,
          replication_count: product.adVariants,
          days_running: product.daysRunning,
          store_link: product.storeLink,
          store_domain: product.storeDomain,
          current_marketplace: product.currentMarketplace,
          recommended_marketplace: scan?.best || product.recommendedMarketplace,
          market_scan_json: scan ? JSON.stringify(scan) : null,
          page_name: product.pageName,
          page_likes: product.pageLikes,
          ad_copy: product.adCopy,
          ad_library_url: product.adLibraryUrl,
          meta_json: JSON.stringify({ distinctDomains: product.distinctDomains, domains: product.domains }),
        }),
      });
      setAddedToPool(prev => new Set(prev).add(product.id));
    } catch {
      // Silently fail
    }
  }, [marketScans]);

  const filteredProducts = products.filter(p => {
    if (signalFilter !== 'all' && p.signal !== signalFilter) return false;
    if (search) {
      const q = search.toLowerCase();
      return p.name.toLowerCase().includes(q)
        || p.pageName.toLowerCase().includes(q)
        || p.storeDomain.toLowerCase().includes(q)
        || p.adCopy.toLowerCase().includes(q);
    }
    return true;
  });

  const hasResults = products.length > 0;

  return (
    <div>
      <TopBar title={t('nicheScraper.title')} subtitle="Meta Ad Library · Product Discovery" />
      <div style={{ padding: '24px 28px', maxWidth: 1400 }}>

        {/* ─── Config Section ────────────────────────────── */}
        <div
          className="rounded-xl mb-6"
          style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
        >
          {/* Marketplace */}
          <div className="p-5 pb-4" style={{ borderBottom: '1px solid var(--border)' }}>
            <div className="flex items-center gap-3 mb-3">
              <span className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                Which marketplace do you want to research?
              </span>
            </div>
            <MarketplaceSelector selected={market} onSelect={setMarket} />
          </div>

          {/* Niche + Run */}
          <div className="p-5 flex items-center gap-4 flex-wrap">
            <div>
              <label className="s-label">Niche</label>
              <select
                value={niche}
                onChange={e => setNiche(e.target.value)}
                className="s-input"
                style={{ width: 220 }}
              >
                {NICHES.map(n => <option key={n}>{n}</option>)}
              </select>
            </div>

            <div className="flex-1" />

            <button
              onClick={() => setTwoPass(!twoPass)}
              disabled={running}
              className="flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-all cursor-pointer"
              style={{
                background: twoPass ? 'var(--accent-light)' : 'var(--surface-2)',
                border: `1.5px solid ${twoPass ? 'var(--accent)' : 'var(--border)'}`,
                color: twoPass ? 'var(--accent)' : 'var(--text-muted)',
                opacity: running ? 0.5 : 1,
              }}
            >
              <span style={{
                display: 'inline-block',
                width: 32, height: 18, borderRadius: 9,
                background: twoPass ? 'var(--accent)' : 'var(--border)',
                position: 'relative', transition: 'background 0.2s',
              }}>
                <span style={{
                  display: 'block', width: 14, height: 14, borderRadius: '50%',
                  background: '#fff', position: 'absolute', top: 2,
                  left: twoPass ? 16 : 2, transition: 'left 0.2s',
                }} />
              </span>
              Two-Pass Search
            </button>

            <button
              onClick={handleRun}
              disabled={running}
              className="s-btn s-btn-primary"
              style={{ padding: '12px 28px', fontSize: 15 }}
            >
              {running ? (
                <>
                  <span className="s-spinner" style={{ width: 16, height: 16 }} />
                  Scraping...
                </>
              ) : (
                <>▶ Start Research</>
              )}
            </button>
          </div>
        </div>

        {/* ─── Error ────────────────────────────────────── */}
        {error && (
          <div
            className="rounded-xl p-4 mb-6 text-sm"
            style={{ background: 'var(--danger-light)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--danger)' }}
          >
            <strong>Error:</strong> {error}
            {error.includes('token') && (
              <div className="mt-1 text-xs">
                Go to <a href="/settings" style={{ color: 'var(--accent)' }}>Settings</a> → add your Apify API token.
              </div>
            )}
          </div>
        )}

        {/* ─── Supplier warning (scan itself succeeded) ─── */}
        {supplierNote && !running && (
          <div
            className="rounded-xl p-4 mb-6 text-sm"
            style={{ background: 'var(--warning-light, rgba(245,158,11,0.1))', border: '1px solid rgba(245,158,11,0.3)', color: 'var(--warning, #f59e0b)' }}
          >
            <strong>Supplier matching skipped:</strong> {supplierNote}
            {supplierNote.includes('configured') && (
              <div className="mt-1 text-xs">
                Go to <a href="/settings" style={{ color: 'var(--accent)' }}>Settings</a> → add your CJ API key.
              </div>
            )}
          </div>
        )}

        {/* ─── Loading State ────────────────────────────── */}
        {running && <ScrapeProgress step={progressStep} twoPass={twoPass} />}

        {/* ─── Stats Row ────────────────────────────────── */}
        {stats && !running && (
          <div className="flex gap-3 mb-5 flex-wrap">
            <StatCard label="Ads Scraped" value={stats.totalAdsScraped} />
            <StatCard label="Advertisers" value={stats.distinctAdvertisers} />
            <StatCard label="Products Found" value={stats.productsFound} accent />
            <StatCard label="Multi-Store" value={stats.multiSellerProducts} />
            <StatCard label="Test Now" value={stats.testNow} />
            <StatCard label="Investigate" value={stats.investigate} />
            <StatCard label="Watch" value={stats.watch} />
            {stats.rejected && (stats.rejected.domain > 0 || Object.keys(stats.rejected.offerType).length > 0) && (
              <StatCard
                label="Filtered Out"
                value={stats.rejected.domain + Object.values(stats.rejected.offerType).reduce((a, b) => a + b, 0)}
              />
            )}
          </div>
        )}

        {/* ─── Filters ──────────────────────────────────── */}
        {hasResults && !running && (
          <div className="flex items-center gap-3 mb-4 flex-wrap">
            <div className="flex gap-1.5">
              {(['all', 'test', 'investigate', 'watch', 'skip'] as Signal[]).map(s => {
                const cfg = SIGNAL_CONFIG[s] ?? { color: 'var(--accent)', bg: 'var(--accent-light)', border: 'var(--accent)', label: 'All', icon: '◈' };
                const count = s === 'all'
                  ? products.length
                  : products.filter(p => p.signal === s).length;
                return (
                  <button
                    key={s}
                    onClick={() => setSignalFilter(s)}
                    className="s-pill flex items-center gap-1.5"
                    data-active={signalFilter === s}
                    style={signalFilter === s ? { borderColor: cfg.border, background: cfg.bg, color: cfg.color } : {}}
                  >
                    {s === 'all' ? '◈ All' : `${cfg.icon} ${cfg.label}`}
                    <span
                      className="rounded-full px-1.5 text-[10px] min-w-[18px] text-center"
                      style={{ background: 'var(--surface-2)' }}
                    >
                      {count}
                    </span>
                  </button>
                );
              })}
            </div>

            <input
              value={search}
              onChange={e => setSearch(e.target.value)}
              placeholder="Search products..."
              className="s-input"
              style={{ flex: 1, maxWidth: 260, minWidth: 140 }}
            />

            <span className="text-xs ml-auto" style={{ color: 'var(--text-muted)' }}>
              {filteredProducts.length} of {products.length} products
            </span>
          </div>
        )}

        {/* ─── Product Table ─────────────────────────────── */}
        {hasResults && !running && (
          <div
            className="rounded-xl overflow-hidden"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
          >
            <table className="s-table" style={{ tableLayout: 'auto' }}>
              <thead>
                <tr>
                  <th style={{ width: 56 }}></th>
                  <th>Product</th>
                  <th style={{ width: 80 }}>Score</th>
                  <th>Why</th>
                  <th style={{ width: 70 }}>Ads</th>
                  <th style={{ width: 70 }}>Stores</th>
                  <th style={{ width: 100 }}>Supplier</th>
                  <th>Store</th>
                  <th style={{ width: 90 }}>Market</th>
                  <th style={{ width: 130 }}>Best Market</th>
                  <th style={{ width: 100 }}></th>
                </tr>
              </thead>
              <tbody>
                {filteredProducts.map((p) => (
                  <Fragment key={p.id}>
                    <tr
                      onClick={() => setExpandedId(expandedId === p.id ? null : p.id)}
                      style={{ cursor: 'pointer' }}
                    >
                      {/* Image */}
                      <td style={{ padding: '10px 12px' }}>
                        <ProductImage src={p.image} name={p.name} />
                      </td>

                      {/* Product name + signal */}
                      <td style={{ padding: '10px 12px', maxWidth: 260 }}>
                        <div className="font-semibold text-sm mb-0.5" style={{ color: 'var(--text)' }}>
                          {p.name.slice(0, 50)}{p.name.length > 50 ? '...' : ''}
                        </div>
                        <div className="flex items-center gap-2">
                          <SignalBadge signal={p.signal} />
                          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                            {p.pageName}
                          </span>
                        </div>
                      </td>

                      {/* Score */}
                      <td style={{ padding: '10px 12px' }}>
                        <div
                          className="text-lg font-bold"
                          style={{
                            color: p.score >= 50 ? '#10b981' : p.score >= 30 ? '#6366f1' : p.score >= 15 ? '#f59e0b' : 'var(--text-muted)',
                          }}
                        >
                          {p.score}
                        </div>
                      </td>

                      {/* Why */}
                      <td style={{ padding: '10px 12px', maxWidth: 240 }}>
                        <div className="text-xs leading-relaxed" style={{ color: 'var(--text-secondary)' }}>
                          {p.why}
                        </div>
                      </td>

                      {/* Ad count */}
                      <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                        <span className="text-sm font-semibold" style={{ color: 'var(--text)' }}>
                          {p.adCount}
                        </span>
                        {p.adVariants > 1 && (
                          <div className="text-[10px]" style={{ color: 'var(--text-muted)' }}>
                            {p.adVariants}× variants
                          </div>
                        )}
                      </td>

                      {/* Stores (distinctDomains) */}
                      <td
                        style={{ padding: '10px 12px', textAlign: 'center' }}
                        title={p.domains?.join(', ') || ''}
                      >
                        <span className="text-sm font-semibold" style={{ color: p.distinctDomains >= 3 ? 'var(--success)' : p.distinctDomains >= 2 ? 'var(--accent)' : 'var(--text-muted)' }}>
                          {p.distinctDomains}
                        </span>
                      </td>

                      {/* Supplier match (COGS + confidence) */}
                      <td style={{ padding: '10px 12px', textAlign: 'center' }}>
                        <SupplierCell match={p.supplier} />
                      </td>

                      {/* Store link */}
                      <td style={{ padding: '10px 12px' }}>
                        {p.storeLink ? (
                          <a
                            href={p.storeLink}
                            target="_blank"
                            rel="noopener noreferrer"
                            onClick={e => e.stopPropagation()}
                            className="text-xs font-medium hover:underline"
                            style={{ color: 'var(--accent)' }}
                          >
                            {p.storeDomain || 'Visit →'}
                          </a>
                        ) : (
                          <span className="text-xs" style={{ color: 'var(--text-muted)' }}>—</span>
                        )}
                      </td>

                      {/* Current marketplace */}
                      <td style={{ padding: '10px 12px' }}>
                        <span className="text-xs font-medium" style={{ color: 'var(--text-secondary)' }}>
                          {MARKETPLACES.find(m => m.code === p.currentMarketplace)?.flag ?? ''}{' '}
                          {p.currentMarketplace}
                        </span>
                      </td>

                      {/* Best market — live gap scan, falling back to the
                          run's static recommendation until one is run */}
                      <td style={{ padding: '10px 12px' }}>
                        <BestMarketCell
                          scan={marketScans[p.id]}
                          progress={scanProgress[p.id]}
                          fallback={p.recommendedMarketplace || ''}
                          onScan={() => handleMarketScan(p)}
                        />
                      </td>

                      {/* Add to pool */}
                      <td style={{ padding: '10px 12px' }}>
                        {addedToPool.has(p.id) ? (
                          <span className="text-xs font-medium" style={{ color: 'var(--success)' }}>
                            ✓ Added
                          </span>
                        ) : (
                          <button
                            onClick={e => { e.stopPropagation(); handleAddToPool(p); }}
                            className="s-btn s-btn-xs s-btn-accent-outline"
                          >
                            + Pool
                          </button>
                        )}
                      </td>
                    </tr>

                    {/* Expanded detail */}
                    {expandedId === p.id && (
                      <ProductDetail
                        key={`detail_${p.id}`}
                        product={p}
                        onClose={() => setExpandedId(null)}
                      />
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>

            {filteredProducts.length === 0 && (
              <div className="p-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
                No products match the current filter.
              </div>
            )}
          </div>
        )}

        {/* ─── Empty State ───────────────────────────────── */}
        {!hasResults && !running && !error && (
          <div
            className="rounded-xl p-12 text-center"
            style={{ background: 'var(--surface)', border: '1px dashed var(--border)' }}
          >
            <div className="text-5xl mb-4 opacity-40">📢</div>
            <div className="text-lg font-semibold mb-2" style={{ color: 'var(--text)' }}>
              Discover Winning Products
            </div>
            <div className="text-sm mx-auto mb-6" style={{ color: 'var(--text-muted)', maxWidth: 480 }}>
              Select a marketplace, choose your niche, and hit <strong style={{ color: 'var(--text)' }}>Start Research</strong>.
              The pipeline scrapes Meta Ad Library, clusters ads by creative similarity, and scores products
              by <strong style={{ color: 'var(--text)' }}>cross-store replication</strong>, <strong style={{ color: 'var(--text)' }}>run time</strong>, and <strong style={{ color: 'var(--text)' }}>ad variants</strong>.
            </div>
            <div className="flex justify-center gap-3 flex-wrap">
              {(['test', 'investigate', 'watch'] as const).map(s => {
                const cfg = SIGNAL_CONFIG[s];
                return (
                  <div
                    key={s}
                    className="rounded-lg px-3.5 py-2 text-xs font-semibold"
                    style={{ background: cfg.bg, border: `1px solid ${cfg.border}`, color: cfg.color }}
                  >
                    {cfg.icon} {cfg.label}
                  </div>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
