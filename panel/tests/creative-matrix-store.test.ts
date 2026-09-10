import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { buildCreativeMatrix } from '../lib/creative-matrix.ts';

const taxonomy = { angle: 'Pain', hook: 'Question', concept: 'Demo', format: 'Video', creatorType: 'Customer', cta: 'Shop now', offer: '10% off', productIdentity: 'store:product', testGroup: 'Test A' };

test('creative label/schema and snapshot stores are additive, idempotent, historical, and round-trip on temp SQLite', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sellora-creative-'));
  const previous = process.env.TURSO_DATABASE_URL;
  process.env.TURSO_DATABASE_URL = `file:${join(directory, 'test.db')}`;
  try {
    const db = await import(`../lib/db.ts?creative-db=${Date.now()}`);
    const store = await import(`../lib/creative-matrix-store.ts?creative-store=${Date.now()}`);
    await store.bootstrapCreativeMatrixSchema(db.execute);
    await store.bootstrapCreativeMatrixSchema(db.execute);
    const tables = await db.execute("SELECT name FROM sqlite_master WHERE type='table' AND name LIKE 'meta_creative_%'");
    assert.deepEqual(tables.rows.map((row: Record<string, unknown>) => String(row.name)).sort(), ['meta_creative_label_history', 'meta_creative_labels', 'meta_creative_matrix_snapshots']);

    const first = await store.saveCreativeLabel({ accountId: '1', adId: 'a', creativeId: 'cr-a', adName: 'Original name', taxonomy, now: '2026-09-10T10:00:00Z' }, db.execute);
    const updated = await store.saveCreativeLabel({ accountId: '1', adId: 'a', creativeId: null, adName: 'Renamed ad', taxonomy: { ...taxonomy, hook: 'New hook' }, now: '2026-09-10T11:00:00Z' }, db.execute);
    assert.equal(first.originalAdName, 'Original name');
    assert.equal(updated.originalAdName, 'Original name');
    assert.equal(updated.currentAdName, 'Renamed ad');
    assert.equal(updated.creativeId, 'cr-a');
    assert.equal(updated.hook, 'New hook');
    assert.equal((await store.loadCreativeLabels('1', db.execute)).length, 1);
    const history = await store.loadCreativeLabelHistory('1', 'a', 10, db.execute);
    assert.equal(history.length, 2);
    assert.equal(history[0].currentAdName, 'Renamed ad');

    const matrix = buildCreativeMatrix({ accountId: '1', datePreset: 'last_7d', period: { start: '2026-09-04', end: '2026-09-10' }, trackingStatus: 'NOT_ENOUGH_DATA', items: [], evaluatedAt: '2026-09-10T12:00:00Z' });
    await store.saveCreativeMatrix(matrix, db.execute);
    await store.saveCreativeMatrix({ ...matrix, trackingNote: 'Updated snapshot' }, db.execute);
    assert.equal((await store.loadCurrentCreativeMatrix('1', 'last_7d', db.execute))?.trackingNote, 'Updated snapshot');
    assert.equal((await store.loadCreativeMatrixHistory('1', 'last_7d', 10, db.execute)).length, 1);

    const indexes = await db.execute("SELECT name FROM sqlite_master WHERE type='index' AND name LIKE 'idx_creative_%'");
    const names = indexes.rows.map((row: Record<string, unknown>) => String(row.name));
    assert.ok(names.includes('idx_creative_labels_creative'));
    assert.ok(names.includes('idx_creative_label_history'));
    assert.ok(names.includes('idx_creative_matrix_current'));
  } finally {
    if (previous === undefined) delete process.env.TURSO_DATABASE_URL; else process.env.TURSO_DATABASE_URL = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
