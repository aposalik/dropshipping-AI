import { NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';

/**
 * Legacy Meta-only alert rules are intentionally disabled.
 *
 * They previously created performance verdicts from fixed ROAS, frequency,
 * spend, and delivery thresholds without Phase 2 Shopify economics, Phase 3
 * tracking health, Phase 4 funnel diagnosis, or Phase 6 confidence gates.
 * Controlled evaluation now belongs to /api/meta/auto-optimizer, whose local
 * alerts are disabled by default and remain non-mutating.
 */
export async function POST() {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  return NextResponse.json({
    error: 'Legacy Meta-only rule alerts are disabled. Use the Controlled Auto-Optimizer evaluation with current Shopify economics, tracking health, funnel, creative-label, and recommendation evidence.',
    code: 'LEGACY_META_ONLY_RULES_DISABLED',
    migration: '/api/meta/auto-optimizer',
    externalWrite: false,
    alertCreated: false,
    campaignMutationAttempted: false,
    budgetMutationAttempted: false,
  }, { status: 409 });
}
