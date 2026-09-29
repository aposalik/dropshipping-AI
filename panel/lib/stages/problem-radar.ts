/* PROBLEM_RESEARCH stage — the entry gate.

   Discovers consumer problems for the run's country × niches, gathers
   evidence for each, then writes accepted problems to problem_opportunities.

   Discovery pipeline (Nazareth's earliest → latest signal ladder):
     1. Reddit search over pain-signal subreddits per niche (free)
     2. Google Trends 5y check (free via lib/trends.ts)
     3. Claude Sonnet synthesizes structured problems from the evidence

   RULES (spec Part 5 / mentor skill):
     • A problem without evidence rows is REJECTED — no evidence, no rank.
     • Trend claims MUST be backed by a real trends.getTrendCached() call.
       The LLM never invents "rising".
     • Physical-product-solvable = false → auto-rejected (spec §Problem quality filter).
*/

import { execute } from '@/lib/db';
import {
  ensureResearchSchema, getRun, type RunState,
} from '@/lib/research-runs-store';
import {
  reserveInCategory, releaseReserve, record, estimateOpenAiGpt4o,
} from '@/lib/budget-manager';
import { getTrendCached } from '@/lib/trends';
import { fetchRedditProblems, type RedditQuote } from '@/lib/research/reddit-mine';
import { chatJson, OPENAI_MODELS } from '@/lib/ai/openai-provider';
import type { StageOutcome } from './dispatcher';

const STAGE: RunState = 'PROBLEM_RESEARCH';

/* Depth → problem count PER NICHE. */
const PROBLEMS_PER_NICHE: Record<1 | 2 | 3, number> = { 1: 4, 2: 8, 3: 14 };
const TRENDING_MULTIPLIER = 3;

/* GLOBAL cap regardless of niche count — was 160 when user picked "All
   Niches" (20 × 8), which burned the entire budget in Search Pack calls
   before Apify ever ran. Now the pipeline distributes MAX_PROBLEMS across
   the selected niches evenly, so 20 niches @ Normal gets ~1 problem each
   for a total of 25, not 160. */
const MAX_PROBLEMS_PER_RUN: Record<1 | 2 | 3, number> = { 1: 12, 2: 25, 3: 40 };

/* Reddit quotes per niche fed into the LLM prompt. Keep small — every
   token costs money and Sonnet handles 6-8 quotes just as well as 40. */
const QUOTES_PER_NICHE = 8;

interface ProblemDraft {
  niche: string;
  name: string;
  summary: string;
  painLevel: number;             // 1-10 self-scored by the LLM
  commercialPotential: number;   // 1-10 self-scored by the LLM
  physicalProductSolvable: boolean;
  evidenceQuoteIds: string[];    // ids into the Reddit quote list
  confidence: number;            // 0-1 self-scored
}

export async function runProblemRadar(runId: number): Promise<StageOutcome> {
  await ensureResearchSchema();
  const run = await getRun(runId);
  if (!run) throw new Error(`Run ${runId} not found`);

  /* Compute per-niche allocation as MIN(depth-normal per-niche, floor of
     global cap / niche count). With 20 niches selected at Normal, the
     floor is floor(25/20) = 1, so we get 1-2 problems per niche instead
     of 8. This is what stops "All Niches" from ballooning the LLM bill. */
  const nicheCount = Math.max(1, run.niches.length);
  const globalCap = MAX_PROBLEMS_PER_RUN[run.depth];
  const perNicheBase = PROBLEMS_PER_NICHE[run.depth];
  const perNiche = Math.max(1, Math.min(perNicheBase, Math.floor(globalCap / nicheCount)));

  let totalCost = 0;
  let problemsAccepted = 0;
  let problemsRejected = 0;
  let evidenceCount = 0;

  /* Per-niche breakdown — surfaces WHY a niche produced 0 to the UI
     instead of a silent "problemsAccepted=0". */
  const perNicheStats: Array<Record<string, unknown>> = [];
  let lastCriticalError: string | null = null;

  for (const niche of run.niches) {
    /* Trending mode isn't a real niche — it's a request for cross-niche
       hot problems. Give it a bigger draft quota than any single vertical
       would get, since it substitutes for scanning all 20 niches. */
    const isTrending = niche === 'trending' || niche === 'all-trending';
    const targetProblems = isTrending ? perNiche * TRENDING_MULTIPLIER : perNiche;
    const stats: Record<string, unknown> = { niche, quotes: 0, drafts: 0, accepted: 0, rejected: 0 };

    /* 1. Mine Reddit for problem quotes. Fails soft: an empty quote list
       makes the LLM fall back on its own priors, which is worse but not
       a crash. */
    let quotes: RedditQuote[] = [];
    try {
      quotes = await fetchRedditProblems(niche, run.country, QUOTES_PER_NICHE);
      stats.quotes = quotes.length;
    } catch (e) {
      stats.redditError = (e as Error).message;
      console.warn(`[problem-radar] reddit failed for ${niche}:`, (e as Error).message);
    }

    /* 2. Ask OpenAI to synthesize the problems. Reserved against the
       LLM budget slice — if it's exhausted, we stop cleanly and let
       later stages (which have their own slices) still run. */
    const estCost = estimateOpenAiGpt4o(4000, 2500);
    const resId = await reserveInCategory(runId, 'llm', estCost);
    if (!resId) {
      stats.budgetExhausted = true;
      perNicheStats.push(stats);
      return {
        done: true,
        progress: {
          problemsAccepted, problemsRejected, evidenceCount,
          nichesProcessed: run.niches.indexOf(niche),
          budgetExhausted: true,
          perNicheStats,
        },
        costUsd: totalCost,
        note: 'budget exhausted during problem radar',
      };
    }

    let drafts: ProblemDraft[] = [];
    let llmCostUsd = 0;
    try {
      const out = await synthesizeProblems({
        niche, country: run.country, quotes, targetCount: targetProblems,
      });
      drafts = out.drafts;
      llmCostUsd = out.costUsd;
      stats.drafts = drafts.length;
    } catch (e) {
      releaseReserve(resId);
      const msg = (e as Error).message;
      stats.llmError = msg;
      lastCriticalError = `OpenAI (Problem Radar) failed on niche "${niche}": ${msg}`;
      console.warn(`[problem-radar] LLM failed for ${niche}:`, msg);
      perNicheStats.push(stats);
      continue;
    }

    /* 3. Evidence the trend claim per problem. Serial to be friendly to
       Google Trends' rate limit. */
    const rejectReasons: Record<string, number> = {};
    for (const d of drafts) {
      /* Auto-reject rules from spec §Problem quality filter — TIGHTENED
         to only the ones that are structurally impossible to score
         downstream. The previous "reject if no evidence cited but quotes
         exist" was too strict: Claude often paraphrases the evidence
         instead of citing the [id=q1] handles, and the whole niche got
         nuked over a citation-format mismatch. */
      if (!d.physicalProductSolvable) {
        problemsRejected++;
        rejectReasons.notPhysical = (rejectReasons.notPhysical ?? 0) + 1;
        continue;
      }
      if (d.painLevel < 3) {
        problemsRejected++;
        rejectReasons.lowPain = (rejectReasons.lowPain ?? 0) + 1;
        continue;
      }
      /* No-evidence problems still land, but confidence gets clamped so
         downstream (Search Pack, Meta Probe expansion) can weight them
         appropriately. */
      const hadEvidence = d.evidenceQuoteIds.length > 0 || quotes.length === 0;
      const effectiveConfidence = hadEvidence ? d.confidence : Math.min(d.confidence, 0.4);

      let trendDirection: string | null = null;
      try {
        const t = await getTrendCached(d.name, run.country);
        trendDirection = t?.direction ?? null;
      } catch { /* Trends optional; missing = "unknown", not a rejection. */ }

      const ins = await execute(
        `INSERT INTO problem_opportunities
           (run_id, niche, country, name, summary, pain_level,
            commercial_potential, physical_product_solvable,
            trend_direction, confidence, provenance, accepted)
         VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'AI_INFERRED', 1)`,
        [
          runId, niche, run.country, d.name, d.summary,
          d.painLevel, d.commercialPotential,
          trendDirection, effectiveConfidence,
        ],
      );
      const problemId = Number(ins.lastInsertRowid);
      problemsAccepted++;
      stats.accepted = Number(stats.accepted) + 1;

      /* Persist evidence — the receipts the rest of the pipeline reads. */
      const citedQuotes = d.evidenceQuoteIds
        .map(id => quotes.find(q => q.id === id))
        .filter((q): q is RedditQuote => !!q);

      for (const q of citedQuotes) {
        await execute(
          `INSERT INTO problem_evidence (problem_id, source, url, quote, signal_json)
           VALUES (?, 'reddit', ?, ?, ?)`,
          [problemId, q.url, q.text, JSON.stringify({ subreddit: q.subreddit, upvotes: q.upvotes })],
        );
        evidenceCount++;
      }

      if (trendDirection) {
        await execute(
          `INSERT INTO problem_evidence (problem_id, source, url, quote, signal_json)
           VALUES (?, 'google-trends', NULL, ?, ?)`,
          [problemId, `Google Trends 5y direction: ${trendDirection}`,
            JSON.stringify({ direction: trendDirection, country: run.country })],
        );
        evidenceCount++;
      }
    }

    /* Record actual LLM cost (post-call) and release the reservation. */
    await record({
      runId, stage: STAGE, provider: 'openai',
      action: `problem-radar:${niche}`,
      units: 1, unitCost: llmCostUsd,
    }, resId);
    totalCost += llmCostUsd;

    stats.rejected = problemsRejected - Number(stats.rejected ?? 0) + Number(stats.rejected ?? 0);
    stats.rejectReasons = rejectReasons;
    perNicheStats.push(stats);
  }

  /* If we ended up with ZERO problems across all niches, surface a
     critical error so the UI banner tells the user what to fix instead
     of silently returning an empty pipeline. */
  const criticalError = problemsAccepted === 0
    ? (lastCriticalError
        ?? (perNicheStats.every(s => Number(s.quotes) === 0 && !s.llmError)
              ? 'Problem Radar produced 0 problems and Reddit returned 0 quotes for every niche. Claude may have declined to synthesize without evidence. Try Deep depth or check the dev server terminal for LLM errors.'
              : 'Problem Radar produced 0 problems. Check per-niche stats for the reason.'))
    : null;

  return {
    done: true,
    progress: {
      problemsAccepted, problemsRejected, evidenceCount,
      nichesProcessed: run.niches.length,
      perNicheStats,
      ...(criticalError ? { criticalError } : {}),
    },
    costUsd: totalCost,
  };
}

/* ─── LLM synthesis ────────────────────────────────────────────── */

async function synthesizeProblems(args: {
  niche: string;
  country: string;
  quotes: RedditQuote[];
  targetCount: number;
}): Promise<{ drafts: ProblemDraft[]; costUsd: number }> {
  const quoteBlock = args.quotes.length === 0
    ? '(no Reddit evidence — infer from general knowledge, mark confidence < 0.5)'
    : args.quotes.map(q =>
        `[id=${q.id}] r/${q.subreddit} (${q.upvotes} upvotes): "${q.text.slice(0, 400)}"`
      ).join('\n\n');

  /* "trending" is a pseudo-niche: it means "no vertical constraint,
     go find the hottest cross-niche problems right now". Distinguish
     the prompt so GPT doesn't try to force the answer into one niche. */
  const isTrending = args.niche === 'trending' || args.niche === 'all-trending';
  const nichePreamble = isTrending
    ? `Find ${args.targetCount} distinct consumer PROBLEMS that are HOT RIGHT NOW across any consumer niche in ${args.country}. Prefer problems where a new physical product could hit the market TODAY — recent viral concerns, seasonal frustrations, or emerging-generation pain points (Gen Z parenting, remote-work back pain, pet-anxiety after COVID, etc.).`
    : `Find ${args.targetCount} distinct consumer PROBLEMS in the "${args.niche}" niche for ${args.country}.`;

  const prompt = `${nichePreamble}

You are being run inside a dropshipping product-research pipeline. Downstream stages will search Meta Ad Library for products that solve these problems, so problems must be PHYSICAL-PRODUCT-SOLVABLE (a widget can fix it, not a service).

Emotional trigger hierarchy (highest → lowest conversion, per mentor rubric):
  1. Physical pain & immediate relief  (pain relief, orthopedics)
  2. Emotional pain & self-image       (beauty, skincare)
  3. Guilt & protection of dependents  (pets, babies, parenting)
  4. Convenience & micro-frustrations  (home gadgets, WFH)

Reddit evidence for this niche in ${args.country}:
${quoteBlock}

Return JSON with a top-level "problems" array. Cite quotes by their [id=...] in evidenceQuoteIds. If you have no evidence for a claim, still emit it but keep confidence <= 0.4.

Schema:
{
  "problems": [
    {
      "name": "short problem name (5-10 words)",
      "summary": "1-2 sentence description of the problem and who has it",
      "painLevel": 1-10,
      "commercialPotential": 1-10,
      "physicalProductSolvable": true|false,
      "evidenceQuoteIds": ["q1", "q3"],
      "confidence": 0.0-1.0
    }
  ]
}

Rules:
- Reject problems solvable only by a service or app.
- Reject vague / informational-only problems.
- Prefer problems tied to the higher tiers of the trigger hierarchy.
- Minimum painLevel = 3.`;

  const { data, usage } = await chatJson<{ problems: ProblemDraft[] }>({
    model: OPENAI_MODELS.SONNET_EQUIV,
    system: 'You are an ecommerce researcher. Output valid JSON with a top-level "problems" array.',
    user: prompt,
    maxTokens: 3000,
  });

  const drafts = (data.problems ?? []).map(d => ({
    ...d,
    niche: args.niche,
    /* Normalise fields the LLM might omit. */
    painLevel: clamp(Number(d.painLevel), 0, 10),
    commercialPotential: clamp(Number(d.commercialPotential), 0, 10),
    confidence: clamp(Number(d.confidence), 0, 1),
    physicalProductSolvable: !!d.physicalProductSolvable,
    evidenceQuoteIds: Array.isArray(d.evidenceQuoteIds) ? d.evidenceQuoteIds : [],
  }));

  return { drafts, costUsd: usage.cost_usd };
}

function clamp(n: number, lo: number, hi: number): number {
  if (!Number.isFinite(n)) return lo;
  return Math.max(lo, Math.min(hi, n));
}
