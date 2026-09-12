'use client';
import { StaticText, useTranslation } from '@/lib/i18n';

import { useState, useEffect, useCallback, Fragment } from 'react';
import TopBar from '@/components/TopBar';
import { VERDICT_CONFIG, FLAG, COUNTRY_NAME } from '@/lib/market-display';

/* ═══════════════════════════════════════════════════════════════
   NICHE SCRAPER AUTOMATIC — the morning review queue

   Ships OFF. The toggle is the only thing that starts spending money,
   so it is deliberately the most explicit control on the page, and the
   nightly cap sits next to it rather than buried in settings.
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
}

interface MarketScan {
  scannedAt: string;
  sourceCountry: string;
  productName: string;
  best: string | null;
  verdicts: CountryVerdict[];
  cost: { apifyAds: number; apifyUsd: number };
}

interface AutoProduct {
  id: string;
  name: string;
  image: string;
  score: number;
  why: string;
  signal: string;
  adCount: number;
  adVariants: number;
  daysRunning: number;
  storeLink: string;
  storeDomain: string;
  currentMarketplace: string;
  recommendedMarketplace: string;
  pageName: string;
  pageLikes: number;
  adCopy: string;
  adLibraryUrl: string;
  imageHash: string | null;
}

interface ResultRow {
  id: number;
  run_date: string;
  niche: string;
  product_json: string;
  market_scan: string;
  best_market: string | null;
  reviewed: number;
  created_at: string;
}

interface JobRow {
  id: number;
  run_date: string;
  niche: string;
  source_country: string;
  step: string;
  status: string;
  cursor: number;
  error: string | null;
  attempts: number;
  updated_at: string;
}

interface AutoState {
  date: string;
  settings: {
    enabled: boolean; dryRun: boolean;
    budgetUsd: number; jobsPerNight: number;
    niches: string[]; sources: string[];
  };
  spend: { spent: number; cap: number };
  lastError: string | null;
  results: ResultRow[];
  jobs: JobRow[];
  dates: { run_date: string; n: number }[];
}

const STEP_LABEL: Record<string, string> = {
  discover_start: 'Starting scrape',
  discover_wait: 'Scraping ads',
  discover_analyze: 'Finding products',
  localize: 'Translating terms',
  scan: 'Checking markets',
  finalize: 'Saving results',
};

const STATUS_COLOR: Record<string, string> = {
  pending: '#6b7280', running: '#3b82f6', done: '#10b981', failed: '#ef4444',
};

/* ─── Verdict pill ──────────────────────────────────────────────── */
function VerdictPill({ v }: { v: CountryVerdict }) {
  const { tx } = useTranslation();
  const cfg = VERDICT_CONFIG[v.verdict] ?? VERDICT_CONFIG.unknown;
  return (
    <span
      className="inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-semibold"
      style={{ background: cfg.bg, color: cfg.color }}
      title={v.reasons.join(' · ')}
    >
      {FLAG[v.country] ?? ''} {v.country} {tx(cfg.label)}
      {v.score !== null && <span style={{ opacity: 0.75 }}>{v.score}</span>}
    </span>
  );
}

/* ─── Expanded per-country breakdown ────────────────────────────── */
function ScanDetail({ scan }: { scan: MarketScan }) {
  const { locale, tx } = useTranslation();
  /* Ranked, but unknowns are pushed to the bottom rather than dropped.
     A market we failed to check is information the reviewer needs — it
     is the difference between "nobody advertises there" and "we don't
     know". */
  const rows = [...scan.verdicts].sort((a, b) => {
    if ((a.score === null) !== (b.score === null)) return a.score === null ? 1 : -1;
    return (b.score ?? 0) - (a.score ?? 0);
  });

  return (
    <div className="rounded-lg p-3" style={{ background: 'var(--surface-2)' }}>
      <table className="w-full text-[12px]">
        <thead>
          <tr style={{ color: 'var(--text-muted)' }}>
            <th className="text-left pb-2"><StaticText text={"Market"} /></th>
            <th className="text-left pb-2"><StaticText text={"Verdict"} /></th>
            <th className="text-right pb-2"><StaticText text={"Ads"} /></th>
            <th className="text-right pb-2"><StaticText text={"Trend"} /></th>
            <th className="text-left pb-2 pl-3"><StaticText text={"Why"} /></th>
          </tr>
        </thead>
        <tbody>
          {rows.map(v => {
            const cfg = VERDICT_CONFIG[v.verdict] ?? VERDICT_CONFIG.unknown;
            return (
              <tr key={v.country} style={{ borderTop: '1px solid var(--border)' }}>
                <td className="py-2" style={{ color: 'var(--text)' }}>
                  {FLAG[v.country]} {tx(COUNTRY_NAME[v.country] ?? v.country)}
                  {v.gpsr && (
                    <span
                      className="ml-1"
                      title={tx("GPSR: an EU Responsible Person is required for this product before you can sell here.")}
                    >⚖</span>
                  )}
                </td>
                <td className="py-2" style={{ color: cfg.color, fontWeight: 600 }}>
                  {cfg.icon} {tx(cfg.label)}
                  {v.confidence !== 'high' && (
                    <span
                      className="ml-1"
                      style={{ color: 'var(--text-muted)', fontWeight: 400 }}
                      title={`${tx(v.confidence)} ${tx('confidence — searched with:')} ${v.queriesUsed.join(', ')}`}
                    >⚠</span>
                  )}
                </td>
                {/* A dash, never a zero: "we could not check" and "there
                    are none" must not render identically. */}
                <td className="py-2 text-right" style={{ color: 'var(--text)' }}>
                  {v.adCount === null ? '—' : v.adCount}
                </td>
                <td className="py-2 text-right" style={{ color: 'var(--text-muted)' }}>
                  {v.trendIndex === null ? '—' : v.trendIndex}
                  {v.trendDirection === 'rising' ? ' ↑' : v.trendDirection === 'declining' ? ' ↓' : ''}
                </td>
                <td className="py-2 pl-3" style={{ color: 'var(--text-muted)' }}>
                  {v.reasons.slice(0, 2).join(' · ')}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <div className="mt-2 text-[11px]" style={{ color: 'var(--text-muted)' }}>
        <StaticText text={"Scanned"} />{' '}{new Date(scan.scannedAt).toLocaleString(locale === 'tr' ? 'tr-TR' : 'en-US')} {' '}<StaticText text={"· from"} />{' '}{FLAG[scan.sourceCountry]} {scan.sourceCountry}
        {' · '}{scan.cost.apifyAds} {' '}<StaticText text={"ads ($"} />{scan.cost.apifyUsd.toFixed(3)})
      </div>
    </div>
  );
}

/* ═══════════════════════════════════════════════════════════════ */
export default function NicheAutoPage() {
  const { tx } = useTranslation();
  const [state, setState] = useState<AutoState | null>(null);
  const [loading, setLoading] = useState(true);
  const [expanded, setExpanded] = useState<Record<number, boolean>>({});
  const [busy, setBusy] = useState<Record<number, string>>({});
  const [date, setDate] = useState<string>('');
  const [msg, setMsg] = useState<string>('');

  const load = useCallback(async (d?: string) => {
    try {
      const res = await fetch(`/api/niche-scraper/auto${d ? `?date=${d}` : ''}`);
      const data = await res.json() as AutoState;
      if (!res.ok) throw new Error((data as unknown as { error: string }).error);
      setState(data);
      setDate(data.date);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  /* Written in promise-callback form rather than as a bare `load()`:
     state must not be set synchronously from an effect body, and the
     liveness guard drops a response that lands after the page is gone. */
  useEffect(() => {
    let alive = true;
    fetch('/api/niche-scraper/auto')
      .then(r => r.json())
      .then((d: AutoState & { error?: string }) => {
        if (!alive) return;
        if (d.error) { setMsg(d.error); return; }
        setState(d);
        setDate(d.date);
      })
      .catch((e: Error) => { if (alive) setMsg(e.message); })
      .finally(() => { if (alive) setLoading(false); });
    return () => { alive = false; };
  }, []);

  /* Poll only while something is actually running. A page left open all
     day should not keep hitting the API for a night that finished at
     three in the morning. */
  const active = state?.jobs.some(j => j.status === 'pending' || j.status === 'running') ?? false;
  useEffect(() => {
    if (!active) return;
    const t = setInterval(() => load(date), 15000);
    return () => clearInterval(t);
  }, [active, date, load]);

  async function patchSettings(patch: Record<string, unknown>) {
    setMsg('');
    const res = await fetch('/api/niche-scraper/auto', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'settings', ...patch }),
    });
    if (!res.ok) setMsg('Could not save that setting.');
    await load(date);
  }

  async function runNow() {
    setMsg('Starting…');
    try {
      const res = await fetch('/api/niche-scraper/auto', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'run-now' }),
      });
      // Parse defensively — a serverless timeout or non-JSON error page would
      // otherwise throw "Unexpected end of JSON input" and hide the real cause.
      const text = await res.text();
      let data: { enqueue?: { enqueued?: unknown; skipped?: unknown }; error?: string } = {};
      try { data = text ? JSON.parse(text) : {}; } catch { /* non-JSON body */ }

      if (res.ok) {
        setMsg(`Started: ${JSON.stringify(data.enqueue?.enqueued ?? data.enqueue?.skipped ?? 'queued')}`);
      } else {
        setMsg(data.error || `Could not start the run (HTTP ${res.status}).`);
      }
    } catch (e) {
      setMsg(`Could not start the run: ${e instanceof Error ? e.message : 'network error'}`);
    }
    await load(date);
  }

  async function review(row: ResultRow, action: 'approve' | 'reject') {
    const product = JSON.parse(row.product_json) as AutoProduct;
    const scan = JSON.parse(row.market_scan) as MarketScan;
    setBusy(b => ({ ...b, [row.id]: action }));

    try {
      if (action === 'approve') {
        /* Straight through the manual flow's own endpoint. Reusing it
           rather than re-implementing the 19-column insert means the
           team sees an approved overnight find in exactly the shape
           they already know. */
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
            /* The scan's answer wins over the scraper's static guess —
               it is the whole point of the overnight run. */
            recommended_marketplace: scan.best || product.recommendedMarketplace,
            page_name: product.pageName,
            page_likes: product.pageLikes,
            ad_copy: product.adCopy,
            ad_library_url: product.adLibraryUrl,
            meta_json: row.product_json,
            market_scan_json: row.market_scan,
            source_run_date: row.run_date,
          }),
        });
        if (!res.ok) throw new Error('Pool insert failed');
      }

      await fetch('/api/niche-scraper/auto', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action, id: row.id,
          productName: product.name, imageHash: product.imageHash,
        }),
      });
      await load(date);
    } catch (e) {
      setMsg((e as Error).message);
    } finally {
      setBusy(b => { const n = { ...b }; delete n[row.id]; return n; });
    }
  }

  if (loading) {
    return (
      <div>
        <TopBar title={tx("Niche Scraper Automatic")} subtitle={tx("Overnight market-gap discovery")} />
        <div style={{ padding: '24px 28px', color: 'var(--text-muted)' }}><StaticText text={"Loading…"} /></div>
      </div>
    );
  }

  if (!state) {
    return (
      <div>
        <TopBar title={tx("Niche Scraper Automatic")} subtitle={tx("Overnight market-gap discovery")} />
        <div style={{ padding: '24px 28px', color: '#ef4444' }}>{msg || tx("Could not load.")}</div>
      </div>
    );
  }

  const s = state.settings;
  const pending = state.results.filter(r => !r.reviewed);
  const done = state.results.filter(r => r.reviewed);

  return (
    <div>
      <TopBar title={tx("Niche Scraper Automatic")} subtitle={tx("Overnight market-gap discovery")} />
      <div style={{ padding: '24px 28px', maxWidth: 1400 }}>

        {/* ─── Control panel ─────────────────────────────── */}
        <div
          className="rounded-xl mb-6 p-5"
          style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
        >
          <div className="flex items-center gap-4 flex-wrap">
            <button
              onClick={() => patchSettings({ enabled: !s.enabled })}
              className="flex items-center gap-3 rounded-lg px-4 py-3 text-sm font-semibold cursor-pointer transition-all"
              style={{
                background: s.enabled ? 'rgba(16,185,129,0.12)' : 'var(--surface-2)',
                border: `1.5px solid ${s.enabled ? '#10b981' : 'var(--border)'}`,
                color: s.enabled ? '#10b981' : 'var(--text-muted)',
              }}
            >
              <span style={{
                display: 'inline-block', width: 38, height: 22, borderRadius: 11,
                background: s.enabled ? '#10b981' : 'var(--border)',
                position: 'relative', transition: 'background 0.2s',
              }}>
                <span style={{
                  display: 'block', width: 18, height: 18, borderRadius: '50%',
                  background: '#fff', position: 'absolute', top: 2,
                  left: s.enabled ? 18 : 2, transition: 'left 0.2s',
                }} />
              </span>
              <StaticText text={"Automation"} />{' '}{s.enabled ? tx("ON") : tx("OFF")}
            </button>

            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}>
              <StaticText text={"Runs at"} />{' '}<strong style={{ color: 'var(--text)' }}>02:00</strong> {' '}<StaticText text={"Istanbul ·"} />{' '}<strong style={{ color: 'var(--text)' }}>{s.jobsPerNight}</strong> {' '}<StaticText text={"niches/night"} /></div>

            <div className="flex-1" />

            <label className="flex items-center gap-2 text-[13px] cursor-pointer" style={{ color: 'var(--text-muted)' }}>
              <input
                type="checkbox"
                checked={s.dryRun}
                onChange={e => patchSettings({ dryRun: e.target.checked })}
              />
              <StaticText text={"Dry run (no spend)"} /></label>

            <div>
              <label className="s-label"><StaticText text={"Nightly cap ($)"} /></label>
              <input
                type="number" min={1} step={1} defaultValue={s.budgetUsd}
                onBlur={e => patchSettings({ budgetUsd: Number(e.target.value) })}
                className="s-input" style={{ width: 90 }}
              />
            </div>

            <button onClick={runNow} className="s-btn" style={{ padding: '10px 18px' }}>
              <StaticText text={"Run now"} /></button>
          </div>

          {/* Spend. Shown always, not only when close to the cap — a
              number you only see when it is already a problem is not a
              budget, it is an alarm. */}
          <div className="mt-4 flex items-center gap-3">
            <div style={{ flex: 1, height: 6, borderRadius: 3, background: 'var(--surface-2)' }}>
              <div style={{
                width: `${Math.min(100, (state.spend.spent / state.spend.cap) * 100)}%`,
                height: '100%', borderRadius: 3,
                background: state.spend.spent >= state.spend.cap ? '#ef4444' : '#3b82f6',
                transition: 'width 0.3s',
              }} />
            </div>
            <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}>
              ${state.spend.spent.toFixed(3)} / ${state.spend.cap.toFixed(2)} {' '}<StaticText text={"tonight"} /></span>
          </div>

          {state.lastError && (
            <div
              className="mt-3 rounded-lg px-3 py-2 text-[12px]"
              style={{ background: 'rgba(239,68,68,0.1)', color: '#ef4444' }}
            >
              {state.lastError}
            </div>
          )}
          {msg && (
            <div className="mt-3 text-[12px]" style={{ color: 'var(--text-muted)' }}>{msg}</div>
          )}
        </div>

        {/* ─── Tonight's jobs ────────────────────────────── */}
        {state.jobs.length > 0 && (
          <div
            className="rounded-xl mb-6 p-4"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
          >
            <div className="text-sm font-semibold mb-3" style={{ color: 'var(--text)' }}>
              <StaticText text={"Run status ·"} />{' '}{state.date}
            </div>
            <div className="flex flex-wrap gap-2">
              {state.jobs.map(j => (
                <div
                  key={j.id}
                  className="rounded-lg px-3 py-2 text-[12px]"
                  style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}
                  title={j.error ?? ''}
                >
                  <span style={{ color: 'var(--text)' }}>
                    {FLAG[j.source_country]} {j.niche}
                  </span>
                  <span style={{ color: STATUS_COLOR[j.status] ?? 'var(--text-muted)', marginLeft: 8 }}>
                    {j.status === 'done' ? tx("✓ done")
                      : j.status === 'failed' ? `${tx('✕ failed')}${j.attempts ? ` (${j.attempts} ${tx('tries')})` : ''}`
                      : STEP_LABEL[j.step] ?? j.step}
                  </span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* ─── Date picker ───────────────────────────────── */}
        {state.dates.length > 1 && (
          <div className="mb-4 flex items-center gap-2 flex-wrap">
            <span className="text-[12px]" style={{ color: 'var(--text-muted)' }}><StaticText text={"Night:"} /></span>
            {state.dates.slice(0, 10).map(d => (
              <button
                key={d.run_date}
                onClick={() => { setDate(d.run_date); load(d.run_date); }}
                className="rounded-lg px-2.5 py-1 text-[12px] cursor-pointer"
                style={{
                  background: d.run_date === date ? 'var(--accent-light)' : 'var(--surface-2)',
                  color: d.run_date === date ? 'var(--accent)' : 'var(--text-muted)',
                  border: `1px solid ${d.run_date === date ? 'var(--accent)' : 'var(--border)'}`,
                }}
              >
                {d.run_date} ({d.n})
              </button>
            ))}
          </div>
        )}

        {/* ─── Review queue ──────────────────────────────── */}
        {state.results.length === 0 ? (
          <div
            className="rounded-xl p-10 text-center"
            style={{ background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}
          >
            {s.enabled
              ? tx("Nothing yet for this night. Results appear here after the 02:00 run.")
              : tx("Automation is off. Turn it on to get a queue of products each morning.")}
          </div>
        ) : (
          <>
            <div className="text-sm font-semibold mb-3" style={{ color: 'var(--text)' }}>
              {pending.length} {' '}<StaticText text={"to review"} />{done.length > 0 && (
                <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}> · {done.length} {' '}<StaticText text={"reviewed"} /></span>
              )}
            </div>

            <div
              className="rounded-xl overflow-hidden"
              style={{ background: 'var(--surface)', border: '1px solid var(--border)' }}
            >
              <table className="w-full text-[13px]">
                <thead>
                  <tr style={{ background: 'var(--surface-2)', color: 'var(--text-muted)' }}>
                    <th className="text-left px-4 py-3" style={{ width: 60 }}></th>
                    <th className="text-left px-2 py-3"><StaticText text={"Product"} /></th>
                    <th className="text-left px-2 py-3" style={{ width: 120 }}><StaticText text={"Niche"} /></th>
                    <th className="text-left px-2 py-3" style={{ width: 300 }}><StaticText text={"Markets"} /></th>
                    <th className="text-right px-4 py-3" style={{ width: 190 }}><StaticText text={"Decision"} /></th>
                  </tr>
                </thead>
                <tbody>
                  {[...pending, ...done].map(row => {
                    const product = JSON.parse(row.product_json) as AutoProduct;
                    const scan = JSON.parse(row.market_scan) as MarketScan;
                    const open = expanded[row.id];
                    const working = busy[row.id];

                    return (
                      <Fragment key={row.id}>
                        <tr
                          style={{
                            borderTop: '1px solid var(--border)',
                            opacity: row.reviewed ? 0.45 : 1,
                          }}
                        >
                          <td className="px-4 py-3">
                            {/* eslint-disable-next-line @next/next/no-img-element */}
                            <img
                              src={product.image} alt=""
                              style={{ width: 44, height: 44, borderRadius: 8, objectFit: 'cover' }}
                            />
                          </td>
                          <td className="px-2 py-3">
                            <div style={{ color: 'var(--text)', fontWeight: 500 }}>{product.name}</div>
                            <div className="text-[11px]" style={{ color: 'var(--text-muted)' }}>
                              {product.storeDomain} · {product.adCount} {' '}<StaticText text="ads ·" />{' '}{product.daysRunning}<StaticText text="d" /></div>
                          </td>
                          <td className="px-2 py-3" style={{ color: 'var(--text-muted)' }}>
                            {row.niche}
                          </td>
                          <td className="px-2 py-3">
                            <div className="flex flex-wrap gap-1">
                              {scan.verdicts.length === 0
                                ? <span style={{ color: 'var(--text-muted)' }}><StaticText text={"not scanned"} /></span>
                                : scan.verdicts.map(v => <VerdictPill key={v.country} v={v} />)}
                            </div>
                            <button
                              onClick={() => setExpanded(x => ({ ...x, [row.id]: !x[row.id] }))}
                              className="mt-1 text-[11px] cursor-pointer"
                              style={{ color: 'var(--accent)', background: 'none', border: 'none', padding: 0 }}
                            >
                              {open ? tx("hide detail") : tx("why?")}
                            </button>
                          </td>
                          <td className="px-4 py-3 text-right">
                            {row.reviewed ? (
                              <span style={{ color: 'var(--text-muted)' }}><StaticText text={"reviewed"} /></span>
                            ) : (
                              <div className="flex gap-2 justify-end">
                                <button
                                  onClick={() => review(row, 'reject')}
                                  disabled={!!working}
                                  className="rounded-lg px-3 py-1.5 text-[12px] cursor-pointer"
                                  style={{
                                    background: 'var(--surface-2)', color: 'var(--text-muted)',
                                    border: '1px solid var(--border)',
                                  }}
                                >
                                  {working === 'reject' ? '…' : tx("Skip")}
                                </button>
                                <button
                                  onClick={() => review(row, 'approve')}
                                  disabled={!!working}
                                  className="s-btn s-btn-primary"
                                  style={{ padding: '6px 14px', fontSize: 12 }}
                                >
                                  {working === 'approve' ? '…' : tx("→ Pool")}
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                        {open && (
                          <tr style={{ background: 'var(--surface-2)' }}>
                            <td colSpan={5} className="px-4 py-3">
                              <ScanDetail scan={scan} />
                            </td>
                          </tr>
                        )}
                      </Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
