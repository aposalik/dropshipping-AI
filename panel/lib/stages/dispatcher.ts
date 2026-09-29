/* Stage dispatcher — maps a RunState to its runner.

   Each runner is responsible for:
     • startStage() at the beginning
     • completeStage(runId, stage, progress, cost) on success
     • throwing on failure (the router will call failStage())
     • self-deferring (returning { done: false }) if it can't finish
       inside the 55s Vercel cap — the same stage will run again on the
       next ?action=next tick.

   V1 wires the four Phase 2/3 stages. Phase 5+ stages are stubbed to
   auto-complete with a "skipped: phase X" note so the pipeline reaches
   SCORING and returns a partial result rather than hanging. */

import { startStage, completeStage, updateRunState, type RunState } from '@/lib/research-runs-store';
import { runProblemRadar } from './problem-radar';
import { runSearchPack } from './search-pack';
import { runMetaProbes } from './meta-probes';
import { runNormalization } from './normalization';
import { runClustering } from './clustering';
import { runBrandFilter } from './brand-filter';
import { runSupplierAnalysis } from './supplier-analysis';
import { runRiskAnalysis } from './risk-analysis';
import { runEconomicsAnalysis } from './economics-analysis';
import { runScoring } from './scoring';
import { runMomentumSnapshot } from './momentum-snapshot';

export interface StageOutcome {
  done: boolean;
  progress: Record<string, unknown>;
  costUsd: number;
  note?: string;
}

export async function runStage(runId: number, stage: RunState): Promise<StageOutcome> {
  await startStage(runId, stage);

  const runner = STAGE_RUNNERS[stage];
  if (!runner) {
    /* No runner registered — auto-skip with a note so the pipeline can
       progress. Used for the Phase 5+ stages until they land. */
    const outcome: StageOutcome = {
      done: true,
      progress: { skipped: `no runner for ${stage}` },
      costUsd: 0,
      note: 'skipped',
    };
    await completeStage(runId, stage, outcome.progress, outcome.costUsd);
    return outcome;
  }

  const outcome = await runner(runId);
  if (outcome.done) {
    await completeStage(runId, stage, outcome.progress, outcome.costUsd);
  }
  /* Non-done outcomes leave the stage `running` — startStage() bumped
     `attempts`, so a retry loop is visible in the stages table. */

  /* Bubble any stage-declared criticalError up to the run row so the UI
     banner shows the real reason instead of a silent 0. Not a failure —
     the run can still complete and produce a partial result. */
  const critical = outcome.progress?.criticalError;
  if (typeof critical === 'string' && critical) {
    await updateRunState(runId, { error: `[${stage}] ${critical}` });
  }
  return outcome;
}

type Runner = (runId: number) => Promise<StageOutcome>;

/* Slimmed runners map — the four dropped stages have no entry, so the
   dispatcher's default "no runner → auto-skip" fallback handles the case
   if a legacy run row references them. */
const STAGE_RUNNERS: Partial<Record<RunState, Runner>> = {
  PROBLEM_RESEARCH:    runProblemRadar,
  SEARCH_PACK:         runSearchPack,
  META_PROBE:          runMetaProbes,
  NORMALIZATION:       runNormalization,
  CLUSTERING:          runClustering,
  BRAND_FILTER:        runBrandFilter,
  SUPPLIER_ANALYSIS:   runSupplierAnalysis,
  RISK_ANALYSIS:       runRiskAnalysis,
  ECONOMICS_ANALYSIS:  runEconomicsAnalysis,
  SCORING:             runScoring,
  MOMENTUM_SNAPSHOT:   runMomentumSnapshot,
};
