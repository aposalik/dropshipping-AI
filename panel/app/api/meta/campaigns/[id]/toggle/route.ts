import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';

/**
 * Legacy mutation bypass is intentionally closed. Status changes require a persisted,
 * reviewed Safe Action request plus an exact typed confirmation at /api/meta/safe-actions.
 */
export async function POST(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  const { id } = await params;
  return NextResponse.json({
    error: 'Direct Meta status mutation is disabled. PREPARE and then EXECUTE a Safe Action with exact typed confirmation.',
    objectId: id,
    safeActionEndpoint: '/api/meta/safe-actions',
    acceptedLegacyPayloads: false,
    externalWrite: false,
  }, { status: 409 });
}
