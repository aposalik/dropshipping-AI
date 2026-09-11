'use client';

import { useState } from 'react';
import { useTranslation, StaticText } from '@/lib/i18n';
import { VERDICT_CONFIG, FLAG } from '@/lib/market-display';

/** Shared visual primitives for both Explore Ads and TrendTrack. Keeping these
 * in one module prevents the two product finders from drifting into separate
 * result systems while allowing each source to retain its own data model. */
export const SIGNAL_CONFIG: Record<string, {
  color: string;
  bg: string;
  border: string;
  label: string;
  icon: string;
}> = {
  test: { color: '#10b981', bg: 'rgba(16,185,129,0.12)', border: 'rgba(16,185,129,0.3)', label: 'Test Now', icon: '🔥' },
  investigate: { color: '#6366f1', bg: 'rgba(99,102,241,0.12)', border: 'rgba(99,102,241,0.3)', label: 'Investigate', icon: '🔍' },
  watch: { color: '#f59e0b', bg: 'rgba(245,158,11,0.12)', border: 'rgba(245,158,11,0.3)', label: 'Watch', icon: '👁' },
  skip: { color: '#6b7280', bg: 'rgba(107,114,128,0.12)', border: 'rgba(107,114,128,0.3)', label: 'Skip', icon: '—' },
};

export interface CountryVerdict {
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
  opportunity?: { demand: number; competition: number; saturation: number; headroom: number } | null;
}

export interface MarketScan {
  scannedAt: string;
  sourceCountry: string;
  productName: string;
  best: string | null;
  verdicts: CountryVerdict[];
  cost: { apifyAds: number; apifyUsd: number };
}

export interface ScanProgress { done: number; total: number; current: string }

export function SignalBadge({ signal, label }: { signal: string; label?: string }) {
  const { tx } = useTranslation();
  const cfg = SIGNAL_CONFIG[signal] ?? SIGNAL_CONFIG.skip;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2.5 py-0.5 text-xs font-semibold"
      style={{ background: cfg.bg, color: cfg.color, border: `1px solid ${cfg.border}` }}
    >
      {cfg.icon} {tx(label ?? cfg.label)}
    </span>
  );
}

export function ProductImage({ src, name, size = 56 }: { src: string | null | undefined; name: string; size?: number }) {
  const [err, setErr] = useState(false);
  if (!src || err) {
    return (
      <div className="flex shrink-0 items-center justify-center rounded-lg text-lg" style={{ width: size, height: size, background: 'var(--surface-2)', color: 'var(--text-muted)' }}>
        {name?.[0]?.toUpperCase() ?? '?'}
      </div>
    );
  }
  // Remote merchant/CDN hosts are not known at build time.
  // eslint-disable-next-line @next/next/no-img-element
  return <img src={src} alt={name} onError={() => setErr(true)} className="shrink-0 rounded-lg object-cover" style={{ width: size, height: size }} />;
}

export function BestMarketCell({
  scan, progress, fallback, onScan,
}: {
  scan?: MarketScan;
  progress?: ScanProgress;
  fallback: string;
  onScan: () => void;
}) {
  const { tx } = useTranslation();
  if (progress) {
    return <div className="text-xs" style={{ color: 'var(--accent)' }}><div className="font-medium">{FLAG[progress.current] ?? ''} {progress.current}…</div><div style={{ color: 'var(--text-muted)' }}>{progress.done}/{progress.total}</div></div>;
  }
  if (!scan) {
    return (
      <div>
        <button onClick={event => { event.stopPropagation(); onScan(); }} className="s-btn s-btn-xs s-btn-accent-outline" title={tx('Score every other market on demand, competition, saturation and creative headroom')}>
          <StaticText text="🎯 Find Best Market" />
        </button>
        {fallback ? <div className="mt-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>{fallback}</div> : null}
      </div>
    );
  }
  if (!scan.best) {
    const allUnknown = scan.verdicts.every(verdict => verdict.verdict === 'unknown');
    return (
      <div className="text-xs" title={scan.verdicts.map(verdict => `${verdict.country}: ${verdict.verdict}`).join(', ')}>
        <span style={{ color: allUnknown ? 'var(--text-muted)' : '#ef4444' }}>{allUnknown ? tx('⚪ lookup failed') : tx('🔴 no gap found')}</span>
        <button onClick={event => { event.stopPropagation(); onScan(); }} className="mt-1 block text-[10px] underline" style={{ color: 'var(--text-muted)' }}><StaticText text="re-scan" /></button>
      </div>
    );
  }
  const top = scan.verdicts.find(verdict => verdict.country === scan.best);
  if (!top) return null;
  const cfg = VERDICT_CONFIG[top.verdict] ?? VERDICT_CONFIG.unknown;
  const opportunity = top.opportunity;
  return (
    <div title={[...top.reasons, opportunity && `${tx('Opportunity')} — ${tx('demand')} ${opportunity.demand} · ${tx('competition')} ${opportunity.competition} · ${tx('saturation')} ${opportunity.saturation} · ${tx('headroom')} ${opportunity.headroom}`].filter(Boolean).join(' · ')}>
      <div className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold" style={{ background: cfg.bg, color: cfg.color }}>
        {FLAG[top.country] ?? ''} {top.country} {tx(cfg.label)}
      </div>
      <div className="mt-1 flex items-center gap-1 text-[10px]" style={{ color: 'var(--text-muted)' }}>
        <span>{top.score}</span>
        {top.confidence !== 'high' ? <span title={tx('Lower confidence — see reasons')} style={{ color: '#f59e0b' }}>⚠ {top.confidence}</span> : null}
        {top.gpsr ? <span title={tx('EU GPSR: Responsible Person required')}>⚖</span> : null}
        <button onClick={event => { event.stopPropagation(); onScan(); }} className="underline">↻</button>
      </div>
    </div>
  );
}
