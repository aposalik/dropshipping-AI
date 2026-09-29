/* Niche-Scraper V2 — state-machine dispatcher.

   Endpoints:
     POST /api/niche-scraper/v2/run
       body: { country, niches[], depth, budgetUsd }
       -> creates a research_runs row seeded with V1_STAGES pending, returns
          the runId. Does NOT run any stage — the client immediately GETs
          status and POSTs ?action=next to advance.

     GET /api/niche-scraper/v2/run?runId=X
       -> { run, stages, costs, budget }
          All the state the frontend stepper needs on each tick.

     POST /api/niche-scraper/v2/run?runId=X&action=next
       -> Runs ONE stage (the next pending). Returns immediately when the
          stage finishes or when it self-defers because the Vercel 55s cap
          is close.

     POST /api/niche-scraper/v2/run?runId=X&action=cancel
       -> Marks the run CANCELLED. In-flight background work (Apify runs)
          can't be aborted mid-flight but the pipeline stops advancing.

   The 55s cap is enforced by each stage, not the router. If a stage can't
   finish inside its budget it should complete a partial (e.g. probe 3 of 8
   queries) and leave itself `running`; the next ?action=next call resumes.
*/

import { NextRequest, NextResponse } from 'next/server';
import { getSession } from '@/lib/auth';
import {
  createRun, getRun, listStages, nextStage, updateRunState, failStage,
  ensureResearchSchema, type RunState,
} from '@/lib/research-runs-store';
import { getBudgetState, costsByProvider } from '@/lib/budget-manager';
import { runStage } from '@/lib/stages/dispatcher';
import { execute } from '@/lib/db';

export const maxDuration = 55;

/* ─── POST — create OR dispatch next stage ─────────────────── */

export async function POST(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(req.url);
  const action = url.searchParams.get('action');
  const runIdParam = url.searchParams.get('runId');

  await ensureResearchSchema();

  /* Advance one stage. */
  if (action === 'next' && runIdParam) {
    return handleNext(Number(runIdParam), session.userId);
  }

  /* Cancel a run. */
  if (action === 'cancel' && runIdParam) {
    return handleCancel(Number(runIdParam), session.userId);
  }

  /* Otherwise: create a new run. */
  return handleCreate(req, session.userId);
}

/* ─── GET — status ─────────────────────────────────────────── */

export async function GET(req: NextRequest) {
  const session = await getSession();
  if (!session) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const url = new URL(req.url);
  const runIdParam = url.searchParams.get('runId');
  if (!runIdParam) return NextResponse.json({ error: 'runId required' }, { status: 400 });

  const runId = Number(runIdParam);
  const run = await getRun(runId);
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });
  if (run.user_id !== session.userId) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }

  const [stages, budget, providerCosts] = await Promise.all([
    listStages(runId),
    getBudgetState(runId),
    costsByProvider(runId),
  ]);

  return NextResponse.json({
    run,
    stages,
    budget,
    costsByProvider: providerCosts,
  });
}

/* ─── Handlers ─────────────────────────────────────────────── */

interface CreateBody {
  country?: string;
  niches?: string[];
  depth?: number;
  budgetUsd?: number;
}

async function handleCreate(req: NextRequest, userId: number) {
  let body: CreateBody = {};
  try {
    body = await req.json() as CreateBody;
  } catch {
    return NextResponse.json({ error: 'Invalid JSON body' }, { status: 400 });
  }

  const country = String(body.country ?? '').toUpperCase().trim();
  const niches = Array.isArray(body.niches) ? body.niches.filter(n => typeof n === 'string' && n.trim()) : [];
  const depth = clampDepth(body.depth);
  const budgetUsd = clampBudget(body.budgetUsd);

  if (!country || country.length !== 2) {
    return NextResponse.json({ error: 'country must be a 2-letter code' }, { status: 400 });
  }
  if (niches.length === 0) {
    return NextResponse.json({ error: 'At least one niche is required' }, { status: 400 });
  }

  const run = await createRun({ userId, country, niches, depth, budgetUsd });
  return NextResponse.json({ runId: run.id, run });
}

async function handleNext(runId: number, userId: number) {
  const run = await getRun(runId);
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });
  if (run.user_id !== userId) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  if (run.state === 'COMPLETED' || run.state === 'CANCELLED' || run.state === 'FAILED') {
    return NextResponse.json({ terminal: true, run });
  }

  const stage = await nextStage(runId);
  if (!stage) {
    await updateRunState(runId, {
      state: 'COMPLETED',
      current_stage: null,
      completed_at: new Date().toISOString(),
    });
    return NextResponse.json({ terminal: true, run: await getRun(runId) });
  }

  /* Delegate to the stage dispatcher. It returns { done, progress } and
     the router just forwards state to the client. Errors mark the stage
     failed but leave the run in a state where the client can retry the
     same stage or cancel. */
  try {
    const outcome = await runStage(runId, stage);
    return NextResponse.json({
      stage,
      outcome,
      run: await getRun(runId),
      stages: await listStages(runId),
    });
  } catch (e) {
    const message = (e as Error).message || 'Unknown stage error';
    await failStage(runId, stage, message);
    await updateRunState(runId, { error: message });
    return NextResponse.json(
      { stage, error: message, run: await getRun(runId) },
      { status: 500 },
    );
  }
}

async function handleCancel(runId: number, userId: number) {
  const run = await getRun(runId);
  if (!run) return NextResponse.json({ error: 'Run not found' }, { status: 404 });
  if (run.user_id !== userId) {
    return NextResponse.json({ error: 'Forbidden' }, { status: 403 });
  }
  await updateRunState(runId, {
    state: 'CANCELLED',
    current_stage: null,
    completed_at: new Date().toISOString(),
  });
  return NextResponse.json({ cancelled: true, run: await getRun(runId) });
}

/* ─── Guards ───────────────────────────────────────────────── */

function clampDepth(v: unknown): 1 | 2 | 3 {
  const n = Number(v);
  if (n === 1 || n === 3) return n;
  return 2;
}

/* $0.50–$5.00 per user answer. Anything outside snaps to the ends —
   silent clamps beat a 400 on a stray decimal. */
function clampBudget(v: unknown): number {
  const n = Number(v);
  if (!Number.isFinite(n)) return 1;
  return Math.max(0.5, Math.min(5, n));
}

/* Reserved for future — silences unused-import warnings until execute() is
   used by upcoming inline queries in this router. */
void execute;
void nextStage as unknown as (id: number) => Promise<RunState | null>;
