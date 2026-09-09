import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';

test('tracking snapshot schema and indexes bootstrap additively', async () => {
  const directory = await mkdtemp(join(tmpdir(), 'sellora-tracking-'));
  const previous = process.env.TURSO_DATABASE_URL;
  process.env.TURSO_DATABASE_URL = `file:${join(directory, 'test.db')}`;
  try {
    const { execute } = await import(`../lib/db.ts?tracking-schema=${Date.now()}`);
    const table = await execute("SELECT name FROM sqlite_master WHERE type='table' AND name='meta_tracking_health_snapshots'");
    assert.equal(table.rows.length, 1);
    const indexes = await execute("SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='meta_tracking_health_snapshots'");
    const names = indexes.rows.map((row: Record<string, unknown>) => String(row.name));
    assert.ok(names.includes('idx_tracking_health_current'));
    assert.ok(names.includes('idx_tracking_health_history'));
  } finally {
    if (previous === undefined) delete process.env.TURSO_DATABASE_URL; else process.env.TURSO_DATABASE_URL = previous;
    await rm(directory, { recursive: true, force: true });
  }
});
