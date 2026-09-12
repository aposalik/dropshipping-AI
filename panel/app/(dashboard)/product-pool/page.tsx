'use client';
import { StaticText, useTranslation } from '@/lib/i18n';

import { useCallback, useEffect, useMemo, useState, Fragment } from 'react';
import TopBar from '@/components/TopBar';
import { VERDICT_CONFIG, FLAG, COUNTRY_NAME } from '@/lib/market-display';

/* ═══════════════════════════════════════════════════════════════
   PRODUCT POOL — the durable end of the scraper

   Everything upstream is evidence with a shelf life: Apify datasets are
   garbage-collected, ad-library URLs rot, a run's product ids only mean
   something inside that run. A pooled product is a DECISION, so this
   page reads exclusively from the database and never from run state —
   it must render identically after a refresh, a redeploy, or a week.

   That is also why nothing here re-derives: the score, the why, the
   market scan and the supplier note are all rendered from the snapshot
   taken at save time. Re-scoring a saved row against today's data would
   quietly rewrite the reason it was saved.
   ═══════════════════════════════════════════════════════════════ */

interface CountryVerdict {
  country: string;
  adCount: number | null;
  distinctAdvertisers: number | null;
  imageMatches: number;
  trendIndex: number | null;
  trendDirection: string | null;
  feasibility: number;
  score: number | null;
  verdict: string;
  confidence: string;
  reasons: string[];
  gpsr: boolean;
  adLibraryUrl: string;
  queriesUsed: string[];
  opportunity?: {
    demand: number; competition: number; saturation: number; headroom: number;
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

/* Free-form extras the scraper attached at save time. Every field is
   optional on purpose — rows saved by older builds predate most of it,
   and a missing key must degrade to a blank cell, not a crash. */
interface PoolMeta {
  supplier?: { name?: string; price?: number; url?: string; shipDays?: number } | null;
  euReach?: boolean;
  collationDelta?: number;
  hasVideo?: boolean;
  ctaText?: string;
  adVariants?: number;
  niche?: string;
  sourceMarket?: string;
  searchQuery?: string;
  allAdsUrl?: string;
  pooledAt?: string;
}

interface PoolRow {
  id: number;
  product_name: string;
  product_image: string | null;
  score: number;
  signal: string;
  why: string | null;
  ad_count: number;
  replication_count: number;
  days_running: number;
  store_link: string | null;
  store_domain: string | null;
  current_marketplace: string | null;
  recommended_marketplace: string | null;
  page_name: string | null;
  page_likes: number;
  ad_copy: string | null;
  ad_library_url: string | null;
  meta_json: string | null;
  market_scan_json: string | null;
  source_run_date: string | null;
  status: string;
  added_at: string;
}

const STATUSES = ['new', 'researching', 'testing', 'winner', 'rejected'] as const;
type Status = typeof STATUSES[number];

const STATUS_CONFIG: Record<string, { label: string; color: string; bg: string }> = {
  new:         { label: 'New',         color: '#3b82f6', bg: 'rgba(59,130,246,0.12)' },
  researching: { label: 'Researching', color: '#8b5cf6', bg: 'rgba(139,92,246,0.12)' },
  testing:     { label: 'Testing',     color: '#f59e0b', bg: 'rgba(245,158,11,0.12)' },
  winner:      { label: 'Winner',      color: '#10b981', bg: 'rgba(16,185,129,0.12)' },
  rejected:    { label: 'Rejected',    color: '#6b7280', bg: 'rgba(107,114,128,0.12)' },
};

const SIGNAL_COLOR: Record<string, string> = {
  winner: '#10b981', strong: '#10b981', rising: '#f59e0b',
  watch: '#6b7280', weak: '#6b7280',
};

function parse<T>(json: string | null | undefined, fallback: T): T {
  if (!json) return fallback;
  try { return JSON.parse(json) as T; } catch { return fallback; }
}

/* ─── Best market, straight off the saved scan ─────────────────── */
function BestMarketPill({ scan }: { scan: MarketScan | null }) {
  const { tx } = useTranslation();
  if (!scan) {
    return <span className="text-xs" style={{ color: 'var(--text-muted)' }}><StaticText text={"not scanned"} /></span>;
  }
  const best = scan.verdicts.find(v => v.country === scan.best);
  if (!best) {
    return <span className="text-xs" style={{ color: 'var(--text-muted)' }}><StaticText text="no gap found" /></span>;
  }
  const cfg = VERDICT_CONFIG[best.verdict] ?? VERDICT_CONFIG.unknown;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
      style={{ background: cfg.bg, color: cfg.color }}
      title={best.opportunity
        ? `${tx('Opportunity')} — ${tx('demand')} ${best.opportunity.demand} · ${tx('competition')} ${best.opportunity.competition}`
          + ` · ${tx('saturation')} ${best.opportunity.saturation} · ${tx('headroom')} ${best.opportunity.headroom}`
        : best.reasons.join(' · ')}
    >
      {FLAG[best.country] ?? ''} {best.country} {tx(cfg.label)}
      {best.score !== null && <span style={{ opacity: 0.75 }}>{best.score}</span>}
    </span>
  );
}

/* ─── Expanded row ─────────────────────────────────────────────── */
function PoolDetail({ row }: { row: PoolRow }) {
  const { locale, tx } = useTranslation();
  const meta = parse<PoolMeta>(row.meta_json, {});
  const scan = parse<MarketScan | null>(row.market_scan_json, null);

  return (
    <tr>
      <td colSpan={7} style={{ padding: '0 12px 16px', background: 'var(--surface-2)' }}>
        <div className="grid gap-4" style={{ gridTemplateColumns: '1fr 1fr' }}>

          {/* Left: what the research said */}
          <div className="rounded-lg p-3" style={{ background: 'var(--surface)' }}>
            <div className="text-xs font-semibold mb-2" style={{ color: 'var(--text)' }}>
              <StaticText text={"Research snapshot"} /></div>
            <dl className="text-[12px] grid gap-1" style={{ gridTemplateColumns: 'auto 1fr' }}>
              <dt style={{ color: 'var(--text-muted)' }}><StaticText text={"Why"} /></dt>
              <dd style={{ color: 'var(--text)' }}>{row.why || '—'}</dd>
              <dt style={{ color: 'var(--text-muted)' }}><StaticText text={"Ads"} /></dt>
              <dd style={{ color: 'var(--text)' }}>
                {row.ad_count}{meta.adVariants ? ` · ${meta.adVariants} ${tx('variants')}` : ''}
              </dd>
              <dt style={{ color: 'var(--text-muted)' }}><StaticText text={"Stores"} /></dt>
              <dd style={{ color: 'var(--text)' }}>{row.replication_count}</dd>
              <dt style={{ color: 'var(--text-muted)' }}><StaticText text={"Days running"} /></dt>
              <dd style={{ color: 'var(--text)' }}>{row.days_running}</dd>
              <dt style={{ color: 'var(--text-muted)' }}><StaticText text={"Advertiser"} /></dt>
              <dd style={{ color: 'var(--text)' }}>
                {row.page_name || '—'}{row.page_likes ? ` (${row.page_likes.toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-US')} ${tx('likes')})` : ''}
              </dd>
              <dt style={{ color: 'var(--text-muted)' }}><StaticText text={"Supplier"} /></dt>
              <dd style={{ color: 'var(--text)' }}>
                {meta.supplier?.name
                  ? `${meta.supplier.name}${meta.supplier.price ? ` · $${meta.supplier.price}` : ''}`
                  : '—'}
              </dd>
              <dt style={{ color: 'var(--text-muted)' }}><StaticText text={"Niche"} /></dt>
              <dd style={{ color: 'var(--text)' }}>{meta.niche || '—'}</dd>
              <dt style={{ color: 'var(--text-muted)' }}><StaticText text={"Saved"} /></dt>
              <dd style={{ color: 'var(--text)' }}>
                {new Date(row.added_at).toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-US')}
                {row.source_run_date ? ` · ${tx('run')} ${row.source_run_date}` : ''}
              </dd>
            </dl>

            {row.ad_copy && (
              <div
                className="mt-3 rounded p-2 text-[12px]"
                style={{ background: 'var(--surface-2)', color: 'var(--text-secondary)' }}
              >
                {row.ad_copy.slice(0, 400)}
              </div>
            )}

            <div className="flex gap-2 mt-3 flex-wrap">
              {row.ad_library_url && (
                <a href={row.ad_library_url} target="_blank" rel="noopener noreferrer" className="s-btn s-btn-xs s-btn-ghost">
                  <StaticText text={"📢 View Ad"} /></a>
              )}
              {meta.allAdsUrl && (
                <a href={meta.allAdsUrl} target="_blank" rel="noopener noreferrer" className="s-btn s-btn-xs s-btn-ghost">
                  <StaticText text={"🔎 View All Product Ads"} /></a>
              )}
              {row.store_link && (
                <a href={row.store_link} target="_blank" rel="noopener noreferrer" className="s-btn s-btn-xs s-btn-ghost">
                  🛒 {row.store_domain || tx("Store")}
                </a>
              )}
              {meta.supplier?.url && (
                <a href={meta.supplier.url} target="_blank" rel="noopener noreferrer" className="s-btn s-btn-xs s-btn-ghost">
                  <StaticText text={"📦 Supplier"} /></a>
              )}
            </div>
          </div>

          {/* Right: the saved market scan */}
          <div className="rounded-lg p-3" style={{ background: 'var(--surface)' }}>
            <div className="text-xs font-semibold mb-2" style={{ color: 'var(--text)' }}>
              <StaticText text={"Market scan"} /></div>
            {!scan ? (
              <div className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
                <StaticText text={"No market scan saved. Run"} />{' '}<strong><StaticText text={"Find Best Market"} /></strong> {' '}<StaticText text={"on this product in the Niche Scraper — the result is written back to this row automatically."} /></div>
            ) : (
              <>
                <table className="w-full text-[12px]">
                  <thead>
                    <tr style={{ color: 'var(--text-muted)' }}>
                      <th className="text-left pb-2"><StaticText text={"Market"} /></th>
                      <th className="text-left pb-2"><StaticText text={"Verdict"} /></th>
                      <th className="text-right pb-2"><StaticText text={"Ads"} /></th>
                      <th className="text-right pb-2"><StaticText text="Score" /></th>
                    </tr>
                  </thead>
                  <tbody>
                    {[...scan.verdicts]
                      .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
                      .map(v => {
                        const cfg = VERDICT_CONFIG[v.verdict] ?? VERDICT_CONFIG.unknown;
                        return (
                          <tr key={v.country} style={{ borderTop: '1px solid var(--border)' }}>
                            <td className="py-1.5" style={{ color: 'var(--text)' }}>
                              {FLAG[v.country] ?? ''} {COUNTRY_NAME[v.country] ?? v.country}
                              {v.gpsr && <span className="ml-1" title={tx("GPSR: EU Responsible Person required")}>⚖</span>}
                            </td>
                            <td className="py-1.5" style={{ color: cfg.color, fontWeight: 600 }}>
                              {cfg.icon} {tx(cfg.label)}
                            </td>
                            {/* A dash, never a zero — "could not check" and
                                "none found" must not render alike. */}
                            <td className="py-1.5 text-right" style={{ color: 'var(--text)' }}>
                              {v.adCount === null ? '—' : v.adCount}
                            </td>
                            <td className="py-1.5 text-right" style={{ color: 'var(--text-secondary)' }}>
                              {v.score ?? '—'}
                            </td>
                          </tr>
                        );
                      })}
                  </tbody>
                </table>
                <div className="mt-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
                  <StaticText text={"Scanned"} />{' '}{new Date(scan.scannedAt).toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-US')} {' '}<StaticText text={"· from"} />{' '}
                  {FLAG[scan.sourceCountry] ?? ''} {scan.sourceCountry} · {scan.cost.apifyAds} {' '}<StaticText text={"ads ($"} />{scan.cost.apifyUsd.toFixed(3)})
                </div>
              </>
            )}
          </div>
        </div>
      </td>
    </tr>
  );
}

/* ═══════════════════════════════════════════════════════════════ */
export default function ProductPoolPage() {
  const { tx } = useTranslation();
  const [rows, setRows] = useState<PoolRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [filter, setFilter] = useState<'all' | Status>('all');
  const [expanded, setExpanded] = useState<number | null>(null);
  const [busy, setBusy] = useState<Record<number, boolean>>({});

  const load = useCallback(async () => {
    try {
      const res = await fetch('/api/niche-scraper/pool');
      const data = await res.json() as { items?: PoolRow[]; error?: string };
      if (!res.ok || data.error) throw new Error(data.error ?? `HTTP ${res.status}`);
      setRows(data.items ?? []);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  /* Promise-callback form with a liveness guard rather than a bare
     `load()`: state must not be set synchronously from an effect body,
     and a response landing after the page unmounts is dropped. */
  useEffect(() => {
    let alive = true;
    fetch('/api/niche-scraper/pool')
      .then(r => r.json())
      .then((d: { items?: PoolRow[]; error?: string }) => {
        if (!alive) return;
        if (d.error) { setError(d.error); return; }
        setRows(d.items ?? []);
      })
      .catch((e: Error) => { if (alive) setError(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  /* Filtered in the browser, not by re-querying: the pool is capped at
     500 rows server-side, so a status flip should be instant and must
     not cost a round trip that can fail. */
  const visible = useMemo(
    () => (filter === 'all' ? rows : rows.filter(r => r.status === filter)),
    [rows, filter],
  );

  const counts = useMemo(() => {
    const c: Record<string, number> = { all: rows.length };
    for (const r of rows) c[r.status] = (c[r.status] ?? 0) + 1;
    return c;
  }, [rows]);

  /* Optimistic, then reconciled. The select must respond immediately —
     but a failed PATCH has to put the old value back rather than leave
     the screen claiming a status the database never took. */
  const setStatus = useCallback(async (row: PoolRow, status: Status) => {
    const previous = row.status;
    setRows(prev => prev.map(r => (r.id === row.id ? { ...r, status } : r)));
    setBusy(b => ({ ...b, [row.id]: true }));
    try {
      const res = await fetch('/api/niche-scraper/pool', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: row.id, status }),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
    } catch (e) {
      setRows(prev => prev.map(r => (r.id === row.id ? { ...r, status: previous } : r)));
      setError(`${tx("Could not update")} "${row.product_name}": ${(e as Error).message}`);
    } finally {
      setBusy(b => ({ ...b, [row.id]: false }));
    }
  }, [tx]);

  const remove = useCallback(async (row: PoolRow) => {
    if (!confirm(`${tx("Remove")} "${row.product_name}" ${tx("from the pool? The research snapshot is deleted with it.")}`)) return;
    setBusy(b => ({ ...b, [row.id]: true }));
    try {
      const res = await fetch(`/api/niche-scraper/pool?id=${row.id}`, { method: 'DELETE' });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setRows(prev => prev.filter(r => r.id !== row.id));
    } catch (e) {
      setError(`${tx("Could not remove")} "${row.product_name}": ${(e as Error).message}`);
    } finally {
      setBusy(b => ({ ...b, [row.id]: false }));
    }
  }, [tx]);

  return (
    <div>
      <TopBar title={tx("Product Pool")} subtitle={tx("Saved products · research, markets and links kept permanently")} />
      <div style={{ padding: '24px 28px', maxWidth: 1400 }}>

        {error && (
          <div
            className="rounded-xl p-4 mb-5 text-sm"
            style={{ background: 'var(--danger-light)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--danger)' }}
          >
            <strong><StaticText text={"Error:"} /></strong> {error}
          </div>
        )}

        {/* ─── Status filter ─────────────────────────────── */}
        <div className="flex gap-2 mb-5 flex-wrap">
          {(['all', ...STATUSES] as const).map(s => {
            const cfg = s === 'all' ? null : STATUS_CONFIG[s];
            const on = filter === s;
            return (
              <button
                key={s}
                onClick={() => setFilter(s)}
                className="rounded-lg px-3 py-1.5 text-xs font-medium transition-all cursor-pointer"
                style={{
                  background: on ? (cfg?.bg ?? 'var(--accent-light)') : 'var(--surface-2)',
                  border: `1.5px solid ${on ? (cfg?.color ?? 'var(--accent)') : 'var(--border)'}`,
                  color: on ? (cfg?.color ?? 'var(--accent)') : 'var(--text-muted)',
                }}
              >
                {cfg ? tx(cfg.label) : tx("All")} <span style={{ opacity: 0.7 }}>{counts[s] ?? 0}</span>
              </button>
            );
          })}
          <div className="flex-1" />
          <button onClick={() => void load()} className="s-btn s-btn-xs s-btn-ghost"><StaticText text={"↻ Refresh"} /></button>
        </div>

        {/* ─── Table ─────────────────────────────────────── */}
        {loading ? (
          <div style={{ color: 'var(--text-muted)' }}><StaticText text={"Loading…"} /></div>
        ) : visible.length === 0 ? (
          <div
            className="rounded-xl p-8 text-center text-sm"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}
          >
            {rows.length === 0 ? (
              <>
                <StaticText text={"Nothing pooled yet. Run a search in the"} />{' '}<a href="/niche-scraper" style={{ color: 'var(--accent)' }}><StaticText text={"Niche Scraper"} /></a>{' '}
                <StaticText text={"and press"} />{' '}<strong><StaticText text={"+ Pool"} /></strong> {' '}<StaticText text={"on a product worth researching."} /></>
            ) : (
              <><StaticText text={"No products with that status."} /></>
            )}
          </div>
        ) : (
          <div
            className="rounded-xl overflow-hidden"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
          >
            <table className="w-full text-sm" style={{ borderCollapse: 'collapse' }}>
              <thead>
                <tr style={{ background: 'var(--surface-2)', color: 'var(--text-muted)' }}>
                  <th className="text-left text-xs font-semibold" style={{ padding: '10px 12px' }}><StaticText text={"PRODUCT"} /></th>
                  <th className="text-left text-xs font-semibold" style={{ padding: '10px 12px' }}><StaticText text={"SCORE"} /></th>
                  <th className="text-left text-xs font-semibold" style={{ padding: '10px 12px' }}><StaticText text={"ADS"} /></th>
                  <th className="text-left text-xs font-semibold" style={{ padding: '10px 12px' }}><StaticText text={"STORES"} /></th>
                  <th className="text-left text-xs font-semibold" style={{ padding: '10px 12px' }}><StaticText text={"BEST MARKET"} /></th>
                  <th className="text-left text-xs font-semibold" style={{ padding: '10px 12px' }}><StaticText text={"STATUS"} /></th>
                  <th style={{ padding: '10px 12px' }} />
                </tr>
              </thead>
              <tbody>
                {visible.map(row => {
                  const scan = parse<MarketScan | null>(row.market_scan_json, null);
                  return (
                    <Fragment key={row.id}>
                      <tr
                        onClick={() => setExpanded(expanded === row.id ? null : row.id)}
                        style={{ borderTop: '1px solid var(--border)', cursor: 'pointer' }}
                      >
                        <td style={{ padding: '10px 12px' }}>
                          <div className="flex items-center gap-2">
                            {row.product_image && (
                              /* eslint-disable-next-line @next/next/no-img-element */
                              <img
                                src={row.product_image}
                                alt=""
                                style={{ width: 36, height: 36, objectFit: 'cover', borderRadius: 6 }}
                              />
                            )}
                            <div>
                              <div className="text-xs font-medium" style={{ color: 'var(--text)' }}>
                                {row.product_name.slice(0, 70)}
                              </div>
                              <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                                {row.store_domain || row.page_name || '—'}
                              </div>
                            </div>
                          </div>
                        </td>
                        <td style={{ padding: '10px 12px' }}>
                          <span
                            className="text-xs font-bold"
                            style={{ color: SIGNAL_COLOR[row.signal] ?? 'var(--text)' }}
                            title={row.signal}
                          >
                            {Math.round(row.score)}
                          </span>
                        </td>
                        <td style={{ padding: '10px 12px', color: 'var(--text-secondary)' }} className="text-xs">
                          {row.ad_count}
                        </td>
                        <td style={{ padding: '10px 12px', color: 'var(--text-secondary)' }} className="text-xs">
                          {row.replication_count}
                        </td>
                        <td style={{ padding: '10px 12px' }}>
                          <BestMarketPill scan={scan} />
                        </td>
                        <td style={{ padding: '10px 12px' }} onClick={e => e.stopPropagation()}>
                          <select
                            value={row.status}
                            disabled={busy[row.id]}
                            onChange={e => void setStatus(row, e.target.value as Status)}
                            className="s-input"
                            style={{
                              width: 130, padding: '4px 8px', fontSize: 12,
                              color: STATUS_CONFIG[row.status]?.color ?? 'var(--text)',
                            }}
                          >
                            {STATUSES.map(s => (
                              <option key={s} value={s}>{tx(STATUS_CONFIG[s].label)}</option>
                            ))}
                          </select>
                        </td>
                        <td style={{ padding: '10px 12px' }} onClick={e => e.stopPropagation()}>
                          <button
                            onClick={() => void remove(row)}
                            disabled={busy[row.id]}
                            className="s-btn s-btn-xs s-btn-ghost"
                            style={{ color: 'var(--danger)' }}
                          >
                            <StaticText text={"Remove"} /></button>
                        </td>
                      </tr>
                      {expanded === row.id && <PoolDetail row={row} />}
                    </Fragment>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
