/* Applies the schema + column migrations that the broken bootstrap never ran.
   Additive only: CREATE TABLE/INDEX IF NOT EXISTS and ALTER TABLE ADD COLUMN.
   Nothing is dropped, renamed or overwritten. Mirrors lib/db.ts exactly. */
import { readFileSync } from 'node:fs';
import { createClient } from '@libsql/client';

for (const line of readFileSync(new URL('../.env.local', import.meta.url), 'utf8').split('\n')) {
  const m = /^([A-Z_]+)\s*=\s*"?([^"\n]*)"?\s*$/.exec(line.trim());
  if (m) process.env[m[1]] ??= m[2];
}
const db = createClient({ url: process.env.TURSO_DATABASE_URL, authToken: process.env.TURSO_AUTH_TOKEN });

const src = readFileSync(new URL('../lib/db.ts', import.meta.url), 'utf8');
const SCHEMA = src.split('const SCHEMA = `')[1].split('`;')[0];

function splitStatements(schema) {
  const code = schema.split('\n').map(line => {
    let quoted = false;
    for (let i = 0; i < line.length; i++) {
      if (line[i] === "'") quoted = !quoted;
      else if (!quoted && line[i] === '-' && line[i + 1] === '-') return line.slice(0, i);
    }
    return line;
  }).join('\n');
  return code.split(';').map(s => s.trim()).filter(Boolean);
}

const stmts = splitStatements(SCHEMA);
console.log('statements:', stmts.length);
for (const sql of stmts) {
  try { await db.execute(sql); }
  catch (e) { console.log('FAIL:', sql.split('\n')[0].trim(), '->', e.message); }
}

const MIGRATIONS = [...src.split('const COLUMN_MIGRATIONS')[1].split('];')[0]
  .matchAll(/table:\s*'(\w+)',\s*column:\s*'(\w+)',\s*ddl:\s*(?:'([^']*)'|"([^"]*)")/g)]
  .map(m => ({ table: m[1], column: m[2], ddl: m[3] ?? m[4] }));
console.log('migrations:', MIGRATIONS.length);
for (const m of MIGRATIONS) {
  const info = await db.execute(`PRAGMA table_info(${m.table})`);
  if (info.rows.some(r => String(r.name) === m.column)) { console.log('skip (exists):', m.table, m.column); continue; }
  try {
    await db.execute(`ALTER TABLE ${m.table} ADD COLUMN ${m.column} ${m.ddl}`);
    console.log('added:', m.table, m.column);
  } catch (e) { console.log('FAIL:', m.table, m.column, '->', e.message); }
}
