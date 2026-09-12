'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import SafeActionModal, { type ConfirmedSafeActionRequest, type SafeActionTarget } from './SafeActionModal';

type DatePreset = 'today' | 'last_7d' | 'last_30d';
type State = 'NOT_ENOUGH_DATA' | 'WATCH' | 'LIKELY_LOSER' | 'CONFIRMED_LOSER' | 'POTENTIAL_WINNER' | 'CONFIRMED_WINNER';
type Priority = 'CRITICAL' | 'HIGH' | 'MEDIUM' | 'LOW';
type ActionKind = 'FIX_TRACKING' | 'COMPLETE_ECONOMICS' | 'COMPLETE_CREATIVE_LABELS' | 'COLLECT_DATA' | 'REVIEW_CREATIVE' | 'FIX_SITE_HANDOFF' | 'IMPROVE_OFFER' | 'FIX_CHECKOUT' | 'REVIEW_PAUSE_CANDIDATE' | 'MONITOR_POTENTIAL_WINNER' | 'REQUEST_SCALE_APPROVAL';
interface Evidence { key: string; label: string; value: string | number | boolean | null; source: string; supports: string }
interface Action { id: string; campaignId: string; campaignName: string; kind: ActionKind; priority: Priority; primary: boolean; why: string; evidence: Evidence[]; expectedHumanDecision: string; requiresApproval: boolean }
interface CampaignRecommendation {
  campaignId: string; campaignName: string; state: State; confidence: { level: string; evidenceScore: number };
  sampleSufficiency: { sufficient: boolean; purchases: number; required: number; basis: string };
  reasons: string[]; blockers: string[]; recommendedActions: Action[]; priority: Priority; evaluatedAt: string;
  period: { preset: DatePreset; start: string; end: string }; freshness: { hours: number; stale: boolean; sourceCollectedAt: string };
  safeToScale: boolean;
}
interface Evaluation {
  account: { state: State; campaignCounts: Record<State, number>; campaignTotal: number; evaluatedAt: string };
  campaigns: CampaignRecommendation[]; dailyActions: Action[]; evaluatedAt: string;
}
const STATES: State[] = ['NOT_ENOUGH_DATA', 'WATCH', 'LIKELY_LOSER', 'CONFIRMED_LOSER', 'POTENTIAL_WINNER', 'CONFIRMED_WINNER'];
const PRIORITIES: Priority[] = ['CRITICAL', 'HIGH', 'MEDIUM', 'LOW'];
const ACTIONS: ActionKind[] = ['FIX_TRACKING', 'COMPLETE_ECONOMICS', 'COMPLETE_CREATIVE_LABELS', 'COLLECT_DATA', 'REVIEW_CREATIVE', 'FIX_SITE_HANDOFF', 'IMPROVE_OFFER', 'FIX_CHECKOUT', 'REVIEW_PAUSE_CANDIDATE', 'MONITOR_POTENTIAL_WINNER', 'REQUEST_SCALE_APPROVAL'];
function stateStyle(state: State) {
  if (state === 'CONFIRMED_LOSER' || state === 'LIKELY_LOSER') return { color: 'var(--danger)', bg: 'rgba(248,113,113,.08)' };
  if (state === 'CONFIRMED_WINNER' || state === 'POTENTIAL_WINNER') return { color: 'var(--success)', bg: 'rgba(52,211,153,.08)' };
  if (state === 'WATCH') return { color: 'var(--warning)', bg: 'rgba(251,191,36,.08)' };
  return { color: 'var(--text-muted)', bg: 'var(--surface-2)' };
}
function pretty(value: string) { return value.replaceAll('_', ' '); }

export default function RecommendationCenter({ datePreset, onActionRecorded, onMetaActionConfirmed }: {
  datePreset: DatePreset;
  onActionRecorded?: () => void;
  onMetaActionConfirmed?: (request: ConfirmedSafeActionRequest) => void;
}) {
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [evaluating, setEvaluating] = useState(false);
  const [error, setError] = useState('');
  const [stateFilter, setStateFilter] = useState<'ALL' | State>('ALL');
  const [priorityFilter, setPriorityFilter] = useState<'ALL' | Priority>('ALL');
  const [actionFilter, setActionFilter] = useState<'ALL' | ActionKind>('ALL');
  const [safeActionTarget, setSafeActionTarget] = useState<SafeActionTarget | null>(null);
  const [actionBusy, setActionBusy] = useState<Record<string, boolean>>({});
  const [actionResult, setActionResult] = useState<Record<string, string>>({});
  const [resolvedRecommendations, setResolvedRecommendations] = useState<Set<string>>(new Set());
  const load = useCallback(async () => {
    try {
      const [response, resolutionResponse] = await Promise.all([
        fetch(`/api/meta/recommendations?date_preset=${datePreset}&limit=30`),
        fetch('/api/meta/safe-actions?view=resolutions'),
      ]);
      const [data, resolutionData] = await Promise.all([response.json(), resolutionResponse.json()]);
      if (response.ok) { setEvaluation(data.current ?? null); setError(''); }
      if (resolutionResponse.ok) {
        const rows = (resolutionData.resolutions?.recommendations ?? []) as Array<Record<string, unknown>>;
        setResolvedRecommendations(new Set(rows.map(row => `${String(row.recommendation_id)}|${String(row.recommendation_evaluated_at)}`)));
      }
    } catch { /* The campaign load surface reports general network failures. */ }
  }, [datePreset]);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);
  function resolutionKey(item: Action): string | null {
    const evaluatedAt = evaluation?.campaigns.find(campaign => campaign.campaignId === item.campaignId)?.evaluatedAt;
    return evaluatedAt ? `${item.id}|${evaluatedAt}` : null;
  }
  function isResolved(item: Action): boolean {
    const key = resolutionKey(item);
    return key ? resolvedRecommendations.has(key) : false;
  }
  async function resolveRecommendation(item: Action) {
    const note = window.prompt('Resolution note (required):', 'Reviewed and resolved by a human in Sellora.');
    if (!note?.trim()) return;
    setActionBusy(current => ({ ...current, [item.id]: true }));
    try {
      const response = await fetch('/api/meta/safe-actions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'RESOLVE_RECOMMENDATION', requestKey: `ui-rec-resolve-${crypto.randomUUID()}`,
          recommendationId: item.id, datePreset, resolutionStatus: 'RESOLVED', note: note.trim() }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Recommendation resolution failed');
      setActionResult(current => ({ ...current, [item.id]: data.noChange ? 'Already resolved · NO CHANGE logged' : 'Resolution logged' }));
      const key = resolutionKey(item);
      if (key) setResolvedRecommendations(current => new Set(current).add(key));
      onActionRecorded?.();
    } catch (caught: unknown) { setActionResult(current => ({ ...current, [item.id]: caught instanceof Error ? caught.message : 'Resolution failed' })); }
    finally { setActionBusy(current => ({ ...current, [item.id]: false })); }
  }
  async function generateBrief(item: Action) {
    setActionBusy(current => ({ ...current, [item.id]: true }));
    try {
      const response = await fetch('/api/meta/safe-actions', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'GENERATE_REPLACEMENT_CREATIVE_BRIEF', requestKey: `ui-brief-${crypto.randomUUID()}`,
          recommendationId: item.id, datePreset }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Creative brief generation failed');
      setActionResult(current => ({ ...current, [item.id]: `${data.created ? 'Draft brief generated' : 'Existing draft returned'} · NO AD CREATED/PUBLISHED` }));
      onActionRecorded?.();
    } catch (caught: unknown) { setActionResult(current => ({ ...current, [item.id]: caught instanceof Error ? caught.message : 'Brief generation failed' })); }
    finally { setActionBusy(current => ({ ...current, [item.id]: false })); }
  }
  async function evaluate() {
    setEvaluating(true); setError('');
    try {
      const response = await fetch(`/api/meta/recommendations?date_preset=${datePreset}`, { method: 'POST' });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Recommendation evaluation failed');
      setEvaluation(data.evaluation ?? null);
    } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Recommendation evaluation failed'); }
    finally { setEvaluating(false); }
  }
  const actions = useMemo(() => (evaluation?.dailyActions ?? []).filter(item =>
    (stateFilter === 'ALL' || evaluation?.campaigns.find(campaign => campaign.campaignId === item.campaignId)?.state === stateFilter)
    && (priorityFilter === 'ALL' || item.priority === priorityFilter)
    && (actionFilter === 'ALL' || item.kind === actionFilter)), [evaluation, stateFilter, priorityFilter, actionFilter]);
  const style = stateStyle(evaluation?.account.state ?? 'NOT_ENOUGH_DATA');
  return <section style={{ marginBottom: 20, border: `1px solid ${style.color}`, borderRadius: 12, overflow: 'hidden', background: 'var(--surface)' }}>
    <header style={{ padding: '14px 18px', display: 'flex', justifyContent: 'space-between', gap: 12, background: style.bg }}>
      <div>
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 14 }}>Daily Confidence + Recommendations</strong>
          <span style={{ color: style.color, fontSize: 10, fontWeight: 800 }}>{pretty(evaluation?.account.state ?? 'NOT_ENOUGH_DATA')}</span>
          <span style={{ color: 'var(--warning)', fontSize: 10, fontWeight: 800 }}>RECOMMENDATION ONLY · NOTHING EXECUTED</span>
        </div>
        <div style={{ color: 'var(--text-muted)', fontSize: 11, marginTop: 4 }}>
          {evaluation ? `${evaluation.account.campaignTotal} campaigns · evaluated ${new Date(evaluation.evaluatedAt).toLocaleString()}` : 'No daily recommendation snapshot yet.'}
        </div>
      </div>
      <button className="s-btn s-btn-accent-outline s-btn-sm" disabled={evaluating} onClick={() => void evaluate()}>{evaluating ? 'Evaluating...' : evaluation ? 'Refresh Recommendations' : 'Evaluate Recommendations'}</button>
    </header>
    <div style={{ padding: '14px 18px', borderTop: '1px solid var(--border)' }}>
      {error && <div style={{ color: 'var(--danger)', fontSize: 11, marginBottom: 8 }}>{error}</div>}
      {evaluation && evaluation.account.campaignTotal === 0 && <div className="s-empty"><div className="s-empty-title">No campaign evidence</div><div className="s-empty-desc">The account has zero campaigns in this period. The action list is empty and no recommendation was fabricated.</div></div>}
      {evaluation && evaluation.account.campaignTotal > 0 && <>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(6, minmax(100px, 1fr))', gap: 7 }}>
          {STATES.map(state => <div key={state} style={{ padding: 8, border: '1px solid var(--border)', borderRadius: 8, background: stateStyle(state).bg }}><div style={{ color: stateStyle(state).color, fontSize: 9, fontWeight: 800 }}>{pretty(state)}</div><strong>{evaluation.account.campaignCounts[state] ?? 0}</strong></div>)}
        </div>
        <div style={{ display: 'flex', gap: 8, marginTop: 12 }}>
          <select className="s-input" aria-label="Filter recommendation state" value={stateFilter} onChange={event => setStateFilter(event.target.value as typeof stateFilter)}><option value="ALL">All states</option>{STATES.map(state => <option key={state}>{state}</option>)}</select>
          <select className="s-input" aria-label="Filter recommendation priority" value={priorityFilter} onChange={event => setPriorityFilter(event.target.value as typeof priorityFilter)}><option value="ALL">All priorities</option>{PRIORITIES.map(priority => <option key={priority}>{priority}</option>)}</select>
          <select className="s-input" aria-label="Filter recommendation action" value={actionFilter} onChange={event => setActionFilter(event.target.value as typeof actionFilter)}><option value="ALL">All actions</option>{ACTIONS.map(kind => <option key={kind}>{kind}</option>)}</select>
        </div>
        <div style={{ marginTop: 12 }}><strong style={{ fontSize: 12 }}>Prioritized daily action list</strong>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 7, marginTop: 7 }}>
            {actions.map(item => <article key={item.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8, flexWrap: 'wrap' }}><strong style={{ fontSize: 12 }}>{item.campaignName} · {pretty(item.kind)}</strong><span style={{ fontSize: 10, color: item.priority === 'CRITICAL' || item.priority === 'HIGH' ? 'var(--danger)' : 'var(--text-muted)' }}>{item.priority}{item.requiresApproval ? ' · APPROVAL REQUIRED' : ''}</span></div>
              <div style={{ fontSize: 11, marginTop: 4 }}><strong>Why:</strong> {item.why}</div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 3 }}><strong>Human decision:</strong> {item.expectedHumanDecision}</div>
              <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 3 }}><strong>Evidence:</strong> {item.evidence.slice(0, 4).map(entry => `${entry.source} ${entry.label}: ${String(entry.value)}`).join(' · ')}</div>
              <div style={{ display: 'flex', gap: 6, marginTop: 8, flexWrap: 'wrap' }}>
                {item.kind === 'REVIEW_PAUSE_CANDIDATE' && <button className="s-btn s-btn-danger s-btn-xs" disabled={actionBusy[item.id]} onClick={() => setSafeActionTarget({ action: 'PAUSE_META_OBJECT', objectType: 'campaign', objectId: item.campaignId, datePreset, recommendationId: item.id, evidenceHref: '/ad-manager#recommendations' })}>Review pause</button>}
                <button className="s-btn s-btn-secondary s-btn-xs" disabled={actionBusy[item.id] || isResolved(item)} onClick={() => void resolveRecommendation(item)}>{isResolved(item) ? 'Resolved' : 'Resolve recommendation'}</button>
                {['REVIEW_CREATIVE', 'REVIEW_PAUSE_CANDIDATE', 'COMPLETE_CREATIVE_LABELS'].includes(item.kind) && <button className="s-btn s-btn-accent-outline s-btn-xs" disabled={actionBusy[item.id]} onClick={() => void generateBrief(item)}>Generate replacement brief</button>}
                {actionBusy[item.id] && <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>Working…</span>}
              </div>
              {actionResult[item.id] && <div style={{ marginTop: 5, fontSize: 10, color: actionResult[item.id].includes('failed') ? 'var(--danger)' : 'var(--success)' }}>{actionResult[item.id]}</div>}
            </article>)}
            {actions.length === 0 && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>No actions match these filters.</div>}
          </div>
        </div>
        <div style={{ marginTop: 12 }}><strong style={{ fontSize: 12 }}>Campaign confidence</strong><div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(260px, 1fr))', gap: 8, marginTop: 7 }}>
          {evaluation.campaigns.map(campaign => { const cardStyle = stateStyle(campaign.state); return <article key={campaign.campaignId} style={{ border: `1px solid ${cardStyle.color}`, borderRadius: 8, padding: 10, background: cardStyle.bg }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><strong style={{ fontSize: 11 }}>{campaign.campaignName}</strong><span style={{ color: cardStyle.color, fontSize: 9, fontWeight: 800 }}>{pretty(campaign.state)}</span></div>
            <div style={{ marginTop: 4, fontSize: 10 }}>Confidence {campaign.confidence.level} · evidence {campaign.confidence.evidenceScore}/100 · sample {campaign.sampleSufficiency.purchases}/{campaign.sampleSufficiency.required}</div>
            <div style={{ marginTop: 4, fontSize: 10 }}>{campaign.reasons[0]}</div>
            {campaign.blockers.length > 0 && <div style={{ marginTop: 4, color: 'var(--danger)', fontSize: 10 }}><strong>Blocker:</strong> {campaign.blockers[0]}</div>}
            <div style={{ marginTop: 4, color: 'var(--text-muted)', fontSize: 10 }}>{campaign.period.start} → {campaign.period.end} · source age {campaign.freshness.hours.toFixed(1)}h{campaign.freshness.stale ? ' · STALE' : ''}</div>
          </article>; })}
        </div></div>
      </>}
      {!evaluation && !error && <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>Evaluate after Phase 2–5 evidence is available. Recommendations never execute themselves; only a separate human Safe Action request can mutate status.</div>}
    </div>
    {safeActionTarget && <SafeActionModal target={safeActionTarget} onClose={() => { setSafeActionTarget(null); onActionRecorded?.(); }} onConfirmedSuccess={request => { onActionRecorded?.(); onMetaActionConfirmed?.(request); void load(); }} />}
  </section>;
}
