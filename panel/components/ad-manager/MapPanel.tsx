'use client';
import { useEffect, useMemo, useState } from 'react';
import { ComposableMap, Geographies, Geography } from 'react-simple-maps';

// TopoJSON of world countries — served from a CDN. Small (~150KB).
const WORLD_TOPO = 'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json';

// Meta returns ISO 3166-1 alpha-2 (e.g. "US"). world-atlas geographies expose
// ISO 3166-1 alpha-3 via `properties.name`/`id`. We map A2→A3 for the small
// set of countries you'd typically advertise to. Extend as needed.
const ISO2_TO_ISO3: Record<string, string> = {
  US: '840', GB: '826', CA: '124', AU: '036', DE: '276', FR: '250', IT: '380',
  ES: '724', MX: '484', BR: '076', PT: '620', NL: '528', SE: '752', NO: '578',
  DK: '208', PL: '616', TR: '792', SA: '682', AE: '784', EG: '818', JP: '392',
  KR: '410', IN: '356', ID: '360', CN: '156', RU: '643', ZA: '710', AR: '032',
  CL: '152', CO: '170', PE: '604', BE: '056', CH: '756', AT: '040', IE: '372',
  GR: '300', IL: '376', NZ: '554', MY: '458', SG: '702', TH: '764', PH: '608',
  VN: '704', NG: '566', KE: '404', MA: '504', DZ: '012', UA: '804', RO: '642',
  CZ: '203', HU: '348', FI: '246', CL2: '152',
};

type MetricKey = 'impressions' | 'clicks' | 'spend' | 'purchases' | 'purchase_value';

const METRIC_LABELS: Record<MetricKey, string> = {
  impressions: 'Views (Impressions)',
  clicks: 'Clicks',
  spend: 'Spend ($)',
  purchases: 'Orders',
  purchase_value: 'Revenue ($)',
};

interface CountryRow {
  country: string;
  impressions: number;
  clicks: number;
  spend: number;
  purchases: number;
  purchase_value: number;
}

export default function MapPanel({ datePreset, activeAccountId }: { datePreset: string; activeAccountId?: string | null }) {
  const accountParam = activeAccountId ? `&account_id=${encodeURIComponent(activeAccountId)}` : '';
  const [rows, setRows] = useState<CountryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [metric, setMetric] = useState<MetricKey>('purchases');
  const [hovered, setHovered] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError('');
      try {
        const res = await fetch(`/api/meta/insights-by-country?date_preset=${datePreset}${accountParam}`);
        const data = await res.json();
        if (cancelled) return;
        if (!res.ok) {
          setError(data.error ?? 'Failed to load country data');
          setRows([]);
        } else {
          setRows(data.rows ?? []);
        }
      } catch (e) {
        if (!cancelled) setError(e instanceof Error ? e.message : 'Network error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [datePreset, accountParam]);

  // ISO3-keyed lookup for the map fill lookup.
  const byIso3 = useMemo(() => {
    const map = new Map<string, CountryRow>();
    for (const r of rows) {
      const iso3 = ISO2_TO_ISO3[r.country];
      if (iso3) map.set(iso3, r);
    }
    return map;
  }, [rows]);

  const maxValue = useMemo(() => {
    return rows.reduce((max, r) => Math.max(max, r[metric] ?? 0), 0) || 1;
  }, [rows, metric]);

  const fillFor = (iso3: string): string => {
    const row = byIso3.get(iso3);
    if (!row) return '#ffffff';
    const v = row[metric] ?? 0;
    if (v <= 0) return '#ffffff';
    // white → green gradient. Interpolate lightness.
    const intensity = Math.min(1, v / maxValue);
    // #ffffff → #10b981 (Tailwind emerald-500)
    const r = Math.round(255 + (16 - 255) * intensity);
    const g = Math.round(255 + (185 - 255) * intensity);
    const b = Math.round(255 + (129 - 255) * intensity);
    return `rgb(${r}, ${g}, ${b})`;
  };

  const topRows = useMemo(() => [...rows].sort((a, b) => (b[metric] ?? 0) - (a[metric] ?? 0)).slice(0, 10), [rows, metric]);

  const fmt = (v: number) => {
    if (metric === 'spend' || metric === 'purchase_value') return `$${v.toFixed(2)}`;
    return v.toLocaleString();
  };

  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      {/* Metric selector */}
      <div style={{
        background: 'var(--surface)', border: '1px solid var(--border)',
        borderRadius: 12, padding: 16,
        display: 'flex', alignItems: 'center', gap: 12, flexWrap: 'wrap',
      }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em' }}>
          Metric
        </div>
        {(Object.keys(METRIC_LABELS) as MetricKey[]).map(m => (
          <button
            key={m}
            onClick={() => setMetric(m)}
            className="s-pill"
            data-active={metric === m}
            style={metric === m ? { background: 'var(--accent)', color: 'var(--accent-text)', borderColor: 'var(--accent)' } : {}}
          >
            {METRIC_LABELS[m]}
          </button>
        ))}
      </div>

      {/* Map + hover label */}
      <div style={{ position: 'relative', background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 16 }}>
        {loading && (
          <div style={{ padding: '80px 20px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
            Loading country breakdown from Meta…
          </div>
        )}
        {!loading && error && (
          <div style={{ padding: '20px', background: 'var(--danger-light)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 8, color: 'var(--danger)', fontSize: 12 }}>
            {error}
          </div>
        )}
        {!loading && !error && rows.length === 0 && (
          <div style={{ padding: '80px 20px', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
            No country-level performance data for this period. Try a wider date range or run <strong>Sync All Insights</strong>.
          </div>
        )}
        {!loading && !error && rows.length > 0 && (
          <>
            <div style={{ width: '100%', aspectRatio: '2 / 1' }}>
              <ComposableMap
                projectionConfig={{ scale: 145 }}
                style={{ width: '100%', height: '100%' }}
              >
                <Geographies geography={WORLD_TOPO}>
                  {({ geographies }) =>
                    geographies.map((geo) => {
                      const iso3 = String((geo.id as string) ?? '').padStart(3, '0');
                      const fill = fillFor(iso3);
                      const row = byIso3.get(iso3);
                      return (
                        <Geography
                          key={geo.rsmKey}
                          geography={geo}
                          fill={fill}
                          stroke="var(--border)"
                          strokeWidth={0.4}
                          onMouseEnter={() => setHovered(row ? `${geo.properties.name}: ${fmt(row[metric] ?? 0)}` : `${geo.properties.name}: no data`)}
                          onMouseLeave={() => setHovered(null)}
                          style={{
                            default: { outline: 'none' },
                            hover:   { outline: 'none', filter: 'brightness(0.92)', cursor: 'pointer' },
                            pressed: { outline: 'none' },
                          }}
                        />
                      );
                    })
                  }
                </Geographies>
              </ComposableMap>
            </div>
            {hovered && (
              <div style={{
                position: 'absolute', top: 24, right: 24,
                background: 'var(--surface-2)', border: '1px solid var(--border)',
                borderRadius: 8, padding: '6px 12px', fontSize: 12, fontWeight: 600,
                pointerEvents: 'none',
              }}>
                {hovered}
              </div>
            )}
            {/* Legend */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginTop: 8, fontSize: 11, color: 'var(--text-muted)' }}>
              <span>Low</span>
              <div style={{ flex: 1, maxWidth: 220, height: 8, borderRadius: 4, background: 'linear-gradient(to right, #ffffff, #10b981)', border: '1px solid var(--border)' }} />
              <span>High ({fmt(maxValue)})</span>
            </div>
          </>
        )}
      </div>

      {/* Top 10 leaderboard */}
      <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 16 }}>
        <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 10 }}>
          Top 10 countries by {METRIC_LABELS[metric]}
        </div>
        {topRows.length === 0 && (
          <div style={{ fontSize: 12, color: 'var(--text-muted)', fontStyle: 'italic' }}>No data.</div>
        )}
        {topRows.map((r, i) => (
          <div key={r.country} style={{
            display: 'flex', alignItems: 'center', gap: 10,
            padding: '8px 0',
            borderBottom: i < topRows.length - 1 ? '1px solid var(--border)' : 'none',
          }}>
            <div style={{ flexShrink: 0, width: 24, textAlign: 'right', fontSize: 11, color: 'var(--text-muted)' }}>#{i + 1}</div>
            <div style={{ flexShrink: 0, width: 32, fontWeight: 700, fontSize: 12 }}>{r.country}</div>
            <div style={{ flex: 1, minWidth: 0, fontSize: 12, color: 'var(--text)' }}>
              <div style={{ height: 6, background: 'var(--surface-2)', borderRadius: 3, overflow: 'hidden' }}>
                <div style={{
                  height: '100%', width: `${((r[metric] ?? 0) / maxValue) * 100}%`,
                  background: '#10b981', transition: 'width 0.3s',
                }} />
              </div>
            </div>
            <div style={{ flexShrink: 0, minWidth: 90, textAlign: 'right', fontSize: 13, fontWeight: 600 }}>
              {fmt(r[metric] ?? 0)}
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}
