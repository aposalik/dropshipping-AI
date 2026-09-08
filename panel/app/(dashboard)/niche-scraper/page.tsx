'use client';
import { useState, useCallback, useEffect, Fragment } from 'react';
import { useTranslation, StaticText } from '@/lib/i18n';
import TopBar from '@/components/TopBar';
/* Shared with the overnight review page so a verdict never reads one
   colour on one screen and another elsewhere. */
import { VERDICT_CONFIG, FLAG } from '@/lib/market-display';
/* Pure, no server imports — safe in a client component. */
import { buildAdLibraryUrl } from '@/lib/ad-sources/types';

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
  /* Present only after ?action=crossref. A product that came from TikTok
     alone still arrives in this shape — its ad-side numbers are zeros,
     which mean "not applicable", not "measured zero". */
  sources?: ProductSource[];
  sourceTag?: SourceTag;
  tiktok?: TikTokSummary | null;
  /* Which TAB this row lives in, as opposed to `sources`, which is the
     badge. A cross-validated product is two rows — one per tab — and
     they differ only here. */
  platform?: ProductSource;
}

type ProductSource = 'facebook' | 'tiktok';
type SourceTag = '[FB only]' | '[TT only]' | '[FB+TT ✓]';

/* The TikTok fields worth surfacing; mirrors TikTokProduct in
   lib/tiktok-analyze.ts (the rest of it isn't rendered). */
interface TikTokSummary {
  distinctCreators: number;
  videoCount: number;
  totalPlays: number;
  maxPlays: number;
  medianPlays?: number;
  medianEngagementRate?: number;
  productConfidence?: number;
  productCategory?: string;
  productFunction?: string;
  problemSolved?: string;
  productEvidence?: string[];
  /* Two clocks. `first` is when the trend started (what the freshness
     bonus scores); `newest` is whether it is still alive. */
  daysSinceFirst: number | null;
  daysSinceNewest: number | null;
  hashtags: string[];
  topVideoUrl: string;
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
  /* Sub-scores behind `score`. Absent on rows scanned before the
     opportunity model shipped, and null when the lookup failed. */
  opportunity?: {
    demand: number;
    competition: number;
    saturation: number;
    headroom: number;
  } | null;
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

/* Returned by ?action=crossref. Kept separate from RunStats because it
   counts products by provenance, not ads by outcome. `crossValidated`
   counts PRODUCTS, not rows — each one appears in both tabs. */
interface CrossrefStats {
  facebookOnly: number;
  tiktokOnly: number;
  crossValidated: number;
  productsFound: number;
}

interface TikTokRunStats {
  totalVideosScraped: number;
  productQualifiedVideos: number;
  productsFound: number;
  rejected: {
    notPhysicalProduct: number;
    multipleProducts: number;
    lowProductConfidence: number;
    visionUnavailable: number;
  };
}

type Signal = 'all' | 'test' | 'investigate' | 'watch' | 'skip';

/* ─── Constants ─────────────────────────────────────────────── */
/* NL and BR were removed on request — they are out of the operating
   footprint, so offering them as a source market produced research
   nobody would act on. The six market-gap TARGET_COUNTRIES never
   included them, so a scrape sourced from NL could never be scored
   against its own market either. */
const MARKETPLACES = [
  { code: 'US', label: 'United States', flag: '🇺🇸' },
  { code: 'GB', label: 'United Kingdom', flag: '🇬🇧' },
  { code: 'DE', label: 'Germany', flag: '🇩🇪' },
  { code: 'FR', label: 'France', flag: '🇫🇷' },
  { code: 'AU', label: 'Australia', flag: '🇦🇺' },
  { code: 'CA', label: 'Canada', flag: '🇨🇦' },
  { code: 'IT', label: 'Italy', flag: '🇮🇹' },
  { code: 'ES', label: 'Spain', flag: '🇪🇸' },
];

/* TikTok item budget for the whole run (both passes combined), not per
   pass — see splitTikTokBudget. The actor bills per run AND per result,
   so this is the user's cost dial. */
const TIKTOK_LIMITS = [50, 100, 200];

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
  const { tx } = useTranslation();
  const cfg = SIGNAL_CONFIG[signal] ?? SIGNAL_CONFIG.skip;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
      style={{ background: cfg.bg, color: cfg.color, border: `1px solid ${cfg.border}` }}
    >
      {cfg.icon} {tx(cfg.label)}
    </span>
  );
}

/* ─── Source Badge ──────────────────────────────────────────────
   Provenance, not quality. Rendered for every product once the crossref
   step has run so a high score is always readable against the evidence
   behind it: a [TT only] row has no ad-library history at all, and its
   ad-side columns are zeros by construction.

   [FB+TT ✓] carries NO score change. It is evidence for the reader, not
   a ranking input — the two tabs score on different measurements (ad
   domains vs creators and plays) and a bonus on one side would be
   scored against numbers it does not share.
   ────────────────────────────────────────────────────────────────── */
const SOURCE_CONFIG: Record<SourceTag, { color: string; bg: string; title: string }> = {
  '[FB only]':  { color: '#3b82f6', bg: 'rgba(59,130,246,0.12)',  title: 'Found in the Meta Ad Library only' },
  '[TT only]':  { color: '#ec4899', bg: 'rgba(236,72,153,0.12)',  title: 'Found on TikTok only — no ad-library history, ad metrics are N/A' },
  '[FB+TT ✓]':  { color: '#10b981', bg: 'rgba(16,185,129,0.14)',  title: 'Cross-platform validated — the same product appears in both tabs. Score unchanged.' },
};

function SourceBadge({ tag, tiktok }: { tag?: SourceTag; tiktok?: TikTokSummary | null }) {
  const { tx } = useTranslation();
  if (!tag) return null;
  const cfg = SOURCE_CONFIG[tag];
  const detail = tiktok
    ? ` · ${tiktok.distinctCreators} ${tx('creators')}, ${fmtPlays(tiktok.totalPlays)} ${tx('plays')}`
    : '';
  return (
    <span
      title={tx(cfg.title) + detail}
      className="inline-flex items-center rounded px-1.5 py-0.5 text-[10px] font-bold font-mono"
      style={{ background: cfg.bg, color: cfg.color }}
    >
      {tag}
    </span>
  );
}

function fmtPlays(n: number): string {
  if (n >= 1_000_000) return `${(n / 1_000_000).toFixed(1)}M`;
  if (n >= 1_000) return `${Math.round(n / 1_000)}K`;
  return String(n);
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
  const { tx } = useTranslation();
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
          <span>{tx(m.label)}</span>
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
  const { tx } = useTranslation();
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
          title={tx("Score every other market on demand, competition, saturation and creative headroom — then recommend the best opportunity, not the busiest market")}
        >
          <StaticText text={"🎯 Find Best Market"} /></button>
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
          {allUnknown ? tx("⚪ lookup failed") : tx("🔴 no gap found")}
        </span>
        {/* A failed scan is the case that most needs a retry, and the
            old cell offered none — the row was stuck on its worst
            result until the whole search was re-run. */}
        <button
          onClick={e => { e.stopPropagation(); onScan(); }}
          className="block text-[10px] mt-1 underline"
          style={{ color: 'var(--text-muted)' }}
          title={tx("Run the market scan again (costs another Apify lookup per country)")}
        >
          <StaticText text={"re-scan"} /></button>
      </div>
    );
  }

  const top = scan.verdicts.find(v => v.country === scan.best)!;
  const cfg = VERDICT_CONFIG[top.verdict] ?? VERDICT_CONFIG.unknown;
  const o = top.opportunity;

  return (
    <div title={[
      ...top.reasons,
      o && `${tx('Opportunity')} — ${tx('demand')} ${o.demand} · ${tx('competition')} ${o.competition} · ${tx('saturation')} ${o.saturation} · ${tx('headroom')} ${o.headroom}`,
    ].filter(Boolean).join(' · ')}>
      <div
        className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold"
        style={{ background: cfg.bg, color: cfg.color }}
      >
        {FLAG[top.country] ?? ''} {top.country} {tx(cfg.label)}
      </div>
      <div className="text-[10px] mt-1 flex items-center gap-1" style={{ color: 'var(--text-muted)' }}>
        <span>{top.score}</span>
        {/* Confidence is surfaced, not hidden: a GO built on an
            untranslated query is exactly the false gap this warns about. */}
        {top.confidence !== 'high' && (
          <span title={tx("Lower confidence — see reasons")} style={{ color: '#f59e0b' }}>
            ⚠ {top.confidence}
          </span>
        )}
        {top.gpsr && <span title={tx("EU GPSR: Responsible Person required")}>⚖</span>}
        <button
          onClick={e => { e.stopPropagation(); onScan(); }}
          className="underline"
          title={tx("Run the market scan again (costs another Apify lookup per country)")}
        >
          ↻
        </button>
      </div>
    </div>
  );
}

/* ─── Supplier match cell ───────────────────────────────────── */
function SupplierCell({ match }: { match?: SupplierMatch | null }) {
  const { tx } = useTranslation();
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
        title={match.reason ? `${match.reason} (${tx('searched')} "${match.query}")` : `${tx('searched')} "${match.query}"`}
      >
        <StaticText text={"none"} /></span>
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
        {confirmed ? tx("📷 confirmed") : `${Math.round(match.confidence * 100)}% title`}
      </div>
    </a>
  );
}

/* ─── Progress Steps ────────────────────────────────────────── */
function ScrapeProgress({ step, twoPass, tiktok }: { step: number; twoPass: boolean; tiktok: boolean }) {
  const { tx } = useTranslation();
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

  /* TikTok runs in parallel with the Meta leg but is polled after it,
     so its steps land between scoring and the supplier pass. Inserted
     rather than appended to keep "Matching suppliers" last — it runs
     over the merged list. */
  if (tiktok) {
    steps.splice(4, 0,
      { label: 'TikTok product validation', icon: '🎵' },
      { label: 'Cross-platform reference', icon: '🔗' },
    );
  }

  return (
    <div
      className="rounded-xl p-8 flex flex-col items-center gap-6"
      style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
    >
      <div className="s-spinner" style={{ width: 40, height: 40 }} />
      <div className="text-center">
        <div className="text-base font-semibold mb-1" style={{ color: 'var(--text)' }}>
          <StaticText text={"Discovering winning products..."} /></div>
        <div className="text-sm" style={{ color: 'var(--text-muted)' }}>
          <StaticText text={"This may take 2-4 minutes. Quality over speed."} /></div>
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
            {tx(s.label)}
            {i < step && <span className="text-green-500">✓</span>}
            {i === step && <span className="s-spinner" style={{ width: 14, height: 14 }} />}
          </div>
        ))}
      </div>
    </div>
  );
}

/* Product name is the ad headline — long, brand-laden, and useless as a
   search term. Take the leading noun phrase, which is what the Ad
   Library actually matches on. Shared by the market scan and the
   "View All Product Ads" link so the two never search different things
   for the same row. */
function productSearchQuery(p: Pick<MetaProduct, 'name'>): string {
  return p.name.split(/[|,–—-]/)[0].trim().slice(0, 60) || p.name;
}

/* ─── Product Row (expanded detail) ─────────────────────────── */
function ProductDetail({ product, market, onClose }: {
  product: MetaProduct; market: string; onClose: () => void;
}) {
  const { locale, tx } = useTranslation();
  /* The row's OWN market when known — a product discovered in the UK
     should open its competitor search in the UK, not in whatever the
     dropdown happens to say now. */
  const country = product.currentMarketplace || market || 'US';
  const allAdsUrl = buildAdLibraryUrl(productSearchQuery(product), country);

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
              <SourceBadge tag={product.sourceTag} tiktok={product.tiktok} />
              {product.pageLikes > 0 && (
                <span className="text-xs" style={{ color: 'var(--text-muted)' }}>
                  {product.pageLikes.toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-US')} {' '}<StaticText text={"page likes"} /></span>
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

            {/* TikTok evidence — the organic side of the same product.
                Creator count, not video count, is the signal: one
                creator posting ten times is spam, ten creators posting
                once each is demand. */}
            {product.tiktok && (
              <div
                className="text-xs rounded-lg p-3 mb-3"
                style={{ background: 'rgba(236,72,153,0.07)', border: '1px solid rgba(236,72,153,0.25)', maxWidth: 600 }}
              >
                <div className="font-semibold mb-1 flex items-center gap-2" style={{ color: '#ec4899' }}>
                  <span><StaticText text={"🎵 TikTok product signal"} /></span>
                  {product.tiktok.productConfidence !== undefined && (
                    <span
                      className="rounded-full px-2 py-0.5 text-[10px]"
                      style={{ background: 'rgba(16,185,129,0.14)', color: '#10b981' }}
                    >
                      {product.tiktok.productConfidence}<StaticText text={"% product confidence"} /></span>
                  )}
                </div>
                {(product.tiktok.productFunction || product.tiktok.problemSolved) && (
                  <div className="mb-1.5" style={{ color: 'var(--text)' }}>
                    {product.tiktok.productCategory && <strong>{product.tiktok.productCategory}: </strong>}
                    {product.tiktok.productFunction}
                    {product.tiktok.problemSolved && ` · ${tx('Solves:')} ${product.tiktok.problemSolved}`}
                  </div>
                )}
                <div style={{ color: 'var(--text-secondary)' }}>
                  {product.tiktok.distinctCreators} {' '}<StaticText text={"creators ·"} />{' '}{product.tiktok.videoCount} {' '}<StaticText text={"videos ·"} />{' '}
                  {product.tiktok.medianPlays !== undefined
                    ? `${fmtPlays(product.tiktok.medianPlays)} ${tx('median plays')}`
                    : `${fmtPlays(product.tiktok.totalPlays)} ${tx('total plays')}`}
                  {' '}<StaticText text={"(top"} />{' '}{fmtPlays(product.tiktok.maxPlays)})
                  {product.tiktok.medianEngagementRate !== undefined
                    && ` · ${product.tiktok.medianEngagementRate.toFixed(1)}% ${tx('median engagement')}`}
                  {product.tiktok.daysSinceFirst !== null
                    && product.tiktok.daysSinceFirst !== undefined
                    && ` · ${tx('started')} ${product.tiktok.daysSinceFirst}${tx('d')} ${tx('ago')}`}
                  {product.tiktok.daysSinceNewest !== null
                    && product.tiktok.daysSinceNewest !== undefined
                    && ` · ${tx('last post')} ${product.tiktok.daysSinceNewest}${tx('d')} ${tx('ago')}`}
                </div>
                {product.tiktok.productEvidence && product.tiktok.productEvidence.length > 0 && (
                  <div className="mt-1" style={{ color: 'var(--text-muted)' }}>
                    <StaticText text={"Evidence:"} />{' '}{product.tiktok.productEvidence.join(' · ')}
                  </div>
                )}
                {/* Both clocks, because they answer different questions:
                    "started" is how early we are, "last post" is whether
                    the trend is still alive. A 20-day-old trend with no
                    post in 70 days is over, not new. */}
                {product.tiktok.hashtags?.length > 0 && (
                  <div className="mt-1 font-mono" style={{ color: 'var(--text-muted)' }}>
                    {product.tiktok.hashtags.slice(0, 8).map(h => `#${h}`).join(' ')}
                  </div>
                )}
                {product.tiktok.topVideoUrl && (
                  <a
                    href={product.tiktok.topVideoUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-block mt-1.5"
                    style={{ color: '#ec4899' }}
                  >
                    <StaticText text={"▶ Top video"} /></a>
                )}
              </div>
            )}

            {/* Meta pills */}
            <div className="flex gap-2 flex-wrap">
              <span className="s-badge s-badge-accent">
                {product.adVariants}<StaticText text={"× ad variants"} /></span>
              <span className="s-badge s-badge-muted">
                {product.daysRunning} {' '}<StaticText text={"days running"} /></span>
              <span className="s-badge s-badge-muted">
                {product.adCount} {' '}<StaticText text={"ad"} />{product.adCount !== 1 ? 's' : ''}
              </span>
              {product.distinctDomains >= 2 && (
                <span className="s-badge s-badge-accent">
                  {product.distinctDomains} {' '}<StaticText text={"stores"} /></span>
              )}
              {product.euReach !== null && product.euReach > 0 && (
                <span className="s-badge s-badge-accent">
                  {product.euReach >= 1000 ? `${Math.round(product.euReach / 1000)}K` : product.euReach} {' '}<StaticText text={"EU reach"} /></span>
              )}
              {product.collationDelta !== null && product.collationDelta > 0 && (
                <span className="s-badge s-badge-accent">
                  +{product.collationDelta} {' '}<StaticText text={"stores vs last scan"} /></span>
              )}
              {product.hasVideo && (
                <span className="s-badge s-badge-muted"><StaticText text={"📹 Video ad"} /></span>
              )}
              {product.ctaText && (
                <span className="s-badge s-badge-muted"><StaticText text={"CTA:"} />{' '}{product.ctaText}</span>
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
                  <StaticText text={"🔗 Visit Store"} /></a>
              )}
              {product.adLibraryUrl && (
                <a
                  href={product.adLibraryUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="s-btn s-btn-sm s-btn-ghost"
                  title={tx("The one ad this row was built from")}
                >
                  <StaticText text={"📢 View Ad"} /></a>
              )}
              {/* A different question from "View Ad": that opens the single
                  creative we scored, this opens the whole competitive set
                  for the product — every seller, offer, hook and variant
                  currently running. Keyword search, not the ad permalink. */}
              <a
                href={allAdsUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="s-btn s-btn-sm s-btn-secondary"
                title={`Search the Ad Library in ${country} for every ad running for "${productSearchQuery(product)}" — competitors, creatives, offers and variants`}
              >
                <StaticText text={"🔎 View All Product Ads"} /></a>
              <button onClick={onClose} className="s-btn s-btn-sm s-btn-ghost ml-auto">
                <StaticText text={"Close"} /></button>
            </div>
          </div>
        </div>
      </td>
    </tr>
  );
}

/* ─── Main Page ──────────────────────────────────────────────── */
export default function NicheScraperPage() {
  const { tx } = useTranslation();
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
  /* Same contract as supplierNote: the Meta scan stands on its own, so
     a dead TikTok actor is a note, never an error. */
  const [tiktokNote, setTiktokNote] = useState<string | null>(null);
  const [tiktokEnabled, setTiktokEnabled] = useState(true);
  /* Two independent lists, never one. `products` is the Facebook tab —
     it is also what a Meta-only run produces, so nothing about the
     single-platform path changes. */
  const [ttProducts, setTtProducts] = useState<MetaProduct[]>([]);
  const [tab, setTab] = useState<ProductSource>('facebook');
  const [crossrefStats, setCrossrefStats] = useState<CrossrefStats | null>(null);
  const [tiktokStats, setTiktokStats] = useState<TikTokRunStats | null>(null);
  const [signalFilter, setSignalFilter] = useState<Signal>('all');
  const [expandedId, setExpandedId] = useState<string | null>(null);
  const [addedToPool, setAddedToPool] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState('');
  /* Default ON. Pass 1 only buys hook ads; Pass 2 is the pass that
     searches the product nouns those ads revealed, which is where the
     actual products come from. Defaulting it off made the weak mode the
     normal one. Still switchable — it roughly doubles the Apify bill. */
  const [twoPass, setTwoPass] = useState(true);
  /* Total TikTok items for the whole run, split across both passes
     server-side. Previously fixed at 200 PER PASS, which is how a
     "200 ad" request turned into ~1 000 scraped items. */
  const [tiktokLimit, setTiktokLimit] = useState(200);
  const [marketScans, setMarketScans] = useState<Record<string, MarketScan>>({});
  const [scanProgress, setScanProgress] = useState<Record<string, ScanProgress>>({});
  const [poolIds, setPoolIds] = useState<Record<string, number>>({});

  /* Seed "✓ Added" from the database on mount. Without this the badge
     lived only in React state, so a refresh made every pooled product
     look un-pooled and the obvious next action was to add it twice. */
  useEffect(() => {
    let cancelled = false;
    (async () => {
      try {
        const res = await fetch('/api/niche-scraper/pool');
        if (!res.ok) return;
        const data = await res.json() as { items?: Array<Record<string, unknown>> };
        if (cancelled || !data.items) return;
        setAddedToPool(new Set(
          data.items.map(r => String(r.product_name ?? '').toLowerCase()).filter(Boolean),
        ));
      } catch { /* Pool state is a convenience; the page works without it. */ }
    })();
    return () => { cancelled = true; };
  }, []);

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

  /* TikTok's own poller. Separate from pollUntilDone because it hits a
     different action and, more importantly, must never throw: every
     TikTok failure downgrades to Meta-only results. Returns '' when the
     run is unusable, and gives up after ~8 min so a wedged actor can't
     hold the button hostage. */
  const pollTikTok = useCallback(async (runId: string): Promise<string> => {
    const deadline = Date.now() + 8 * 60_000;
    while (Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 5000));
      try {
        const res = await fetch(`/api/niche-scraper/run?action=tiktok-status&tiktokRunId=${runId}`);
        const data = await res.json() as { status?: string; datasetId?: string; failed?: boolean };
        if (data.status === 'SUCCEEDED') return data.datasetId ?? '';
        if (data.failed || ['FAILED', 'ABORTED', 'TIMED-OUT'].includes(data.status ?? '')) {
          setTiktokNote(`${tx('TikTok run')} ${data.status ?? tx('failed')} — ${tx('showing Meta results only')}`);
          return '';
        }
      } catch {
        /* Transient network blip; the next tick retries. */
      }
    }
    setTiktokNote(tx('TikTok run timed out — showing Meta results only'));
    return '';
  }, [tx]);

  const handleRun = useCallback(async () => {
    setRunning(true);
    setError(null);
    setSupplierNote(null);
    setTiktokNote(null);
    setProducts([]);
    setTtProducts([]);
    setTab('facebook');
    setStats(null);
    setCrossrefStats(null);
    setTiktokStats(null);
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
          tiktok: tiktokEnabled,
          tiktokLimit,
        }),
      });
      const startData = await startRes.json() as {
        runId?: string; datasetId?: string;
        market?: string; niche?: string;
        tiktokRunId?: string; tiktokDatasetId?: string; tiktokError?: string;
        error?: string;
      };
      if (!startRes.ok || startData.error) {
        setError(startData.error ?? tx('Failed to start scraping'));
        return;
      }
      /* The route already tried to start TikTok and reported failure
         without failing the request — surface it and carry on. */
      if (startData.tiktokError) setTiktokNote(startData.tiktokError);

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
        setError(resultsData.error ?? tx('Failed to process results'));
        return;
      }

      setProducts(resultsData.products ?? []);
      setStats(resultsData.stats ?? null);

      /* ── Steps 5-6: the TikTok leg and the cross-reference ──────
         The TikTok actor has been running since the POST, in parallel
         with Meta — it is only *polled* here, after Meta's results are
         already on screen. Wrapped whole in try/catch because TikTok is
         additive: anything that goes wrong on this side leaves the Meta
         list exactly as it is. */
      let crossrefCount: number | null = null;
      if (startData.tiktokRunId) {
        setProgressStep(4);
        try {
          const ttPass1 = await pollTikTok(startData.tiktokRunId);
          if (ttPass1) {
            let ttDatasetId = ttPass1;

            /* Same shape as Meta's pass 2: mine product nouns out of
               pass 1, supplier-gate them, scrape again. Skips silently
               when nothing repeats across creators. */
            if (twoPass) {
              const ttP2Res = await fetch(
                `/api/niche-scraper/run?action=tiktok-pass2&tiktokPass1DatasetId=${ttPass1}`
                + `&tiktokLimit=${tiktokLimit}&twoPass=${twoPass}`,
              );
              const ttP2 = await ttP2Res.json() as {
                tiktokRunId?: string; tiktokDatasetId?: string;
                skip?: boolean; error?: string;
              };
              if (ttP2.tiktokRunId && !ttP2.skip) {
                const done = await pollTikTok(ttP2.tiktokRunId);
                if (done) ttDatasetId = ttP2.tiktokDatasetId ?? done;
              }
            }

            const ttRes = await fetch(
              `/api/niche-scraper/run?action=tiktok-results&tiktokDatasetId=${ttDatasetId}`
              + `&tiktokPass1DatasetId=${ttPass1}&niche=${encodeURIComponent(nicheKey)}`
              + `&tiktokLimit=${tiktokLimit}&twoPass=${twoPass}`,
            );
            const ttData = await ttRes.json() as {
              products?: unknown[];
              stats?: TikTokRunStats;
              error?: string;
            };
            if (!ttRes.ok || ttData.error) {
              setTiktokNote(ttData.error ?? tx('TikTok results unavailable'));
            } else {
              setTiktokStats(ttData.stats ?? null);
              setProgressStep(5);
              const xrefRes = await fetch(
                `/api/niche-scraper/run?action=crossref&niche=${encodeURIComponent(nicheKey)}`,
              );
              const xrefData = await xrefRes.json() as {
                facebook?: MetaProduct[]; tiktok?: MetaProduct[];
                stats?: CrossrefStats; error?: string;
              };
              const fbList = xrefData.facebook ?? [];
              const ttList = xrefData.tiktok ?? [];
              if (xrefRes.ok && (fbList.length || ttList.length)) {
                /* Two lists in, two lists out. The Facebook list is
                   replaced rather than appended to because crossref
                   re-emits it with the [FB+TT ✓] badges attached. */
                setProducts(fbList);
                setTtProducts(ttList);
                setCrossrefStats(xrefData.stats ?? null);
                crossrefCount = fbList.length + ttList.length;
              } else if (xrefData.error) {
                setTiktokNote(xrefData.error);
              }
            }
          }
        } catch (e) {
          setTiktokNote(`${tx('TikTok leg failed:')} ${(e as Error).message} — ${tx('Meta results kept')}`);
        }
      }

      /* Step 7: supplier match. Separate call because CJ throttles to
         ~1 req/sec; results are already on screen while this runs, and a
         failure here must not discard the scan. Runs over BOTH lists —
         TikTok-only products need sourcing just as much, and they have
         no ad-library signal to fall back on if the waterfall skips
         them. */
      const listLength = crossrefCount ?? resultsData.products?.length ?? 0;
      if (listLength > 0) {
        setProgressStep(startData.tiktokRunId ? 6 : 4);
        try {
          const supRes = await fetch(
            `/api/niche-scraper/run?action=supplier&niche=${encodeURIComponent(nicheKey)}`,
          );
          const supData = await supRes.json() as {
            products?: MetaProduct[]; facebook?: MetaProduct[]; tiktok?: MetaProduct[];
            error?: string;
          };
          if (supRes.ok && (supData.facebook?.length || supData.tiktok?.length)) {
            /* Crossref shape: each list comes back separately re-ranked,
               because the supplier gate moves scores. */
            setProducts(supData.facebook ?? []);
            setTtProducts(supData.tiktok ?? []);
          } else if (supRes.ok && supData.products?.length) {
            /* Meta-only run — one list, and it is the Facebook tab. */
            setProducts(supData.products);
          } else if (supData.error) {
            setSupplierNote(supData.error);
          }
        } catch {
          setSupplierNote(tx('Supplier matching failed — scores exclude sourcing'));
        }
      }
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setRunning(false);
    }
  }, [market, niche, twoPass, tiktokEnabled, tiktokLimit, pollUntilDone, pollTikTok, tx]);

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

    const query = productSearchQuery(product);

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
      setError(`${tx('Market scan failed:')} ${(e as Error).message}`);
    } finally {
      setScanProgress(prev => {
        const next = { ...prev };
        delete next[product.id];
        return next;
      });
    }
  }, [market, tx]);

  const handleAddToPool = useCallback(async (product: MetaProduct) => {
    /* If a gap scan was run, its winner supersedes the run's static
       recommendation — it is the measured answer, not a heuristic. The
       full scan travels with the product so the team can see the
       reasoning rather than trusting a bare country code. */
    const scan = marketScans[product.id];
    try {
      const res = await fetch('/api/niche-scraper/pool', {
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
          /* Everything the research produced, not just the scoring
             inputs. The upstream evidence — Apify dataset, session row,
             supplier cache entry — all expires; this JSON blob is the
             only durable record of WHY the product was pooled, so it
             carries the sourcing, reach and creative fields the columns
             have no home for. */
          meta_json: JSON.stringify({
            distinctDomains: product.distinctDomains,
            domains: product.domains,
            /* Provenance travels with the product into the pool — a
               [TT only] row's zeroed ad columns are otherwise
               indistinguishable from a dead Meta product. */
            sources: product.sources,
            sourceTag: product.sourceTag,
            platform: product.platform,
            tiktok: product.tiktok ?? undefined,
            /* Sourcing: the pooled product is the one someone will try
               to buy, and a row with no supplier is a different task
               from one with a confirmed CJ match and a COGS. */
            supplier: product.supplier ?? undefined,
            euReach: product.euReach,
            collationDelta: product.collationDelta,
            hasVideo: product.hasVideo,
            ctaText: product.ctaText,
            adVariants: product.adVariants,
            /* Provenance of the SEARCH, so a pooled row can be traced
               back to the run that produced it. */
            niche,
            sourceMarket: market,
            searchQuery: productSearchQuery(product),
            allAdsUrl: buildAdLibraryUrl(
              productSearchQuery(product), product.currentMarketplace || market || 'US',
            ),
            pooledAt: new Date().toISOString(),
          }),
        }),
      });
      /* The route reports WHY it failed in the body; a bare "HTTP 500" sent
         us hunting through server logs for a one-line schema error. */
      const data = await res.json().catch(() => ({})) as { id?: number; error?: string };
      if (!res.ok) throw new Error(data.error || `HTTP ${res.status}`);
      /* Keyed on the NAME, not the run-scoped product id: ids are
         regenerated every scrape, so an id-keyed set could never be
         rehydrated from the database and "✓ Added" died on refresh. */
      setAddedToPool(prev => new Set(prev).add(product.name.toLowerCase()));
      if (data.id) setPoolIds(prev => ({ ...prev, [product.name.toLowerCase()]: data.id! }));
    } catch (e) {
      /* Was a bare `catch {}`. A save that silently does nothing while
         the button still flips to "✓ Added" is the worst outcome here —
         the user believes the product is stored and it is not. */
      setError(`${tx('Could not add')} "${product.name}" ${tx('to the pool:')} ${(e as Error).message}`);
    }
  }, [marketScans, niche, market, tx]);

  /* A scan run AFTER pooling is the common order — Find Best Market
     costs money, so it usually happens once the product is a keeper.
     Patch it onto the stored row instead of stranding it in page state. */
  useEffect(() => {
    for (const [productId, scan] of Object.entries(marketScans)) {
      const name = [...products, ...ttProducts].find(p => p.id === productId)?.name;
      if (!name) continue;
      const poolId = poolIds[name.toLowerCase()];
      if (!poolId) continue;
      fetch('/api/niche-scraper/pool', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: poolId, market_scan_json: JSON.stringify(scan) }),
      }).catch(() => { /* Best effort — the scan is still in page state. */ });
    }
    // Runs on new scans only; poolIds/products are read, not tracked.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [marketScans]);

  /* The visible list is one tab's list, never a concatenation. Filters,
     counts and the table all read this. */
  const tabProducts = tab === 'tiktok' ? ttProducts : products;

  const filteredProducts = tabProducts.filter(p => {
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

  const hasResults = products.length > 0 || ttProducts.length > 0;
  /* Tabs appear only when there is a second list to switch to; a
     Meta-only run keeps the single-table page it always had. */
  const showTabs = ttProducts.length > 0;

  return (
    <div>
      <TopBar title={t('nicheScraper.title')} subtitle={tx("Meta Ad Library + TikTok · Product-First Discovery")} />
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
                <StaticText text={"Which marketplace do you want to research?"} /></span>
            </div>
            <MarketplaceSelector selected={market} onSelect={setMarket} />
          </div>

          {/* Niche + Run */}
          <div className="p-5 flex items-center gap-4 flex-wrap">
            <div>
              <label className="s-label"><StaticText text={"Niche"} /></label>
              <select
                value={niche}
                onChange={e => setNiche(e.target.value)}
                className="s-input"
                style={{ width: 220 }}
              >
                {NICHES.map(n => <option key={n} value={n}>{tx(n)}</option>)}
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
              <StaticText text={"Two-Pass Search"} /></button>

            {/* TikTok is a second, independent scan — its own actor, its
                own bill (~$0.30-0.50/run). Off means the Meta pipeline
                behaves exactly as before. */}
            <button
              onClick={() => setTiktokEnabled(!tiktokEnabled)}
              disabled={running}
              title={tx("Run an independent TikTok scan in parallel and merge the two lists")}
              className="flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-medium transition-all cursor-pointer"
              style={{
                background: tiktokEnabled ? 'var(--accent-light)' : 'var(--surface-2)',
                border: `1.5px solid ${tiktokEnabled ? 'var(--accent)' : 'var(--border)'}`,
                color: tiktokEnabled ? 'var(--accent)' : 'var(--text-muted)',
                opacity: running ? 0.5 : 1,
              }}
            >
              <span style={{
                display: 'inline-block',
                width: 32, height: 18, borderRadius: 9,
                background: tiktokEnabled ? 'var(--accent)' : 'var(--border)',
                position: 'relative', transition: 'background 0.2s',
              }}>
                <span style={{
                  display: 'block', width: 14, height: 14, borderRadius: '50%',
                  background: '#fff', position: 'absolute', top: 2,
                  left: tiktokEnabled ? 16 : 2, transition: 'left 0.2s',
                }} />
              </span>
              🎵 TikTok
            </button>

            {/* Hard ad budget. The actor bills per result, so this is a
                spend control, not a display preference — the number picked
                here is the maximum number of videos the run may pull,
                split across both passes. */}
            {tiktokEnabled && (
              <div>
                <label className="s-label"><StaticText text={"TikTok ads"} /></label>
                <select
                  value={tiktokLimit}
                  onChange={e => setTiktokLimit(Number(e.target.value))}
                  disabled={running}
                  title={tx("Maximum TikTok videos this run may process, across both passes")}
                  className="s-input"
                  style={{ width: 110 }}
                >
                  {TIKTOK_LIMITS.map(n => <option key={n} value={n}>{n} {' '}<StaticText text="ads" /></option>)}
                </select>
              </div>
            )}

            <button
              onClick={handleRun}
              disabled={running}
              className="s-btn s-btn-primary"
              style={{ padding: '12px 28px', fontSize: 15 }}
            >
              {running ? (
                <>
                  <span className="s-spinner" style={{ width: 16, height: 16 }} />
                  <StaticText text={"Scraping..."} /></>
              ) : (
                <><StaticText text={"▶ Start Research"} /></>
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
            <strong><StaticText text={"Error:"} /></strong> {error}
            {error.includes('token') && (
              <div className="mt-1 text-xs">
                <StaticText text={"Go to"} />{' '}<a href="/settings" style={{ color: 'var(--accent)' }}><StaticText text={"Settings"} /></a> {' '}<StaticText text={"→ add your Apify API token."} /></div>
            )}
          </div>
        )}

        {/* ─── Supplier warning (scan itself succeeded) ─── */}
        {supplierNote && !running && (
          <div
            className="rounded-xl p-4 mb-6 text-sm"
            style={{ background: 'var(--warning-light, rgba(245,158,11,0.1))', border: '1px solid rgba(245,158,11,0.3)', color: 'var(--warning, #f59e0b)' }}
          >
            <strong><StaticText text={"Supplier matching skipped:"} /></strong> {supplierNote}
            {supplierNote.includes('configured') && (
              <div className="mt-1 text-xs">
                <StaticText text={"Go to"} />{' '}<a href="/settings" style={{ color: 'var(--accent)' }}><StaticText text={"Settings"} /></a> {' '}<StaticText text={"→ add your CJ API key."} /></div>
            )}
          </div>
        )}

        {/* ─── TikTok warning (Meta scan still valid) ───── */}
        {tiktokNote && !running && (
          <div
            className="rounded-xl p-4 mb-6 text-sm"
            style={{ background: 'rgba(236,72,153,0.08)', border: '1px solid rgba(236,72,153,0.3)', color: '#ec4899' }}
          >
            <strong><StaticText text={"TikTok source unavailable:"} /></strong> {tiktokNote}
            <div className="mt-1 text-xs" style={{ color: 'var(--text-muted)' }}>
              <StaticText text={"Meta Ad Library results below are complete and unaffected."} /></div>
          </div>
        )}

        {/* ─── Loading State ────────────────────────────── */}
        {running && <ScrapeProgress step={progressStep} twoPass={twoPass} tiktok={tiktokEnabled} />}

        {/* ─── Stats Row ────────────────────────────────── */}
        {stats && !running && (
          <div className="flex gap-3 mb-5 flex-wrap">
            <StatCard label={tx("Ads Scraped")} value={stats.totalAdsScraped} />
            <StatCard label={tx("Advertisers")} value={stats.distinctAdvertisers} />
            <StatCard label={tx("Products Found")} value={stats.productsFound} accent />
            <StatCard label={tx("Multi-Store")} value={stats.multiSellerProducts} />
            <StatCard label={tx("Test Now")} value={stats.testNow} />
            <StatCard label={tx("Investigate")} value={stats.investigate} />
            <StatCard label={tx("Watch")} value={stats.watch} />
            {stats.rejected && (stats.rejected.domain > 0 || Object.keys(stats.rejected.offerType).length > 0) && (
              <StatCard
                label={tx("Filtered Out")}
                value={stats.rejected.domain + Object.values(stats.rejected.offerType).reduce((a, b) => a + b, 0)}
              />
            )}
            {tiktokStats && (
              <>
                <StatCard label={tx("TT Videos")} value={tiktokStats.totalVideosScraped} />
                <StatCard label={tx("TT Product-Qualified")} value={tiktokStats.productQualifiedVideos} accent />
                <StatCard
                  label={tx("TT Non-Products Rejected")}
                  value={
                    tiktokStats.rejected.notPhysicalProduct
                    + tiktokStats.rejected.multipleProducts
                    + tiktokStats.rejected.lowProductConfidence
                    + tiktokStats.rejected.visionUnavailable
                  }
                />
              </>
            )}
            {/* Provenance split — only meaningful once crossref ran. */}
            {crossrefStats && (
              <>
                <StatCard label={tx("FB only")} value={crossrefStats.facebookOnly} />
                <StatCard label={tx("TikTok only")} value={crossrefStats.tiktokOnly} />
                <StatCard label={tx("Cross-Validated")} value={crossrefStats.crossValidated} accent />
              </>
            )}
          </div>
        )}

        {/* ─── Platform Tabs ────────────────────────────────
            Two lists, two tables. They are never interleaved: Facebook
            ranks on distinct advertising domains, TikTok on distinct
            creators and plays, and a single ordering over both would be
            sorting two different measurements against each other. A
            product found on both appears in BOTH tabs, badged. */}
        {showTabs && !running && (
          <div className="flex gap-2 mb-4">
            {([
              { key: 'facebook' as const, label: 'Facebook Finds', icon: '📘', color: '#3b82f6', n: products.length },
              { key: 'tiktok' as const, label: 'TikTok Finds', icon: '🎵', color: '#ec4899', n: ttProducts.length },
            ]).map(x => (
              <button
                key={x.key}
                onClick={() => { setTab(x.key); setExpandedId(null); }}
                className="flex items-center gap-2 rounded-lg px-4 py-2.5 text-sm font-semibold transition-all cursor-pointer"
                style={{
                  background: tab === x.key ? `${x.color}1f` : 'var(--surface-2)',
                  color: tab === x.key ? x.color : 'var(--text-muted)',
                  border: `1px solid ${tab === x.key ? x.color : 'var(--border)'}`,
                }}
              >
                {x.icon} {tx(x.label)}
                <span
                  className="rounded-full px-1.5 text-[10px] min-w-[18px] text-center"
                  style={{ background: 'var(--surface)' }}
                >
                  {x.n}
                </span>
              </button>
            ))}
          </div>
        )}

        {/* ─── Filters ──────────────────────────────────── */}
        {hasResults && !running && (
          <div className="flex items-center gap-3 mb-4 flex-wrap">
            <div className="flex gap-1.5">
              {(['all', 'test', 'investigate', 'watch', 'skip'] as Signal[]).map(s => {
                const cfg = SIGNAL_CONFIG[s] ?? { color: 'var(--accent)', bg: 'var(--accent-light)', border: 'var(--accent)', label: 'All', icon: '◈' };
                const count = s === 'all'
                  ? tabProducts.length
                  : tabProducts.filter(p => p.signal === s).length;
                return (
                  <button
                    key={s}
                    onClick={() => setSignalFilter(s)}
                    className="s-pill flex items-center gap-1.5"
                    data-active={signalFilter === s}
                    style={signalFilter === s ? { borderColor: cfg.border, background: cfg.bg, color: cfg.color } : {}}
                  >
                    {s === 'all' ? tx("◈ All") : `${cfg.icon} ${tx(cfg.label)}`}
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
              placeholder={tx("Search products...")}
              className="s-input"
              style={{ flex: 1, maxWidth: 260, minWidth: 140 }}
            />

            <span className="text-xs ml-auto" style={{ color: 'var(--text-muted)' }}>
              {filteredProducts.length} {' '}<StaticText text={"of"} />{' '}{tabProducts.length} {' '}<StaticText text="products" /></span>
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
                  <th><StaticText text={"Product"} /></th>
                  <th style={{ width: 80 }}><StaticText text="Score" /></th>
                  <th><StaticText text={"Why"} /></th>
                  <th style={{ width: 70 }}><StaticText text={"Ads"} /></th>
                  <th style={{ width: 70 }}><StaticText text={"Stores"} /></th>
                  <th style={{ width: 100 }}><StaticText text={"Supplier"} /></th>
                  <th><StaticText text={"Store"} /></th>
                  <th style={{ width: 90 }}><StaticText text={"Market"} /></th>
                  <th style={{ width: 130 }}><StaticText text="Best Market" /></th>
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
                        <div className="flex items-center gap-2 flex-wrap">
                          <SignalBadge signal={p.signal} />
                          <SourceBadge tag={p.sourceTag} tiktok={p.tiktok} />
                          {p.platform === 'tiktok' && p.tiktok?.productConfidence !== undefined && (
                            <span
                              className="text-[10px] rounded-full px-1.5 py-0.5"
                              style={{ color: '#10b981', background: 'rgba(16,185,129,0.12)' }}
                              title={tx("Hard product-identification confidence; popularity is scored only after this reaches 70%")}
                            >
                              {p.tiktok.productConfidence}<StaticText text={"% product"} /></span>
                          )}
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
                            {p.adVariants}<StaticText text={"× variants"} /></div>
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
                            {p.storeDomain || tx("Visit →")}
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
                        {addedToPool.has(p.name.toLowerCase()) ? (
                          <span className="text-xs font-medium" style={{ color: 'var(--success)' }}>
                            <StaticText text={"✓ Added"} /></span>
                        ) : (
                          <button
                            onClick={e => { e.stopPropagation(); handleAddToPool(p); }}
                            className="s-btn s-btn-xs s-btn-accent-outline"
                          >
                            <StaticText text={"+ Pool"} /></button>
                        )}
                      </td>
                    </tr>

                    {/* Expanded detail */}
                    {expandedId === p.id && (
                      <ProductDetail
                        key={`detail_${p.id}`}
                        product={p}
                        market={market}
                        onClose={() => setExpandedId(null)}
                      />
                    )}
                  </Fragment>
                ))}
              </tbody>
            </table>

            {filteredProducts.length === 0 && (
              <div className="p-8 text-center text-sm" style={{ color: 'var(--text-muted)' }}>
                <StaticText text={"No products match the current filter."} /></div>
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
              <StaticText text={"Discover Winning Products"} /></div>
            <div className="text-sm mx-auto mb-6" style={{ color: 'var(--text-muted)', maxWidth: 480 }}>
              <StaticText text={"Select a marketplace, choose your niche, and hit"} />{' '}<strong style={{ color: 'var(--text)' }}><StaticText text={"Start Research"} /></strong><StaticText text={". The pipeline scrapes Meta Ad Library, clusters ads by creative similarity, and scores products by"} />{' '}<strong style={{ color: 'var(--text)' }}><StaticText text={"cross-store replication"} /></strong>, <strong style={{ color: 'var(--text)' }}><StaticText text={"run time"} /></strong><StaticText text={", and"} />{' '}<strong style={{ color: 'var(--text)' }}><StaticText text={"ad variants"} /></strong>.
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
                    {cfg.icon} {tx(cfg.label)}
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
