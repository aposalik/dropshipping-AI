import { TrendTrackClient } from './client';
import {
  dedupeAndScoreAds, mergeCandidateValidationAds, rescoreWithShop, rescoreWithSupplier,
} from './scoring';
import type { SemanticResearchAssistant } from './semantic';
import type { SupplierMatch } from '@/lib/supplier-match';
import {
  buildAdScanRequest,
  buildProductValidationRequest,
  endpointCreditReservation,
  expandNiche,
  hasCreditReservation,
  keywordsFromLanes,
  nextCursorStage,
  requestFingerprint,
  shouldCachePaidResponse,
  validationCount,
} from './workflow';
import {
  readRequestCache,
  replaceWinningCandidates,
  updateWinningCandidate,
  updateWinningRun,
  settleCreditLedger,
  writeRequestCache,
} from './store';
import type { SemanticResearchState, WinningCandidate, WinningRun, WinningStage } from './types';

type JsonRecord = Record<string, unknown>;

function object(value: unknown): JsonRecord {
  return value != null && typeof value === 'object' && !Array.isArray(value)
    ? value as JsonRecord
    : {};
}
function arrayData(payload: unknown): unknown[] {
  const root = object(payload);
  if (Array.isArray(root.data)) return root.data;
  const nested = object(root.data);
  if (Array.isArray(nested.items)) return nested.items;
  if (Array.isArray(root.items)) return root.items;
  return [];
}
function objectData(payload: unknown): JsonRecord {
  const root = object(payload);
  return object(root.data && !Array.isArray(root.data) ? root.data : root);
}
function valueNumber(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) ? n : 0;
}
function valueText(value: unknown): string { return typeof value === 'string' ? value : ''; }

interface PaidOutcome {
  payload: unknown;
  actualCredits: number;
  balance: number | null;
  cacheHit: boolean;
  error: string | null;
}

export interface WinningRunDependencies {
  semanticAssistant?: SemanticResearchAssistant | null;
  supplierMatch?: ((candidate: WinningCandidate) => Promise<SupplierMatch | null>) | null;
}

/** One atomic TrendTrack request with durable settlement. Cache is checked
 * before credit reservation because a hit costs zero. For a miss, conservative
 * endpoint-specific headroom is required before the request starts. */
async function paid(
  run: WinningRun,
  client: TrendTrackClient,
  endpoint: string,
  method: 'GET' | 'POST',
  body?: unknown,
): Promise<PaidOutcome> {
  const fingerprint = requestFingerprint(method, endpoint, body ?? null);
  const cached = await readRequestCache(fingerprint);
  if (cached != null) {
    await settleCreditLedger({
      runId: run.id, userId: run.userId, stage: run.stage, stageCursor: run.stageCursor, endpoint,
      beforeBalance: run.currentBalance, afterBalance: run.currentBalance, actualDelta: 0,
      cacheHit: true, success: true, requestId: null, error: null,
    });
    return { payload: cached, actualCredits: 0, balance: run.currentBalance, cacheHit: true, error: null };
  }

  const reservation = endpointCreditReservation(endpoint, method, body);
  const remaining = Math.max(0, run.creditCap - run.actualCredits);
  if (!hasCreditReservation(run, reservation)) {
    return {
      payload: null,
      actualCredits: 0,
      balance: run.currentBalance,
      cacheHit: false,
      error: `Credit safety pause: this request reserves ${reservation} credits, but only ${remaining} remain under the selected cap.`,
    };
  }

  const result = await client.meteredRequest(endpoint, { method, body });
  await settleCreditLedger({
    runId: run.id, userId: run.userId, stage: run.stage, stageCursor: run.stageCursor, endpoint,
    beforeBalance: result.before.totalRemaining, afterBalance: result.after.totalRemaining,
    actualDelta: result.actualCredits, cacheHit: false, success: result.ok,
    requestId: result.requestId, error: result.error,
  });
  if (result.ok && shouldCachePaidResponse(result.data)) {
    try { await writeRequestCache(fingerprint, endpoint, result.data); }
    catch { /* Settlement is durable; a cache write must not hide actual usage. */ }
  }
  return {
    payload: result.data,
    actualCredits: result.actualCredits,
    balance: result.after.totalRemaining,
    cacheHit: false,
    error: result.error,
  };
}

function statusAfterPaid(run: WinningRun, delta: number, nextStage: WinningStage): 'pending' | 'paused' {
  if (nextStage === 'complete') return 'pending';
  return run.actualCredits + delta >= run.creditCap ? 'paused' : 'pending';
}

function isCreditPause(error: string): boolean {
  return error === 'Credit cap reached.' || error.startsWith('Credit safety pause:');
}

function excludesCandidate(candidate: WinningCandidate, exclusions: string[]): boolean {
  const haystack = `${candidate.name} ${candidate.evidence.join(' ')}`.toLowerCase();
  return exclusions.some(term => haystack.includes(term.toLowerCase()));
}

function mergeValidation(candidate: WinningCandidate, payload: unknown): WinningCandidate {
  const detail = objectData(payload);
  const content = object(detail.content);
  const metrics = object(detail.metrics);
  const targetCustomer = valueText(detail.targetCustomer) || valueText(content.targetCustomer);
  const problem = valueText(detail.problem) || valueText(content.problem);
  const angle = valueText(detail.angle) || valueText(content.angle);
  const hook = valueText(detail.hook) || valueText(content.hook);
  const price = valueText(detail.price) || valueText(content.price);
  const offer = valueText(detail.offer) || valueText(content.offer);
  const evidence = [...candidate.evidence];
  const reachDelta = valueNumber(metrics.reachDelta7d);
  if (reachDelta > 0 && !evidence.some(item => item.includes('7-day reach'))) {
    evidence.push(`${reachDelta.toLocaleString('en-US')} 7-day reach growth`);
  }
  return {
    ...candidate,
    targetCustomer: targetCustomer || candidate.targetCustomer,
    problem: problem || candidate.problem,
    angle: angle || candidate.angle,
    hook: hook || candidate.hook,
    price: price || candidate.price,
    offer: offer || candidate.offer,
    validation: detail,
    evidence,
  };
}

function mergeShop(candidate: WinningCandidate, payload: unknown): WinningCandidate {
  const row = arrayData(payload)[0] ?? objectData(payload);
  const shop = object(row);
  const profile = object(shop.profile);
  const traffic = object(shop.traffic);
  const advertising = object(shop.advertising);
  const catalog = object(shop.catalog);
  return rescoreWithShop({
    ...candidate,
    shop: {
      id: valueText(shop.id) || null,
      domain: valueText(shop.domain) || candidate.domain,
      monthlyVisits: Math.max(0, valueNumber(traffic.monthlyVisits)),
      growth30d: valueNumber(traffic.growth30d),
      activeAds: Math.max(0, valueNumber(advertising.activeAds)),
      productsCount: Math.max(0, valueNumber(catalog.productsCount)),
      countryCode: valueText(profile.countryCode) || null,
      raw: row,
    },
  });
}

export async function advanceWinningRun(
  run: WinningRun,
  client: TrendTrackClient,
  dependencies: WinningRunDependencies = {},
): Promise<WinningRun> {
  if (run.status === 'completed') return run;

  if (run.stage === 'expand') {
    const expanded = expandNiche(run.niche);
    let lanes = expanded.lanes;
    let semantic: SemanticResearchState = {
      ...run.semantic,
      planning: 'fallback',
      model: dependencies.semanticAssistant?.model ?? null,
      note: dependencies.semanticAssistant
        ? 'GPT planning unavailable; deterministic discovery plan used.'
        : 'No OpenAI semantic assistant configured; deterministic discovery plan used.',
    };
    if (dependencies.semanticAssistant) {
      try {
        lanes = await dependencies.semanticAssistant.plan(run.niche, expanded.lanes);
        semantic = { ...semantic, planning: 'available', note: 'GPT-assisted discovery plan applied.' };
      } catch { /* deterministic plan remains the durable fallback */ }
    }
    return updateWinningRun(run.id, run.userId, {
      stage: 'scan', stageCursor: 0, status: 'pending',
      keywords: keywordsFromLanes(lanes),
      exclusions: expanded.exclusions, semantic, error: null,
    });
  }

  if (run.stage === 'scan') {
    let request = buildAdScanRequest(run);
    let outcome = await paid(run, client, '/v1/ads/query', 'POST', request);
    if (outcome.error) {
      return updateWinningRun(run.id, run.userId, {
        status: isCreditPause(outcome.error) ? 'paused' : 'error',
        balance: outcome.balance, error: outcome.error,
      });
    }

    let ads = arrayData(outcome.payload);
    let actualCredits = outcome.actualCredits;
    let balance = outcome.balance;
    let persistedKeywords = run.keywords;
    let semantic: SemanticResearchState = { ...run.semantic, clustering: 'fallback' };

    // Syntactically valid model output can still be poor search input. The
    // observed failure produced full marketing sentences ("Tired of clutter?
    // Discover...") and therefore zero TrendTrack matches. Retry once with
    // the deterministic plan, carrying any measured first-call cost into the
    // second reservation instead of assuming an empty response was free.
    if (!ads.length && run.semantic.planning === 'available') {
      const deterministic = expandNiche(run.niche).keywords;
      if (JSON.stringify(deterministic) !== JSON.stringify(run.keywords)) {
        const retryRun: WinningRun = {
          ...run,
          keywords: deterministic,
          actualCredits: run.actualCredits + actualCredits,
          currentBalance: balance,
        };
        request = buildAdScanRequest(retryRun);
        outcome = await paid(retryRun, client, '/v1/ads/query', 'POST', request);
        if (outcome.error) {
          return updateWinningRun(run.id, run.userId, {
            status: isCreditPause(outcome.error) ? 'paused' : 'error',
            balance: outcome.balance,
            keywords: deterministic,
            semantic: {
              ...semantic,
              planning: 'fallback',
              note: 'GPT search terms returned no matches; deterministic fallback could not complete.',
            },
            error: outcome.error,
          });
        }
        ads = arrayData(outcome.payload);
        actualCredits += outcome.actualCredits;
        balance = outcome.balance;
        persistedKeywords = deterministic;
        semantic = {
          ...semantic,
          planning: 'fallback',
          note: 'GPT search terms returned no matches; deterministic fallback applied.',
        };
      }
    }

    let candidates = dedupeAndScoreAds(ads, { market: run.market, niche: run.niche });
    if (dependencies.semanticAssistant && candidates.length) {
      try {
        const hints = await dependencies.semanticAssistant.cluster(
          run.niche,
          candidates.flatMap(candidate => candidate.supportingAds),
        );
        if (hints.length) {
          candidates = dedupeAndScoreAds(ads, {
            market: run.market, niche: run.niche, semanticHints: hints,
          });
          semantic = {
            ...semantic,
            clustering: 'available',
            note: semantic.planning === 'fallback'
              ? `${semantic.note} GPT-assisted product identity and clustering applied.`
              : 'GPT-assisted product identity and clustering applied.',
          };
        }
      } catch { /* deterministic clustering remains the fallback */ }
    }
    await replaceWinningCandidates(run.id, candidates);
    if (ads.length === 0) {
      const triedTerms = persistedKeywords.slice(0, 8).join(', ');
      const range = run.monthEnd && run.monthEnd !== run.month
        ? `${run.month} → ${run.monthEnd}`
        : run.month;
      return updateWinningRun(run.id, run.userId, {
        status: 'error', balance,
        keywords: persistedKeywords,
        semantic,
        error: `TrendTrack returned 0 ads for niche "${run.niche}" in ${run.market} between ${range}. Tried search terms: ${triedTerms}. Suggestions: (1) widen the first-seen range to 2-3 months, (2) try a broader market like US, (3) rename the niche to something ad-copy uses (e.g. "kitchen", "cleaning", "travel", "fitness", "beauty", "pet care"). Nothing was cached; you can Resume after adjusting.`,
      });
    }
    return updateWinningRun(run.id, run.userId, {
      stage: 'score', stageCursor: 0,
      status: statusAfterPaid(run, actualCredits, 'score'),
      balance, keywords: persistedKeywords, semantic, error: null,
    });
  }

  if (run.stage === 'score') {
    const candidates = run.candidates
      .filter(candidate => !excludesCandidate(candidate, run.exclusions))
      .sort((a, b) => b.scores.total - a.scores.total || b.confidenceScore - a.confidenceScore)
      .slice(0, 20);
    await replaceWinningCandidates(run.id, candidates);
    return updateWinningRun(run.id, run.userId, {
      stage: candidates.length ? 'validate' : 'complete', stageCursor: 0,
      status: candidates.length ? 'pending' : 'completed',
      winnerKey: candidates.find(candidate => candidate.verdict !== 'REJECT')?.key ?? candidates[0]?.key ?? null,
      error: candidates.length ? null : 'No physical-product candidates survived local exclusions.',
    });
  }

  if (run.stage === 'validate') {
    const targetCount = Math.min(validationCount(run.mode), run.candidates.length);
    if (!targetCount) return updateWinningRun(run.id, run.userId, { stage: 'complete', status: 'completed', error: null });
    const candidate = run.candidates[run.stageCursor];
    const request = buildProductValidationRequest(candidate, run.month, run.monthEnd);
    const outcome = await paid(run, client, '/v1/ads/query', 'POST', request);
    if (outcome.error) return updateWinningRun(run.id, run.userId, {
      status: isCreditPause(outcome.error) ? 'paused' : 'error', balance: outcome.balance,
      error: outcome.error,
    });
    const rows = arrayData(outcome.payload);
    await updateWinningCandidate(
      run.id,
      rows.length ? mergeCandidateValidationAds(candidate, rows) : mergeValidation(candidate, outcome.payload),
    );
    const next = nextCursorStage(
      'validate', run.stageCursor, run.candidates.length, validationCount(run.mode),
    );
    return updateWinningRun(run.id, run.userId, {
      stage: next.stage, stageCursor: next.cursor,
      status: statusAfterPaid(run, outcome.actualCredits, next.stage),
      balance: outcome.balance, error: null,
    });
  }

  if (run.stage === 'shops') {
    const targetCount = Math.min(validationCount(run.mode), run.candidates.length);
    if (!targetCount) return updateWinningRun(run.id, run.userId, { stage: 'complete', status: 'completed', error: null });
    let candidate = run.candidates[run.stageCursor];
    if (dependencies.supplierMatch && !candidate.supplier) {
      try {
        const match = await dependencies.supplierMatch(candidate);
        if (match) {
          candidate = rescoreWithSupplier(candidate, match);
          await updateWinningCandidate(run.id, candidate);
        }
      } catch { /* Supplier evidence remains explicitly unknown. */ }
    }
    if (!candidate.domain) {
      const next = nextCursorStage(
        'shops', run.stageCursor, run.candidates.length, validationCount(run.mode),
      );
      const finalStage = run.mode === 'standard' && next.stage === 'deep_dive'
        ? 'complete' : next.stage;
      return updateWinningRun(run.id, run.userId, {
        stage: finalStage, stageCursor: next.cursor,
        status: finalStage === 'complete' ? 'completed' : 'pending', error: null,
      });
    }
    const params = new URLSearchParams({ search: candidate.domain, sortBy: 'growth30d', order: 'desc', limit: '1' });
    const endpoint = `/v1/shops?${params.toString()}`;
    const outcome = await paid(run, client, endpoint, 'GET');
    if (outcome.error) return updateWinningRun(run.id, run.userId, {
      status: isCreditPause(outcome.error) ? 'paused' : 'error', balance: outcome.balance,
      error: outcome.error,
    });
    await updateWinningCandidate(run.id, mergeShop(candidate, outcome.payload));
    const next = nextCursorStage(
      'shops', run.stageCursor, run.candidates.length, validationCount(run.mode),
    );
    const finalStage = run.mode === 'standard' && next.stage === 'deep_dive'
      ? 'complete' : next.stage;
    return updateWinningRun(run.id, run.userId, {
      stage: finalStage, stageCursor: next.cursor,
      status: finalStage === 'complete'
        ? 'completed' : statusAfterPaid(run, outcome.actualCredits, next.stage),
      balance: outcome.balance, error: null,
    });
  }

  if (run.stage === 'deep_dive') {
    const sorted = [...run.candidates]
      .sort((a, b) => b.scores.total - a.scores.total || b.confidenceScore - a.confidenceScore);
    await replaceWinningCandidates(run.id, sorted);
    const winner = sorted.find(candidate => candidate.verdict !== 'REJECT') ?? sorted[0];
    if (!winner) return updateWinningRun(run.id, run.userId, { stage: 'complete', status: 'completed', winnerKey: null, error: null });
    const shopId = winner.shop?.id;
    const adId = winner.supportingAds[0]?.id;
    if (!shopId && !adId) {
      return updateWinningRun(run.id, run.userId, { stage: 'complete', status: 'completed', winnerKey: winner.key, error: null });
    }
    const endpoint = shopId
      ? `/v1/shops/${encodeURIComponent(shopId)}`
      : `/v1/ads/${encodeURIComponent(adId!)}/reach-history`;
    const outcome = await paid(run, client, endpoint, 'GET');
    if (outcome.error) return updateWinningRun(run.id, run.userId, {
      status: isCreditPause(outcome.error) ? 'paused' : 'error', balance: outcome.balance,
      winnerKey: winner.key, error: outcome.error,
    });
    await updateWinningCandidate(run.id, { ...winner, deepDive: objectData(outcome.payload) });
    return updateWinningRun(run.id, run.userId, {
      stage: 'complete', stageCursor: 0, status: 'completed',
      balance: outcome.balance, winnerKey: winner.key, error: null,
    });
  }

  return updateWinningRun(run.id, run.userId, { status: 'completed', stage: 'complete', error: null });
}
