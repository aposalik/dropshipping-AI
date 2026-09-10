import { execute } from '@/lib/db';
import type { DatePreset, EnrichedCampaign } from '@/lib/meta-ads';
import { evaluateTrackingHealth, type TrackingHealthSnapshot } from '@/lib/tracking-health';

function datePeriod(datePreset: DatePreset, campaigns: EnrichedCampaign[], now = new Date()): { start: string; end: string } {
  const starts = campaigns.map(item => item.date_start).filter((value): value is string => Boolean(value)).sort();
  const ends = campaigns.map(item => item.date_stop).filter((value): value is string => Boolean(value)).sort();
  if (starts.length && ends.length) return { start: starts[0], end: ends[ends.length - 1] };
  const end = now.toISOString().slice(0, 10);
  const days = datePreset === 'today' ? 1 : datePreset === 'last_7d' ? 7 : 30;
  const startDate = new Date(`${end}T00:00:00Z`);
  startDate.setUTCDate(startDate.getUTCDate() - (days - 1));
  return { start: startDate.toISOString().slice(0, 10), end };
}

export async function evaluateAccountTracking(input: {
  accountId: string;
  datePreset: DatePreset;
  campaigns: EnrichedCampaign[];
  metaReachable: boolean | null;
  metaCurrency: string | null;
  pixelConfigured: boolean | null;
  pixelCount: number | null;
  pixelConfigurationExplanation?: string;
  shopifySourceComplete: boolean;
  checkedAt?: string;
}): Promise<TrackingHealthSnapshot> {
  const period = datePeriod(input.datePreset, input.campaigns, input.checkedAt ? new Date(input.checkedAt) : new Date());
  const endExclusive = new Date(`${period.end}T00:00:00Z`);
  endExclusive.setUTCDate(endExclusive.getUTCDate() + 1);
  const result = await execute(
    `SELECT currency, financial_status, cancelled_at, net_revenue, refunds, synced_at
       FROM shopify_order_snapshots
      WHERE created_at >= ? AND created_at < ?`,
    [`${period.start}T00:00:00Z`, endExclusive.toISOString()],
  );
  const rows = result.rows;
  const valid = rows.filter(row => !row.cancelled_at && !['voided', 'refunded'].includes(String(row.financial_status).toLowerCase()));
  const currencies = [...new Set(valid.map(row => String(row.currency)).filter(Boolean))];
  const latestSync = rows.map(row => String(row.synced_at ?? '')).filter(Boolean).sort().at(-1);
  const meta = input.campaigns.reduce((sum, campaign) => ({
    impressions: sum.impressions + campaign.impressions,
    landingPageViews: sum.landingPageViews + campaign.landing_page_views,
    addToCart: sum.addToCart + campaign.add_to_cart,
    initiateCheckout: sum.initiateCheckout + campaign.initiate_checkout,
    purchases: sum.purchases + campaign.purchases,
    purchaseValue: sum.purchaseValue + (Number(campaign.purchase_value) || 0),
  }), { impressions: 0, landingPageViews: 0, addToCart: 0, initiateCheckout: 0, purchases: 0, purchaseValue: 0 });
  const checkedAt = input.checkedAt ?? new Date().toISOString();

  return evaluateTrackingHealth({
    periodStart: period.start,
    periodEnd: period.end,
    checkedAt,
    sourceCollectedAt: latestSync ? new Date(`${latestSync.replace(' ', 'T')}Z`).toISOString() : checkedAt,
    metaReachable: input.metaReachable,
    pixelConfigured: input.pixelConfigured,
    pixelCount: input.pixelCount,
    pixelConfigurationExplanation: input.pixelConfigurationExplanation,
    meta: { ...meta, currency: input.metaCurrency },
    shopify: {
      orders: valid.length,
      netRevenue: valid.reduce((sum, row) => sum + (Number(row.net_revenue) || 0), 0),
      currency: currencies.length === 1 ? currencies[0] : null,
      refunds: rows.reduce((sum, row) => sum + (Number(row.refunds) || 0), 0),
      cancellations: rows.filter(row => Boolean(row.cancelled_at)).length,
      sourceComplete: input.shopifySourceComplete,
    },
  });
}

export async function saveTrackingSnapshot(accountId: string, datePreset: DatePreset, snapshot: TrackingHealthSnapshot): Promise<void> {
  await execute(
    `INSERT INTO meta_tracking_health_snapshots (
      account_id, date_preset, snapshot_date, period_start, period_end, status,
      scaling_eligible, snapshot_json, checked_at, source_collected_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
    ON CONFLICT(account_id, date_preset, snapshot_date) DO UPDATE SET
      period_start=excluded.period_start, period_end=excluded.period_end, status=excluded.status,
      scaling_eligible=excluded.scaling_eligible, snapshot_json=excluded.snapshot_json,
      checked_at=excluded.checked_at, source_collected_at=excluded.source_collected_at`,
    [accountId, datePreset, snapshot.checkedAt.slice(0, 10), snapshot.periodStart, snapshot.periodEnd,
      snapshot.status, snapshot.scalingEligible ? 1 : 0, JSON.stringify(snapshot), snapshot.checkedAt, snapshot.sourceCollectedAt],
  );
}

function parseSnapshot(row: Record<string, unknown>): TrackingHealthSnapshot | null {
  try { return JSON.parse(String(row.snapshot_json)) as TrackingHealthSnapshot; } catch { return null; }
}

export async function loadCurrentTrackingSnapshot(accountId: string, datePreset: DatePreset): Promise<TrackingHealthSnapshot | null> {
  const result = await execute(
    'SELECT snapshot_json FROM meta_tracking_health_snapshots WHERE account_id = ? AND date_preset = ? ORDER BY checked_at DESC LIMIT 1',
    [accountId, datePreset],
  );
  const snapshot = result.rows[0] ? parseSnapshot(result.rows[0] as Record<string, unknown>) : null;
  if (!snapshot) return null;
  const currentAge = Math.max(snapshot.freshnessHours, (Date.now() - Date.parse(snapshot.checkedAt)) / 3_600_000);
  if (currentAge <= 36) return { ...snapshot, freshnessHours: Number(currentAge.toFixed(2)) };
  const staleReason = 'Tracking evidence is stale and cannot support scaling.';
  return {
    ...snapshot,
    status: 'CRITICAL',
    diagnosisEligible: false,
    scalingEligible: false,
    freshnessHours: Number(currentAge.toFixed(2)),
    reasons: snapshot.reasons.includes(staleReason) ? snapshot.reasons : [...snapshot.reasons, staleReason],
    checks: snapshot.checks.map(item => item.key === 'freshness' ? {
      ...item, status: 'CRITICAL', explanation: staleReason,
      evidence: { freshness_hours: Number(currentAge.toFixed(2)), stale_after_hours: 36 },
    } : item),
  };
}

export async function loadTrackingHistory(accountId: string, datePreset: DatePreset, limit = 30): Promise<TrackingHealthSnapshot[]> {
  const result = await execute(
    'SELECT snapshot_json FROM meta_tracking_health_snapshots WHERE account_id = ? AND date_preset = ? ORDER BY checked_at DESC LIMIT ?',
    [accountId, datePreset, Math.min(90, Math.max(1, limit))],
  );
  return result.rows.map(row => parseSnapshot(row as Record<string, unknown>)).filter((item): item is TrackingHealthSnapshot => item !== null);
}
