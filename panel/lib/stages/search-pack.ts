/* SEARCH_PACK stage — turn accepted problems into typed Meta search queries.

   Per spec Part 6, each problem gets 3-4 PRIMARY + 2-4 SECONDARY queries
   spread across five types: problem | symptom | solution | benefit | emotion.
   The LLM (Claude Sonnet) generates them; we validate and persist.

   Country language expansion (spec Part 6 "COUNTRY LANGUAGE EXPANSION"):
     • US/GB/AU/CA → English only
     • DE → German + English where advertisers commonly mix
     • FR → French + English mix
     • TR → Turkish + English
     • Other → English fallback

   The LLM sees the country and is told to prefer commercially-used phrasing,
   not mechanical translations. */

import { execute } from '@/lib/db';
import {
  ensureResearchSchema, getRun, type RunState,
} from '@/lib/research-runs-store';
import {
  reserveInCategory, releaseReserve, record, estimateOpenAiGpt4o,
} from '@/lib/budget-manager';
import { chatJson, OPENAI_MODELS } from '@/lib/ai/openai-provider';
import type { StageOutcome } from './dispatcher';

const STAGE: RunState = 'SEARCH_PACK';

/* Query counts per problem, by depth. */
const QUERIES_PER_PROBLEM: Record<1 | 2 | 3, { primary: number; secondary: number }> = {
  1: { primary: 3, secondary: 1 },
  2: { primary: 4, secondary: 2 },
  3: { primary: 4, secondary: 4 },
};

/* Country → languages the LLM should emit. Order matters: first language
   is dominant, the second is optional English mix. */
const COUNTRY_LANGUAGES: Record<string, string[]> = {
  US: ['en'], GB: ['en'], AU: ['en'], CA: ['en'],
  DE: ['de', 'en'],
  FR: ['fr', 'en'],
  TR: ['tr', 'en'],
  IT: ['it', 'en'],
  ES: ['es', 'en'],
};

interface QueryDraft {
  query: string;
  type: 'problem' | 'symptom' | 'solution' | 'benefit' | 'emotion';
  priority: number;   // 1-10, 10 = highest
  language: string;
}

export async function runSearchPack(runId: number): Promise<StageOutcome> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);

  /* Read the problems accepted by PROBLEM_RESEARCH. Rejected problems are
     never seen here — the accepted flag is the gate. */
  const problemsRes = await execute(
    `SELECT id, niche, country, name, summary
       FROM problem_opportunities
      WHERE run_id = ? AND accepted = 1`,
    [runId],
  );
  const problems = problemsRes.rows;
  if (problems.length === 0) {
    return { done: true, progress: { queriesGenerated: 0, packs: 0 }, costUsd: 0, note: 'no accepted problems' };
  }

  const counts = QUERIES_PER_PROBLEM[run.depth];
  const languages = COUNTRY_LANGUAGES[run.country] ?? ['en'];

  let totalCost = 0;
  let queriesGenerated = 0;
  let packsGenerated = 0;

  for (const p of problems) {
    const problemId = Number(p['id']);
    const name = String(p['name']);
    const summary = String(p['summary'] ?? '');
    const niche = String(p['niche']);

    const estCost = estimateOpenAiGpt4o(1500, 800);
    /* Reserve against the LLM slice — was letting Search Pack drain
       the full budget when 160 problems queued up. */
    const resId = await reserveInCategory(runId, 'llm', estCost);
    if (!resId) {
      return {
        done: true,
        progress: { queriesGenerated, packs: packsGenerated, budgetExhausted: true },
        costUsd: totalCost,
        note: 'budget exhausted during search pack',
      };
    }

    let queries: QueryDraft[] = [];
    let costUsd = 0;
    try {
      const out = await generateQueries({
        problemName: name, problemSummary: summary,
        niche, country: run.country, languages,
        primary: counts.primary, secondary: counts.secondary,
      });
      queries = out.queries;
      costUsd = out.costUsd;
    } catch (e) {
      releaseReserve(resId);
      console.warn(`[search-pack] LLM failed for problem ${problemId}:`, (e as Error).message);
      continue;
    }

    /* Dedupe within a pack — the LLM occasionally emits the same phrase
       twice under different types. Keep the higher-priority instance. */
    const seen = new Map<string, QueryDraft>();
    for (const q of queries) {
      const key = q.query.toLowerCase().trim();
      if (!key) continue;
      const existing = seen.get(key);
      if (!existing || q.priority > existing.priority) seen.set(key, q);
    }
    const deduped = Array.from(seen.values());

    if (deduped.length === 0) {
      await record({
        runId, stage: STAGE, provider: 'anthropic',
        action: `search-pack:problem-${problemId}`,
        units: 1, unitCost: costUsd,
      }, resId);
      totalCost += costUsd;
      continue;
    }

    const packIns = await execute(
      `INSERT INTO search_packs (problem_id) VALUES (?)`,
      [problemId],
    );
    const packId = Number(packIns.lastInsertRowid);
    packsGenerated++;

    for (const q of deduped) {
      await execute(
        `INSERT INTO search_queries (pack_id, query, type, priority, language)
         VALUES (?, ?, ?, ?, ?)`,
        [packId, q.query.slice(0, 200), q.type, q.priority, q.language],
      );
      queriesGenerated++;
    }

    await record({
      runId, stage: STAGE, provider: 'openai',
      action: `search-pack:problem-${problemId}`,
      units: 1, unitCost: costUsd,
    }, resId);
    totalCost += costUsd;
  }

  return {
    done: true,
    progress: { queriesGenerated, packs: packsGenerated, problems: problems.length },
    costUsd: totalCost,
  };
}

/* ─── LLM call ─────────────────────────────────────────────────── */

async function generateQueries(args: {
  problemName: string;
  problemSummary: string;
  niche: string;
  country: string;
  languages: string[];
  primary: number;
  secondary: number;
}): Promise<{ queries: QueryDraft[]; costUsd: number }> {
  const total = args.primary + args.secondary;
  const langHint = args.languages.length === 1
    ? `Language: ${args.languages[0]}`
    : `Languages: primarily ${args.languages[0]}, may include ${args.languages.slice(1).join('/')} where advertisers commonly mix. Prefer local commercial phrasing over literal translation.`;

  const prompt = `Generate ${total} Meta Ad Library search queries for a dropshipping researcher.

Problem: ${args.problemName}
Summary: ${args.problemSummary}
Niche: ${args.niche}
Country: ${args.country}
${langHint}

Return ${args.primary} PRIMARY queries (priority 8-10) and ${args.secondary} SECONDARY queries (priority 4-7), typed as:
  problem   — how the customer describes the pain
  symptom   — the visible effect the customer names
  solution  — how sellers name the product
  benefit   — the outcome sellers promise
  emotion   — emotional/protective advertising phrasing

RULES:
- Short. 2-5 words. Real Meta search terms, not sentences.
- No brand names. No superlatives (best, top, #1) unless the category is genuinely known by one.
- Solution-type queries should be the actual product noun advertisers use.
- No duplicates.
- If you cannot honestly generate ${total} distinct queries, generate fewer — do NOT pad.

Return JSON with a top-level "queries" array:
{
  "queries": [
    { "query": "no pull harness", "type": "solution", "priority": 10, "language": "en" }
  ]
}`;

  const { data, usage } = await chatJson<{ queries: QueryDraft[] }>({
    model: OPENAI_MODELS.SONNET_EQUIV,
    system: 'You are a Meta Ad Library researcher. Output valid JSON with a top-level "queries" array.',
    user: prompt,
    maxTokens: 1500,
  });

  const VALID_TYPES = new Set(['problem', 'symptom', 'solution', 'benefit', 'emotion']);
  const queries = (data.queries ?? []).filter(q =>
    q && typeof q.query === 'string' && VALID_TYPES.has(q.type)
  ).map(q => ({
    query: String(q.query).trim(),
    type: q.type,
    priority: clamp(Number(q.priority), 1, 10),
    language: typeof q.language === 'string' && q.language ? q.language : args.languages[0],
  }));

  return { queries, costUsd: usage.cost_usd };
}

function clamp(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}
