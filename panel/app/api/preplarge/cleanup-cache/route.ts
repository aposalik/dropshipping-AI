import { NextResponse } from 'next/server';
import { execute } from '@/lib/db';

export async function POST() {
  const cacheResult = await execute(
    "DELETE FROM stock_cache WHERE expires_at < datetime('now')"
  );

  const jobsResult = await execute(
    "DELETE FROM smart_video_jobs WHERE updated_at < datetime('now', '-7 days')"
  );

  return NextResponse.json({
    deleted_cache: cacheResult.rowsAffected,
    deleted_jobs: jobsResult.rowsAffected,
    message: 'Expired cache entries and old video jobs cleaned up',
  });
}
