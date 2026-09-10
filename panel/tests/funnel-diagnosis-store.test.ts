import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

const sample = {
  scope: { level: 'account' as const, id: 'act-1', name: 'Meta account' },
  primaryDiagnosis: 'NOT_ENOUGH_DATA' as const,
  severity: 'INFO' as const,
  confidence: 'LOW' as const,
  metrics: {
    linkCtr: null, outboundCtr: null, creativeCtr: null, creativeCtrSource: 'link_clicks' as const,
    clickToLandingPageViewRate: null, landingPageViewToAddToCartRate: null,
    addToCartToCheckoutRate: null, checkoutToPurchaseRate: null, cpa: null, roas: null,
  },
  evidence: [],
  reasons: ['No delivery exists in this period.'],
  recommendations: ['Keep monitoring.'],
  evaluatedAt: '2026-09-10T12:00:00.000Z',
  period: { preset: 'last_7d' as const, start: '2026-09-04', end: '2026-09-10', sourceCollectedAt: '2026-09-10T12:00:00.000Z' },
  freshness: { hours: 0, stale: false },
  automationPolicy: { mode: 'ADVICE_ONLY' as const, actionTaken: false as const, campaignMutationAllowed: false as const, spendingActionAllowed: false as const },
};

test('lazy schema bootstrap is additive, idempotent, and persistence round-trips', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sellora-funnel-'));
  const previous = process.env.TURSO_DATABASE_URL;
  process.env.TURSO_DATABASE_URL = `file:${join(directory, 'test.db')}`;
  try {
    const db = await import(`../lib/db.ts?funnel-db=${Date.now()}`);
    const store = await import(`../lib/funnel-diagnosis-store.ts?funnel-store=${Date.now()}`);
    await store.bootstrapFunnelDiagnosisSchema(db.execute);
    await store.bootstrapFunnelDiagnosisSchema(db.execute);

    const table = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name='meta_funnel_diagnosis_snapshots'");
    assert.equal(table.rows.length, 1);
    const indexes = await db.execute("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='meta_funnel_diagnosis_snapshots'");
    const names = indexes.rows.map((row: Record<string, unknown>) => String(row.name));
    assert.ok(names.includes('idx_funnel_diagnosis_current'));
    assert.ok(names.includes('idx_funnel_diagnosis_history'));

    await store.saveFunnelDiagnoses('act-1', 'last_7d', [sample], db.execute);
    await store.saveFunnelDiagnoses('act-1', 'last_7d', [{ ...sample, reasons: ['Updated safely.'] }], db.execute);
    const current = await store.loadCurrentFunnelDiagnoses('act-1', 'last_7d', db.execute);
    assert.equal(current.account?.reasons[0], 'Updated safely.');
    assert.equal(current.campaigns.length, 0);
    const history = await store.loadFunnelDiagnosisHistory('act-1', 'last_7d', { level: 'account', id: 'act-1', limit: 30 }, db.execute);
    assert.equal(history.length, 1);
  } finally {
    if (previous === undefined) delete process.env.TURSO_DATABASE_URL; else process.env.TURSO_DATABASE_URL = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
