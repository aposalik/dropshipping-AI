'use client';

import { useCallback, useEffect, useState } from 'react';

type Mode = 'RECOMMENDATION_ONLY' | 'SHADOW';
type Profile = 'CONSERVATIVE' | 'NORMAL' | 'AGGRESSIVE';
interface PolicyConfig {
  schema: 'SELLORA_OPTIMIZER_POLICY_V1'; mode: Mode; killSwitchEngaged: boolean;
  autoAlertsEnabled: boolean; autoReplacementBriefsEnabled: boolean; approvedAutoPauseEnabled: boolean;
  accountSpendCap: number | null; productSpendCap: number | null; capCurrency: string | null;
  scalingProfile: Profile; maximumEvidenceAgeHours: number; minimumConfirmedLoserDistinctDays: number;
  minimumExactShopifyOrders: number; backgroundSchedulerEnabled: false;
  automaticBudgetMutationAllowed: false; automaticMetaMutationAllowed: false;
}
interface Policy { accountId: string; version: number; config: PolicyConfig; digest: string; createdAt: string }
interface Decision {
  id: string; kind: string; campaignId: string; campaignName: string; eligible: boolean; blockers: string[]; rationale: string;
  localOnly: boolean; externalWrite: false; requiresHumanApproval: boolean; requiresFreshPhase8Review: boolean;
  proposal: null | { profile: Profile; proposedPercent: number; allowedRangePercent: [number, number]; currentDailyBudget: number | null; proposedDailyBudget: number | null; boundary: string };
  artifact: null | { type: string; title: string; lines: string[]; todos: string[]; boundary: string };
}
interface Evaluation {
  evaluatedAt: string; snapshotDigest: string; accountSpend: number; accountSpendComplete: boolean; decisions: Decision[]; globalBlockers: string[];
  summary: Record<string, number>; externalWrites: false; schedulerStarted: false; budgetMutationAttempted: false; metaMutationAttempted: false;
}
interface QueueItem { id: string; campaignId: string; lifecycle: string; decision: Decision; executionAllowed: false; requiresFreshPhase8Review: true; createdAt: string }
interface ArtifactItem { id: string; campaignId: string; type: string; artifact: { title?: string; lines?: string[]; todos?: string[]; boundary?: string } | null; createdAt: string }
interface AuditItem { id: number; eventType: string; policyVersion: number | null; detail: Record<string, unknown>; createdAt: string }

function numberOrNull(value: string): number | null { const number = Number(value); return value.trim() && Number.isFinite(number) ? number : null; }
function pretty(value: string) { return value.replaceAll('_', ' '); }

export default function AutoOptimizerCenter({ datePreset }: { datePreset: 'today' | 'last_7d' | 'last_30d' }) {
  const [policy, setPolicy] = useState<Policy | null>(null);
  const [draft, setDraft] = useState<PolicyConfig | null>(null);
  const [evaluation, setEvaluation] = useState<Evaluation | null>(null);
  const [queue, setQueue] = useState<QueueItem[]>([]);
  const [artifacts, setArtifacts] = useState<ArtifactItem[]>([]);
  const [audit, setAudit] = useState<AuditItem[]>([]);
  const [busy, setBusy] = useState('');
  const [message, setMessage] = useState('');
  const load = useCallback(async () => {
    try {
      const response = await fetch(`/api/meta/auto-optimizer?view=overview&date_preset=${datePreset}`);
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Could not load optimizer');
      setPolicy(data.policy); setDraft(data.policy.config); setEvaluation(data.evaluation);
      setQueue(data.queue ?? []); setArtifacts(data.artifacts ?? []); setAudit(data.audit ?? []); setMessage('');
    } catch (error: unknown) { setMessage(error instanceof Error ? error.message : 'Could not load optimizer'); }
  }, [datePreset]);
  useEffect(() => { void Promise.resolve().then(load); }, [load]);

  async function evaluate() {
    setBusy('evaluate'); setMessage('');
    try {
      const response = await fetch('/api/meta/auto-optimizer', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'EVALUATE', requestKey: `ui-optimizer-eval-${crypto.randomUUID()}`, datePreset }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Optimizer evaluation failed');
      await load(); setMessage('Evaluation saved locally. No external write or budget mutation occurred.');
    } catch (error: unknown) { setMessage(error instanceof Error ? error.message : 'Optimizer evaluation failed'); }
    finally { setBusy(''); }
  }
  async function savePolicy() {
    if (!draft || !policy) return;
    const enablingPause = !policy.config.approvedAutoPauseEnabled && draft.approvedAutoPauseEnabled;
    const required = enablingPause ? 'ENABLE_APPROVED_AUTO_PAUSE' : 'REVIEW_OPTIMIZER_POLICY';
    const confirmation = window.prompt(`Review the complete policy. Type ${required} to save a new immutable version. Nothing will execute automatically.`);
    if (confirmation !== required) { setMessage('Policy change cancelled; exact confirmation was not supplied.'); return; }
    setBusy('policy'); setMessage('');
    try {
      const response = await fetch('/api/meta/auto-optimizer', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'UPDATE_POLICY', requestKey: `ui-optimizer-policy-${crypto.randomUUID()}`, policy: draft,
          expectedPolicyVersion: policy.version, expectedPolicyDigest: policy.digest, confirmation }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Policy update failed');
      await load(); setMessage(`Policy version ${data.policy.version} saved and audited. No scheduler was started.`);
    } catch (error: unknown) { setMessage(error instanceof Error ? error.message : 'Policy update failed'); }
    finally { setBusy(''); }
  }
  async function setKillSwitch(engaged: boolean) {
    const required = engaged ? 'ENGAGE_GLOBAL_KILL_SWITCH' : 'DISENGAGE_GLOBAL_KILL_SWITCH';
    const confirmation = window.prompt(`${engaged ? 'Engage' : 'Disengage'} the global kill switch. Type ${required}. Disengaging does not authorize Meta or budget writes.`);
    if (confirmation !== required) { setMessage('Kill-switch change cancelled.'); return; }
    setBusy('kill'); setMessage('');
    try {
      const response = await fetch('/api/meta/auto-optimizer', { method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'SET_KILL_SWITCH', requestKey: `ui-optimizer-kill-${crypto.randomUUID()}`, engaged,
          expectedPolicyVersion: policy?.version, expectedPolicyDigest: policy?.digest, confirmation }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Kill-switch update failed');
      await load(); setMessage(`Kill switch ${engaged ? 'engaged' : 'disengaged'} and audited.`);
    } catch (error: unknown) { setMessage(error instanceof Error ? error.message : 'Kill-switch update failed'); }
    finally { setBusy(''); }
  }

  const engaged = policy?.config.killSwitchEngaged ?? true;
  return <section style={{ marginBottom: 20, border: `1px solid ${engaged ? 'var(--danger)' : 'var(--warning)'}`, borderRadius: 12, background: 'var(--surface)', overflow: 'hidden' }}>
    <header style={{ padding: '14px 18px', background: engaged ? 'rgba(248,113,113,.07)' : 'rgba(251,191,36,.07)', display: 'flex', justifyContent: 'space-between', gap: 12, flexWrap: 'wrap' }}>
      <div>
        <div style={{ display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <strong style={{ fontSize: 14 }}>Controlled Auto-Optimizer</strong>
          <span style={{ color: engaged ? 'var(--danger)' : 'var(--warning)', fontSize: 10, fontWeight: 800 }}>{engaged ? 'GLOBAL KILL SWITCH ENGAGED' : 'KILL SWITCH OFF · SHADOW ONLY'}</span>
          <span style={{ color: 'var(--text-muted)', fontSize: 10, fontWeight: 800 }}>{policy?.config.mode.replaceAll('_', ' ') ?? 'FAIL CLOSED'}</span>
        </div>
        <div style={{ color: 'var(--text-muted)', fontSize: 10, marginTop: 4 }}>Default is recommendation-only. No scheduler, live Meta mutation, auto-scale, budget change, ad creation, or publishing exists in this phase.</div>
      </div>
      <div style={{ display: 'flex', gap: 7 }}>
        <button className="s-btn s-btn-secondary s-btn-sm" disabled={!policy || !!busy} onClick={() => void setKillSwitch(!engaged)}>{engaged ? 'Review disengage' : 'Engage kill switch'}</button>
        <button className="s-btn s-btn-accent-outline s-btn-sm" disabled={!!busy} onClick={() => void evaluate()}>{busy === 'evaluate' ? 'Evaluating…' : 'Evaluate locally'}</button>
      </div>
    </header>
    <div style={{ borderTop: '1px solid var(--border)', padding: 14 }}>
      {message && <div style={{ marginBottom: 10, color: /failed|error|cancel/i.test(message) ? 'var(--danger)' : 'var(--text-muted)', fontSize: 11 }}>{message}</div>}
      {draft && policy && <>
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
          <label style={{ fontSize: 10, color: 'var(--text-muted)' }}>Mode<select className="s-input w-full" value={draft.mode} onChange={event => setDraft({ ...draft, mode: event.target.value as Mode })}><option value="RECOMMENDATION_ONLY">Recommendation only</option><option value="SHADOW">Shadow</option></select></label>
          <label style={{ fontSize: 10, color: 'var(--text-muted)' }}>Scaling proposal profile<select className="s-input w-full" value={draft.scalingProfile} onChange={event => setDraft({ ...draft, scalingProfile: event.target.value as Profile })}><option>CONSERVATIVE</option><option>NORMAL</option><option>AGGRESSIVE</option></select></label>
          <label style={{ fontSize: 10, color: 'var(--text-muted)' }}>Account spend cap (selected period)<input className="s-input w-full" inputMode="decimal" value={draft.accountSpendCap ?? ''} onChange={event => setDraft({ ...draft, accountSpendCap: numberOrNull(event.target.value) })} placeholder="required for pause queue" /></label>
          <label style={{ fontSize: 10, color: 'var(--text-muted)' }}>Product spend cap (aggregated period)<input className="s-input w-full" inputMode="decimal" value={draft.productSpendCap ?? ''} onChange={event => setDraft({ ...draft, productSpendCap: numberOrNull(event.target.value) })} placeholder="required for pause queue" /></label>
          <label style={{ fontSize: 10, color: 'var(--text-muted)' }}>Cap currency<input className="s-input w-full" maxLength={3} value={draft.capCurrency ?? ''} onChange={event => setDraft({ ...draft, capCurrency: event.target.value.trim() ? event.target.value.toUpperCase() : null })} placeholder="USD" /></label>
          <div style={{ border: '1px solid var(--border)', borderRadius: 7, padding: 8, fontSize: 10 }}><strong>Immutable safety</strong><div style={{ color: 'var(--text-muted)', marginTop: 3 }}>Scheduler OFF · budget mutation OFF · automatic Meta mutation OFF</div></div>
        </div>
        <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap', marginTop: 10, fontSize: 11 }}>
          <label><input type="checkbox" checked={draft.autoAlertsEnabled} onChange={event => setDraft({ ...draft, autoAlertsEnabled: event.target.checked })} /> Local auto-alerts</label>
          <label><input type="checkbox" checked={draft.autoReplacementBriefsEnabled} onChange={event => setDraft({ ...draft, autoReplacementBriefsEnabled: event.target.checked })} /> Local replacement briefs</label>
          <label style={{ color: draft.approvedAutoPauseEnabled ? 'var(--warning)' : undefined }}><input type="checkbox" checked={draft.approvedAutoPauseEnabled} onChange={event => setDraft({ ...draft, approvedAutoPauseEnabled: event.target.checked })} /> Approved pause candidate queue (shadow only)</label>
          <button className="s-btn s-btn-primary s-btn-xs" disabled={!!busy} onClick={() => void savePolicy()}>{busy === 'policy' ? 'Saving…' : 'Review & save policy version'}</button>
          <button className="s-btn s-btn-ghost s-btn-xs" onClick={() => setDraft(policy.config)}>Reset draft</button>
        </div>
        <div style={{ marginTop: 7, color: 'var(--text-muted)', fontSize: 10 }}>Policy v{policy.version} · max evidence age {policy.config.maximumEvidenceAgeHours}h · confirmed loser ≥{policy.config.minimumExactShopifyOrders} exact orders across ≥{policy.config.minimumConfirmedLoserDistinctDays} distinct days. A queued pause still requires a fresh Phase 8-style human review.</div>
      </>}

      <div style={{ display: 'grid', gridTemplateColumns: 'minmax(0,1.15fr) minmax(260px,.85fr)', gap: 12, marginTop: 14 }}>
        <div><strong style={{ fontSize: 11 }}>LATEST EVALUATION / BLOCKERS</strong>
          {!evaluation && <div style={{ marginTop: 7, color: 'var(--text-muted)', fontSize: 11 }}>No Phase 9 evaluation yet.</div>}
          {evaluation && <div style={{ marginTop: 7 }}>
            <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{new Date(evaluation.evaluatedAt).toLocaleString()} · spend {evaluation.accountSpendComplete ? evaluation.accountSpend.toFixed(2) : 'INCOMPLETE'} · digest {evaluation.snapshotDigest.slice(0, 12)}… · no external writes</div>
            {evaluation.globalBlockers.length > 0 && <div style={{ color: 'var(--warning)', fontSize: 10, marginTop: 4 }}>{evaluation.globalBlockers.join(' · ')}</div>}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 7 }}>{evaluation.decisions.map(decision => <article key={decision.id} style={{ border: '1px solid var(--border)', borderRadius: 7, padding: 8, fontSize: 10 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><strong>{decision.campaignName} · {pretty(decision.kind)}</strong><span style={{ color: decision.eligible ? 'var(--success)' : 'var(--text-muted)' }}>{decision.eligible ? 'ELIGIBLE LOCAL/PROPOSAL' : 'BLOCKED'}</span></div>
              <div style={{ marginTop: 3 }}>{decision.rationale}</div>
              {decision.blockers.length > 0 && <div style={{ color: 'var(--danger)', marginTop: 3 }}>{decision.blockers.slice(0, 4).join(' · ')}</div>}
              {decision.proposal && <div style={{ color: 'var(--warning)', marginTop: 3 }}>{decision.proposal.profile} · +{decision.proposal.proposedPercent}% ({decision.proposal.allowedRangePercent.join('–')}%) · {decision.proposal.boundary} · HUMAN APPROVAL REQUIRED</div>}
              {decision.requiresFreshPhase8Review && <div style={{ marginTop: 3, color: 'var(--warning)' }}>Fresh narrow human review required; no past confirmation is reused.</div>}
            </article>)}</div>
          </div>}
        </div>
        <div><strong style={{ fontSize: 11 }}>SHADOW QUEUE</strong><div style={{ marginTop: 7, display: 'flex', flexDirection: 'column', gap: 6 }}>
          {queue.map(item => <article key={item.id} style={{ border: '1px solid var(--warning)', borderRadius: 7, padding: 8, fontSize: 10 }}><strong>{item.decision?.campaignName ?? item.campaignId}</strong><div>{pretty(item.lifecycle)} · EXECUTION DISALLOWED</div><div style={{ color: 'var(--text-muted)' }}>Fresh Phase 8 review required · {new Date(item.createdAt).toLocaleString()}</div></article>)}
          {queue.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>No pause candidate queued. This is not autonomous protection while disabled.</div>}
        </div></div>
      </div>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginTop: 12 }}>
        <div><strong style={{ fontSize: 11 }}>LOCAL ARTIFACTS</strong><div style={{ marginTop: 6, maxHeight: 170, overflowY: 'auto', fontSize: 10 }}>{artifacts.map(item => <div key={item.id} style={{ borderTop: '1px solid var(--border)', padding: '6px 0' }}><strong>{item.type} · {item.artifact?.title}</strong><div>{item.artifact?.boundary}</div></div>)}{artifacts.length === 0 && <span style={{ color: 'var(--text-muted)' }}>No idempotent local artifacts.</span>}</div></div>
        <div><strong style={{ fontSize: 11 }}>AUDIT / ACTIVITY</strong><div style={{ marginTop: 6, maxHeight: 170, overflowY: 'auto', fontSize: 10 }}>{audit.map(item => <div key={item.id} style={{ borderTop: '1px solid var(--border)', padding: '6px 0' }}><strong>{pretty(item.eventType)}</strong> · policy v{item.policyVersion ?? '—'}<div style={{ color: 'var(--text-muted)' }}>{new Date(item.createdAt).toLocaleString()}</div></div>)}{audit.length === 0 && <span style={{ color: 'var(--text-muted)' }}>Default fail-closed policy initialized; no changes logged yet.</span>}</div></div>
      </div>
    </div>
  </section>;
}
