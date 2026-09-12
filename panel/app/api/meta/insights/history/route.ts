import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import { resolveMetaCreds } from "@/lib/meta-creds";
import { execute, getSetting } from '@/lib/db';
import type { MetaObjectLevel } from '@/lib/meta-ads';

const LEVELS = new Set<MetaObjectLevel>(['campaign', 'adset', 'ad']);

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const { accountId } = await resolveMetaCreds(req);
  if (!accountId) return NextResponse.json({ error: 'Meta Ads not configured' }, { status: 400 });

  const objectId = req.nextUrl.searchParams.get('object_id')?.trim() ?? '';
  const rawLevel = req.nextUrl.searchParams.get('level')?.trim() ?? '';
  const level = LEVELS.has(rawLevel as MetaObjectLevel) ? rawLevel as MetaObjectLevel : null;
  const requestedDays = Number.parseInt(req.nextUrl.searchParams.get('days') ?? '30', 10);
  const days = Math.min(90, Math.max(1, Number.isFinite(requestedDays) ? requestedDays : 30));

  const conditions = ['account_id = ?', "snapshot_date >= date('now', ?)"];
  const args: (string | number)[] = [accountId, `-${days - 1} days`];
  if (objectId) {
    conditions.push('object_id = ?');
    args.push(objectId);
  }
  if (level) {
    conditions.push('object_level = ?');
    args.push(level);
  }

  const result = await execute(
    `SELECT object_id, object_level, object_name, parent_id, date_preset,
            snapshot_date, date_start, date_stop, metrics_json, collected_at
       FROM meta_insight_snapshots
      WHERE ${conditions.join(' AND ')}
      ORDER BY snapshot_date ASC, object_level ASC, object_name ASC
      LIMIT 5000`,
    args,
  );

  return NextResponse.json({
    snapshots: result.rows.map(row => ({
      object_id: row.object_id,
      object_level: row.object_level,
      object_name: row.object_name,
      parent_id: row.parent_id,
      date_preset: row.date_preset,
      snapshot_date: row.snapshot_date,
      date_start: row.date_start,
      date_stop: row.date_stop,
      metrics: JSON.parse(String(row.metrics_json)),
      collected_at: row.collected_at,
    })),
    days,
  });
}
