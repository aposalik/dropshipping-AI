import { NextRequest, NextResponse } from 'next/server';
import { getSession, getUserPermissions } from '@/lib/auth';
import { getSettings } from '@/lib/db';
import { TrendTrackClient } from '@/lib/trendtrack/client';
import { getTrendTrackApiKey } from '@/lib/trendtrack/api-key';
import { advanceWinningRun } from '@/lib/trendtrack/service';
import { createOpenAiSemanticAssistant } from '@/lib/trendtrack/semantic';
import { buildSupplierQuery, matchProducts } from '@/lib/supplier-match';
import { hashWithCache } from '@/lib/image-hash';
import {
  claimWinningRun,
  createWinningRun,
  getCreditLedger,
  getWinningRun,
  listWinningRuns,
  updateWinningRun,
} from '@/lib/trendtrack/store';
import { canUseWinningProducts, validateRunId, validateWinningRunInput } from '@/lib/trendtrack/validation';
import { canClaimRun, resumeRunState, stageLabel, stageProgress } from '@/lib/trendtrack/workflow';
import type { WinningRun } from '@/lib/trendtrack/types';

export const maxDuration = 55;

async function authorize() {
  const session = await getSession();
  if (!session) return { error: NextResponse.json({ error: 'Unauthorized' }, { status: 401 }) } as const;
  const permissions = await getUserPermissions(session.userId);
  if (!canUseWinningProducts(session, permissions)) {
    return { error: NextResponse.json({ error: 'Forbidden' }, { status: 403 }) } as const;
  }
  return { session } as const;
}

function publicRun(run: WinningRun, configured: boolean) {
  return {
    ...run,
    progress: stageProgress(run.stage, run.stageCursor),
    progressMax: 10,
    stageLabel: stageLabel(run.stage, run.stageCursor),
    configured,
  };
}

async function resolveApiKey() {
  try {
    return { apiKey: await getTrendTrackApiKey() } as const;
  } catch {
    return {
      error: NextResponse.json(
        { error: 'The saved TrendTrack API connection could not be read securely.' },
        { status: 500 },
      ),
    } as const;
  }
}

function missingKeyResponse() {
  return NextResponse.json({
    error: 'TrendTrack is not configured. Add a key in Admin → API Connections or configure TRENDTRACK_API_KEY on the server.',
    code: 'missing_trendtrack_key',
  }, { status: 503 });
}

export async function GET(req: NextRequest) {
  const auth = await authorize();
  if ('error' in auth) return auth.error;
  const resolved = await resolveApiKey();
  if ('error' in resolved) return resolved.error;
  const configured = Boolean(resolved.apiKey);

  if (req.nextUrl.searchParams.get('action') === 'config') {
    return NextResponse.json({
      configured,
      serverOnly: true,
      baseUrl: 'https://api.trendtrack.io',
      cacheHours: 24,
      defaultCreditCap: 250,
      maxCreditCap: 250,
      minResultTarget: 10,
      maxResultTarget: 20,
      maxScanRows: 60,
    });
  }

  const idParam = req.nextUrl.searchParams.get('id');
  if (idParam != null) {
    const id = validateRunId(idParam);
    if (!id) return NextResponse.json({ error: 'Invalid run id.' }, { status: 400 });
    const run = await getWinningRun(id, auth.session.userId);
    if (!run) return NextResponse.json({ error: 'Run not found.' }, { status: 404 });
    return NextResponse.json({ run: publicRun(run, configured), ledger: await getCreditLedger(run.id) });
  }

  const runs = await listWinningRuns(auth.session.userId);
  return NextResponse.json({ runs: runs.map(run => publicRun(run, configured)) });
}

export async function POST(req: NextRequest) {
  const auth = await authorize();
  if ('error' in auth) return auth.error;
  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body) return NextResponse.json({ error: 'Malformed JSON body.' }, { status: 400 });
  const action = body.action;
  const resolved = await resolveApiKey();
  if ('error' in resolved) return resolved.error;
  const apiKey = resolved.apiKey;
  const configured = Boolean(apiKey);

  if (action === 'create') {
    const validation = validateWinningRunInput(body);
    if (!validation.ok) return NextResponse.json({ error: validation.error }, { status: 400 });
    if (!apiKey) return missingKeyResponse();
    try {
      const client = new TrendTrackClient({ apiKey });
      const usage = await client.getUsage();
      const run = await createWinningRun({
        userId: auth.session.userId,
        ...validation.value,
        balance: usage.totalRemaining,
      });
      return NextResponse.json({ run: publicRun(run, configured) }, { status: 201 });
    } catch (error) {
      return NextResponse.json({ error: error instanceof Error ? error.message : 'TrendTrack usage check failed.' }, { status: 502 });
    }
  }

  const id = validateRunId(body.id);
  if (!id) return NextResponse.json({ error: 'A valid run id is required.' }, { status: 400 });
  const run = await getWinningRun(id, auth.session.userId);
  if (!run) return NextResponse.json({ error: 'Run not found.' }, { status: 404 });

  if (action === 'resume') {
    if (run.status === 'running' && !canClaimRun(run)) {
      return NextResponse.json({ error: 'The previous stage still holds an active lease. Retry shortly.', run: publicRun(run, configured) }, { status: 409 });
    }
    const requestedCap = body.creditCap == null ? run.creditCap : Number(body.creditCap);
    const modeMax = run.mode === 'standard' ? 100 : 250;
    if (!Number.isInteger(requestedCap) || requestedCap < 1 || requestedCap > modeMax || requestedCap < run.actualCredits) {
      return NextResponse.json({ error: `Credit cap must be an integer from actual usage through ${modeMax} for ${run.mode} mode.` }, { status: 400 });
    }
    const next = resumeRunState({ ...run, creditCap: requestedCap });
    const resumed = await updateWinningRun(run.id, run.userId, {
      ...next,
      creditCap: requestedCap,
    });
    return NextResponse.json({ run: publicRun(resumed, configured) });
  }

  if (action !== 'advance') return NextResponse.json({ error: 'Unsupported action.' }, { status: 400 });
  if (!apiKey) return missingKeyResponse();
  if (run.status === 'paused' || run.status === 'error') {
    return NextResponse.json({ error: `Run is ${run.status}; resume it before advancing.`, run: publicRun(run, configured) }, { status: 409 });
  }
  if (run.status === 'completed') return NextResponse.json({ run: publicRun(run, configured) });
  if (!canClaimRun(run) || !await claimWinningRun(run)) {
    const fresh = await getWinningRun(run.id, run.userId);
    return NextResponse.json({ error: 'This stage is already running.', run: fresh ? publicRun(fresh, configured) : null }, { status: 409 });
  }

  const claimed = await getWinningRun(run.id, run.userId);
  if (!claimed) return NextResponse.json({ error: 'Run not found after claim.' }, { status: 404 });
  try {
    const client = new TrendTrackClient({ apiKey });
    const settings = await getSettings();
    const openAiKey = settings['openai_api_key']?.trim();
    const semanticAssistant = openAiKey
      ? createOpenAiSemanticAssistant(openAiKey, settings['openai_post_model'] || 'gpt-4o-mini')
      : null;
    const advanced = await advanceWinningRun(claimed, client, {
      semanticAssistant,
      supplierMatch: async candidate => {
        let imageHash: string | null = null;
        if (candidate.imageUrl) {
          try { imageHash = await hashWithCache(candidate.imageUrl); } catch { /* title-only fallback */ }
        }
        const target = {
          id: candidate.key,
          query: buildSupplierQuery(candidate.name, candidate.name),
          imageHash,
        };
        const result = await matchProducts([target], Date.now() + 12_000);
        return result.matches.get(candidate.key) ?? null;
      },
    });
    return NextResponse.json({ run: publicRun(advanced, configured), ledger: await getCreditLedger(advanced.id) });
  } catch (error) {
    const failed = await updateWinningRun(claimed.id, claimed.userId, {
      status: 'error', error: error instanceof Error ? error.message : 'Winning Products stage failed.',
    });
    return NextResponse.json({ error: failed.error, run: publicRun(failed, configured) }, { status: 500 });
  }
}
