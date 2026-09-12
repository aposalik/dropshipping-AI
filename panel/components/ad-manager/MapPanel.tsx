'use client';

import { useEffect, useMemo, useState } from 'react';
import { ComposableMap, Geographies, Geography, ZoomableGroup } from 'react-simple-maps';
import styles from '@/app/(dashboard)/ad-manager/AdManager.module.css';

const WORLD_TOPO = 'https://cdn.jsdelivr.net/npm/world-atlas@2/countries-110m.json';

const ISO2_TO_NUMERIC: Record<string, string> = {
  US: '840', GB: '826', CA: '124', AU: '036', DE: '276', FR: '250', IT: '380', ES: '724', MX: '484', BR: '076', PT: '620', NL: '528', SE: '752', NO: '578', DK: '208', PL: '616', TR: '792', SA: '682', AE: '784', EG: '818', JP: '392', KR: '410', IN: '356', ID: '360', CN: '156', RU: '643', ZA: '710', AR: '032', CL: '152', CO: '170', PE: '604', BE: '056', CH: '756', AT: '040', IE: '372', GR: '300', IL: '376', NZ: '554', MY: '458', SG: '702', TH: '764', PH: '608', VN: '704', NG: '566', KE: '404', MA: '504', DZ: '012', UA: '804', RO: '642', CZ: '203', HU: '348', FI: '246', BG: '100', HR: '191', RS: '688', SK: '703', SI: '705', LT: '440', LV: '428', EE: '233', IS: '352', QA: '634', KW: '414', BH: '048', OM: '512', JO: '400', PK: '586', BD: '050', LK: '144', TW: '158', HK: '344', GH: '288', TN: '788', ET: '231', TZ: '834', UG: '800', EC: '218', UY: '858', PY: '600', BO: '068', CR: '188', PA: '591', DO: '214', PR: '630', GT: '320', HN: '340', SV: '222', NI: '558', JM: '388', KZ: '398', GE: '268', AZ: '031', AM: '051', MD: '498', BY: '112', CY: '196', MT: '470', LU: '442', LI: '438', MC: '492', AL: '008', MK: '807', BA: '070', ME: '499', XK: '383', IQ: '368', LB: '422', PS: '275', IR: '364', NP: '524', MM: '104', KH: '116', LA: '418', MN: '496', BN: '096', FJ: '242', PG: '598', AO: '024', MZ: '508', ZM: '894', ZW: '716', BW: '072', NA: '516', SN: '686', CI: '384', CM: '120', CD: '180', CG: '178', SD: '729', LY: '434', SY: '760', YE: '887', AF: '004', CU: '192', HT: '332', VE: '862', GY: '328', SR: '740', BZ: '084', BS: '044', TT: '780', BB: '052', MU: '480', MG: '450', RW: '646', ML: '466', BF: '854', NE: '562', TD: '148', GA: '266', GM: '270', GN: '324', SL: '694', LR: '430', TG: '768', BJ: '204', SO: '706', ER: '232', DJ: '262', LS: '426', SZ: '748', MW: '454', BI: '108', CF: '140', GQ: '226', MR: '478', SS: '728', BT: '064', MV: '462', TL: '626', KP: '408', UZ: '860', TM: '795', TJ: '762', KG: '417', VA: '336', SM: '674', AD: '020', GL: '304', FO: '234', RE: '638', GP: '312', MQ: '474', NC: '540', PF: '258', GU: '316', VI: '850', AS: '016', MP: '580', KY: '136', BM: '060', AW: '533', CW: '531', BQ: '535', SX: '534', TC: '796', VG: '092', IM: '833', JE: '832', GG: '831', GI: '292', MO: '446', PS2: '275', CZ2: '203', GB2: '826', KR2: '410', KP2: '408', VN2: '704', LA2: '418', SY2: '760', IR2: '364', BO2: '068', VE2: '862', TZ2: '834', MD2: '498', RU2: '643', BN2: '096', CV: '132', ST: '678', KM: '174', SC: '690', MV2: '462', WS: '882', TO: '776', VU: '548', SB: '090', FM: '583', MH: '584', PW: '585', NR: '520', KI: '296', TV: '798', GD: '308', LC: '662', VC: '670', AG: '028', KN: '659', DM: '212', AI: '660', MS: '500', FK: '238', GF: '254', PM: '666', WF: '876', CK: '184', NU: '570', TK: '772', IO: '086', SH: '654', AQ: '010', EH: '732', AX: '248', CC: '166', CX: '162', NF: '574', PN: '612', HM: '334', UM: '581', BV: '074', TF: '260', GS: '239', SJ: '744', BL: '652', MF: '663', YT: '175', CI2: '384', CD2: '180', CG2: '178', SZ2: '748', MK2: '807', TL2: '626', CV2: '132', ST2: '678', PS3: '275', XK2: '383',
};

type MetricKey = 'impressions' | 'clicks' | 'spend' | 'purchases' | 'purchase_value';
const METRICS: Array<{ key: MetricKey; label: string; short: string }> = [
  { key: 'impressions', label: 'Views', short: 'Views' },
  { key: 'clicks', label: 'Clicks', short: 'Clicks' },
  { key: 'spend', label: 'Spend', short: 'Spend' },
  { key: 'purchases', label: 'Orders', short: 'Orders' },
  { key: 'purchase_value', label: 'Revenue', short: 'Revenue' },
];

interface CountryRow {
  country: string;
  impressions: number;
  clicks: number;
  spend: number;
  purchases: number;
  purchase_value: number;
}

export default function MapPanel({ datePreset, activeAccountId, embedded = false }: {
  datePreset: string;
  activeAccountId?: string | null;
  embedded?: boolean;
}) {
  const accountParam = activeAccountId ? `&account_id=${encodeURIComponent(activeAccountId)}` : '';
  const [rows, setRows] = useState<CountryRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [metric, setMetric] = useState<MetricKey>('purchases');
  const [selected, setSelected] = useState<{ name: string; row: CountryRow | null } | null>(null);

  useEffect(() => {
    let cancelled = false;
    (async () => {
      setLoading(true);
      setError('');
      try {
        const response = await fetch(`/api/meta/insights-by-country?date_preset=${datePreset}${accountParam}`);
        const data = await response.json();
        if (cancelled) return;
        if (!response.ok) {
          setError(data.error ?? 'Failed to load country data');
          setRows([]);
        } else {
          setRows(data.rows ?? []);
          setSelected(null);
        }
      } catch (requestError) {
        if (!cancelled) setError(requestError instanceof Error ? requestError.message : 'Network error');
      } finally {
        if (!cancelled) setLoading(false);
      }
    })();
    return () => { cancelled = true; };
  }, [datePreset, accountParam]);

  const byNumeric = useMemo(() => {
    const map = new Map<string, CountryRow>();
    for (const row of rows) {
      const numeric = ISO2_TO_NUMERIC[row.country];
      if (numeric) map.set(numeric, row);
    }
    return map;
  }, [rows]);

  const maxValue = useMemo(() => rows.reduce((max, row) => Math.max(max, row[metric] ?? 0), 0) || 1, [rows, metric]);
  const totalValue = useMemo(() => rows.reduce((sum, row) => sum + (row[metric] ?? 0), 0), [rows, metric]);
  const topRows = useMemo(() => [...rows].sort((a, b) => (b[metric] ?? 0) - (a[metric] ?? 0)).slice(0, embedded ? 6 : 10), [rows, metric, embedded]);
  const topShare = totalValue > 0 ? topRows.slice(0, 3).reduce((sum, row) => sum + (row[metric] ?? 0), 0) / totalValue * 100 : 0;

  const activeSelection = selected ?? (topRows[0] ? { name: countryName(topRows[0].country), row: topRows[0] } : null);

  const fillFor = (numeric: string) => {
    const value = byNumeric.get(numeric)?.[metric] ?? 0;
    if (value <= 0) return '#ffffff';
    const intensity = Math.max(.12, Math.min(1, Math.sqrt(value / maxValue)));
    return mix('#ecfdf5', '#047857', intensity);
  };

  const content = (
    <div className={styles.mapPanel}>
      <div className={styles.mapControls}>
        <div>
          <h2 className={styles.cardTitle}>Performance by Country</h2>
          <p className={styles.cardSubtitle}>Interactive Meta attribution heat map for the selected account and period</p>
        </div>
        <div className={styles.mapControls}>
          <div className={styles.segmented}>
            {METRICS.map(item => <button key={item.key} type="button" className={`${styles.segmentButton} ${metric === item.key ? styles.segmentActive : ''}`} onClick={() => setMetric(item.key)}>{item.short}</button>)}
          </div>
          <div className={styles.legend}>
            <span>Low</span>
            {['#ecfdf5', '#a7f3d0', '#34d399', '#10b981', '#047857'].map(color => <span key={color} className={styles.legendSwatch} style={{ background: color }} />)}
            <span style={{ color: '#047857', fontWeight: 800 }}>High</span>
          </div>
        </div>
      </div>

      {loading ? <div className={styles.mapCanvas} style={{ display: 'grid', placeItems: 'center', color: '#64748b', fontSize: 11 }}>Loading country attribution from Meta…</div>
        : error ? <div className={styles.mapCanvas} style={{ display: 'grid', placeItems: 'center', padding: 24, color: '#b91c1c', fontSize: 11, textAlign: 'center' }}>{error}</div>
        : rows.length === 0 ? <div className={styles.mapCanvas} style={{ display: 'grid', placeItems: 'center', padding: 24, color: '#64748b', fontSize: 11, textAlign: 'center' }}>No country-level data for this period. Try a wider date range or sync insights.</div>
        : <div className={styles.geoLayout}>
          <div className={styles.mapCanvas}>
            <ComposableMap projectionConfig={{ scale: 145 }} className={styles.mapSvg}>
              <ZoomableGroup zoom={1} center={[0, 5]}>
                <Geographies geography={WORLD_TOPO}>
                  {({ geographies }) => geographies.map(geo => {
                    const numeric = String(geo.id ?? '').padStart(3, '0');
                    const row = byNumeric.get(numeric) ?? null;
                    const name = String(geo.properties.name ?? 'Unknown');
                    return <Geography key={geo.rsmKey} geography={geo} fill={fillFor(numeric)} stroke="#dbe4ee" strokeWidth={.45}
                      onMouseEnter={() => setSelected({ name, row })}
                      onFocus={() => setSelected({ name, row })}
                      style={{ default: { outline: 'none' }, hover: { outline: 'none', fill: row ? '#059669' : '#f8fafc', cursor: 'pointer' }, pressed: { outline: 'none' } }} />;
                  })}
                </Geographies>
              </ZoomableGroup>
            </ComposableMap>
            {activeSelection && <MapTooltip name={activeSelection.name} row={activeSelection.row} metric={metric} />}
            <div className={styles.mapFootnote}>● {rows.length} countries with attributed activity · Top 3 drive <strong>{topShare.toFixed(1)}%</strong> of {METRICS.find(item => item.key === metric)?.label.toLowerCase()}</div>
          </div>
          <div className={styles.geoRanking}>
            {topRows.map((row, index) => <button type="button" key={row.country} className={styles.rankRow} style={{ width: '100%', borderTop: 0, borderRight: 0, borderLeft: 0, background: 'transparent', cursor: 'pointer' }} onClick={() => setSelected({ name: countryName(row.country), row })}>
              <span className={styles.rankNo}>#{index + 1}</span><span className={styles.rankCode}>{row.country}</span>
              <span className={styles.rankBar}><span className={styles.rankBarFill} style={{ display: 'block', width: `${(row[metric] ?? 0) / maxValue * 100}%` }} /></span>
              <span className={styles.rankValue}>{formatValue(row[metric] ?? 0, metric)}</span>
            </button>)}
          </div>
        </div>}
    </div>
  );

  return embedded ? <section className={styles.section}>{content}</section> : content;
}

function MapTooltip({ name, row, metric }: { name: string; row: CountryRow | null; metric: MetricKey }) {
  return <div className={styles.mapTooltip}>
    <div className={styles.mapTooltipTitle}><span className={styles.liveDot} />{name}{row && <span className={styles.miniBadge} style={{ marginLeft: 'auto' }}>{row.country}</span>}</div>
    {row ? <>
      <div className={styles.mapTooltipGrid}>
        <TooltipMetric label="Ad views" value={row.impressions.toLocaleString()} />
        <TooltipMetric label="Ad clicks" value={row.clicks.toLocaleString()} />
        <TooltipMetric label="Spend" value={formatValue(row.spend, 'spend')} />
        <TooltipMetric label="Orders" value={row.purchases.toLocaleString()} />
        <TooltipMetric label="Revenue" value={formatValue(row.purchase_value, 'purchase_value')} />
        <TooltipMetric label="ROAS" value={row.spend ? `${(row.purchase_value / row.spend).toFixed(2)}x` : '—'} />
      </div>
      <div style={{ marginTop: 9, paddingTop: 8, borderTop: '1px solid #f1f5f9', display: 'flex', justifyContent: 'space-between', color: '#64748b', fontSize: 8 }}><span>Selected metric</span><strong style={{ color: '#047857' }}>{formatValue(row[metric] ?? 0, metric)}</strong></div>
    </> : <div style={{ color: '#94a3b8', fontSize: 9 }}>No attributed activity for this country.</div>}
  </div>;
}

function TooltipMetric({ label, value }: { label: string; value: string }) {
  return <div><div className={styles.mapTooltipLabel}>{label}</div><div className={styles.mapTooltipValue}>{value}</div></div>;
}

function formatValue(value: number, metric: MetricKey) {
  if (metric === 'spend' || metric === 'purchase_value') return new Intl.NumberFormat('en-US', { style: 'currency', currency: 'USD', maximumFractionDigits: value >= 1000 ? 0 : 2 }).format(value);
  return Math.round(value).toLocaleString('en-US');
}
function mix(from: string, to: string, ratio: number) {
  const f = from.match(/\w\w/g)!.map(value => Number.parseInt(value, 16));
  const t = to.match(/\w\w/g)!.map(value => Number.parseInt(value, 16));
  return `rgb(${f.map((value, index) => Math.round(value + (t[index] - value) * ratio)).join(',')})`;
}
function countryName(code: string) {
  try { return new Intl.DisplayNames(['en'], { type: 'region' }).of(code) ?? code; } catch { return code; }
}
