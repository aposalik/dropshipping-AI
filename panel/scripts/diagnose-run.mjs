/* Dumps the last research_run's actual state so we can see WHY 0 problems.
   Run: node scripts/diagnose-run.mjs
*/
import { createClient } from '@libsql/client';
import { config } from 'dotenv';
config({ path: '.env.local' });

const db = createClient({
  url: process.env.TURSO_DATABASE_URL,
  authToken: process.env.TURSO_AUTH_TOKEN,
});

async function q(sql, args = []) {
  const r = await db.execute({ sql, args });
  return r.rows;
}

const runs = await q(`SELECT id, country, niches_json, depth, budget_usd, spent_usd, state, error, created_at
                        FROM research_runs
                       ORDER BY id DESC LIMIT 1`);
if (runs.length === 0) { console.log('NO RUNS'); process.exit(0); }
const run = runs[0];
console.log('=== LATEST RUN ===');
console.log(run);

console.log('\n=== STAGES ===');
const stages = await q(`SELECT stage, status, cost_usd, error, progress_json, attempts
                          FROM research_run_stages
                         WHERE run_id = ? ORDER BY rowid`, [run.id]);
for (const s of stages) {
  console.log(`\n[${s.stage}] status=${s.status} attempts=${s.attempts} cost=$${s.cost_usd}`);
  if (s.error) console.log(`  error: ${s.error}`);
  try {
    const p = JSON.parse(s.progress_json);
    console.log('  progress:', JSON.stringify(p, null, 2).split('\n').join('\n  '));
  } catch { console.log('  progress_json:', s.progress_json); }
}

console.log('\n=== COSTS ===');
const costs = await q(`SELECT stage, provider, action, units, cost_usd, at
                         FROM research_costs WHERE run_id = ? ORDER BY id`, [run.id]);
for (const c of costs) console.log(c);

console.log('\n=== PROBLEMS ===');
const probs = await q(`SELECT id, niche, name, pain_level, accepted, reject_reason
                         FROM problem_opportunities WHERE run_id = ?`, [run.id]);
console.log(`Count: ${probs.length}`);
for (const p of probs) console.log(p);

console.log('\n=== SEARCH QUERIES ===');
const sqCount = await q(`SELECT COUNT(*) as n FROM search_queries sq
                           JOIN search_packs sp ON sp.id = sq.pack_id
                           JOIN problem_opportunities po ON po.id = sp.problem_id
                          WHERE po.run_id = ?`, [run.id]);
console.log(`Count: ${sqCount[0].n}`);

console.log('\n=== RAW ADS ===');
const rawCount = await q(`SELECT COUNT(*) as n FROM raw_ads WHERE run_id = ?`, [run.id]);
console.log(`Count: ${rawCount[0].n}`);

process.exit(0);
