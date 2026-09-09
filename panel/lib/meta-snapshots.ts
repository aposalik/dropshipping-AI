import { executeBatch } from '@/lib/db';
import type {
  DatePreset,
  EnrichedAd,
  EnrichedAdSet,
  EnrichedCampaign,
  EnrichedMetaMetrics,
  MetaObjectLevel,
} from '@/lib/meta-ads';

interface SnapshotObject {
  id: string;
  name: string;
  parentId: string | null;
  level: MetaObjectLevel;
  metrics: EnrichedMetaMetrics;
}

function isoDate(date = new Date()): string {
  return date.toISOString().slice(0, 10);
}

function campaignSnapshot(campaign: EnrichedCampaign): SnapshotObject {
  return {
    id: campaign.id,
    name: campaign.name,
    parentId: null,
    level: 'campaign',
    metrics: campaign,
  };
}

function adSetSnapshot(adSet: EnrichedAdSet): SnapshotObject {
  return {
    id: adSet.id,
    name: adSet.name,
    parentId: adSet.campaign_id,
    level: 'adset',
    metrics: adSet,
  };
}

function adSnapshot(ad: EnrichedAd): SnapshotObject {
  return {
    id: ad.id,
    name: ad.name,
    parentId: ad.adset_id,
    level: 'ad',
    metrics: ad,
  };
}

export async function saveCampaignSnapshots(
  accountId: string,
  datePreset: DatePreset,
  campaigns: EnrichedCampaign[],
): Promise<void> {
  await saveSnapshots(accountId, datePreset, campaigns.map(campaignSnapshot));
}

export async function saveAdSetSnapshots(
  accountId: string,
  datePreset: DatePreset,
  adSets: EnrichedAdSet[],
): Promise<void> {
  await saveSnapshots(accountId, datePreset, adSets.map(adSetSnapshot));
}

export async function saveAdSnapshots(
  accountId: string,
  datePreset: DatePreset,
  ads: EnrichedAd[],
): Promise<void> {
  await saveSnapshots(accountId, datePreset, ads.map(adSnapshot));
}

async function saveSnapshots(
  accountId: string,
  datePreset: DatePreset,
  objects: SnapshotObject[],
): Promise<void> {
  if (objects.length === 0) return;
  const snapshotDate = isoDate();

  await executeBatch(objects.map(object => ({
    sql: `INSERT INTO meta_insight_snapshots (
            account_id, object_id, object_level, object_name, parent_id,
            date_preset, snapshot_date, date_start, date_stop, metrics_json, collected_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, datetime('now'))
          ON CONFLICT(account_id, object_id, object_level, date_preset, snapshot_date)
          DO UPDATE SET
            object_name = excluded.object_name,
            parent_id = excluded.parent_id,
            date_start = excluded.date_start,
            date_stop = excluded.date_stop,
            metrics_json = excluded.metrics_json,
            collected_at = datetime('now')`,
    args: [
      accountId,
      object.id,
      object.level,
      object.name,
      object.parentId,
      datePreset,
      snapshotDate,
      object.metrics.date_start,
      object.metrics.date_stop,
      JSON.stringify(object.metrics),
    ],
  })));
}
