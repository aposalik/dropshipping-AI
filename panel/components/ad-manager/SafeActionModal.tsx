'use client';

import { useEffect, useRef, useState } from 'react';

type MetaAction = 'PAUSE_META_OBJECT' | 'RESUME_META_OBJECT';
type ObjectType = 'campaign' | 'adset' | 'ad';
export interface ConfirmedSafeActionRequest {
  id: string; version: number; reviewDigest: string; lifecycle: string; afterStatus: string | null;
  review: {
    action: MetaAction;
    object: { id: string; type: ObjectType; name: string; status: string; accountId: string; campaignId: string | null; adSetId: string | null };
    transition: { from: string; to: string };
    linkedRecommendationId: string | null;
    evidenceHref: string | null;
    risks: string[];
    spendEffect: 'SPEND_MAY_STOP' | 'SPEND_MAY_START';
    confirmationText: MetaAction;
    resumeContext: null | { trackingStatus: string; trackingReady: boolean; recommendationState: string | null; blockers: string[]; evaluatedAt: string | null; disclaimer: string };
  };
  error: string | null;
}
export interface SafeActionTarget {
  action: MetaAction;
  objectType: ObjectType;
  objectId: string;
  datePreset: 'today' | 'last_7d' | 'last_30d';
  recommendationId?: string;
  evidenceHref?: string;
}

export default function SafeActionModal({ target, onClose, onConfirmedSuccess }: {
  target: SafeActionTarget;
  onClose: () => void;
  onConfirmedSuccess: (request: ConfirmedSafeActionRequest) => void;
}) {
  const requestKey = useRef(`ui-${crypto.randomUUID()}`);
  const [request, setRequest] = useState<ConfirmedSafeActionRequest | null>(null);
  const [confirmation, setConfirmation] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  useEffect(() => {
    let active = true;
    void (async () => {
      try {
        const response = await fetch('/api/meta/safe-actions', {
          method: 'POST', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'PREPARE_META_ACTION', requestKey: requestKey.current,
            safeAction: target.action, objectType: target.objectType, objectId: target.objectId,
            datePreset: target.datePreset, ...(target.recommendationId ? { recommendationId: target.recommendationId } : {}),
            ...(target.evidenceHref ? { evidenceHref: target.evidenceHref } : {}) }),
        });
        const data = await response.json();
        if (!response.ok) throw new Error(data.error || 'Could not prepare safe action');
        if (active) setRequest(data.request);
      } catch (caught: unknown) { if (active) setError(caught instanceof Error ? caught.message : 'Could not prepare safe action'); }
      finally { if (active) setBusy(false); }
    })();
    return () => { active = false; };
  }, [target]);

  async function execute() {
    if (!request) return;
    setBusy(true); setError('');
    try {
      const response = await fetch('/api/meta/safe-actions', {
        method: 'PUT', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'EXECUTE', id: request.id, version: request.version,
          digest: request.reviewDigest, confirmation }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Safe action execution failed');
      setRequest(data.request);
      if (data.request.lifecycle === 'SUCCEEDED') onConfirmedSuccess(data.request as ConfirmedSafeActionRequest);
    } catch (caught: unknown) { setError(caught instanceof Error ? caught.message : 'Safe action execution failed'); }
    finally { setBusy(false); }
  }
  async function cancel() {
    if (!request || request.lifecycle !== 'PENDING_CONFIRMATION') { onClose(); return; }
    setBusy(true);
    try {
      await fetch('/api/meta/safe-actions', { method: 'PATCH', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'CANCEL', id: request.id, version: request.version, digest: request.reviewDigest }) });
    } finally { onClose(); }
  }
  const resume = target.action === 'RESUME_META_OBJECT';
  const terminal = request && request.lifecycle !== 'PENDING_CONFIRMATION';
  return <div role="dialog" aria-modal="true" aria-label="Safe Action review" style={{ position: 'fixed', inset: 0, zIndex: 1000, background: 'rgba(0,0,0,.68)', display: 'flex', justifyContent: 'flex-end' }}>
    <aside style={{ width: 'min(560px, 96vw)', height: '100%', overflowY: 'auto', background: 'var(--surface)', borderLeft: '1px solid var(--border)', padding: 22 }}>
      <div style={{ display: 'flex', justifyContent: 'space-between', gap: 12 }}><div><strong style={{ fontSize: 17 }}>Safe Action Review</strong><div style={{ fontSize: 10, color: 'var(--warning)', marginTop: 4 }}>HUMAN INITIATED ONLY · NO AUTOMATIC EXECUTION</div></div><button className="s-btn s-btn-ghost s-btn-sm" onClick={() => void cancel()}>Close</button></div>
      {busy && !request && <div style={{ marginTop: 24, color: 'var(--text-muted)' }}>Reading the exact Meta object and preparing an immutable review…</div>}
      {error && <div style={{ marginTop: 18, padding: 12, border: '1px solid var(--danger)', borderRadius: 8, color: 'var(--danger)', fontSize: 12 }}>{error}</div>}
      {request && <>
        <div style={{ marginTop: 18, padding: 14, borderRadius: 9, border: `2px solid ${resume ? 'var(--danger)' : 'var(--warning)'}`, background: resume ? 'rgba(248,113,113,.08)' : 'rgba(251,191,36,.07)' }}>
          <strong style={{ color: resume ? 'var(--danger)' : 'var(--warning)' }}>{resume ? 'SPENDING-CAPABLE RESUME' : 'DELIVERY-STOPPING PAUSE'}</strong>
          <div style={{ marginTop: 5, fontSize: 12 }}>{resume ? 'This may restart delivery and spend. Confirmation does not mean the object is safe or profitable.' : 'This may stop spend, delivery, and learning. A separate review is required to resume.'}</div>
        </div>
        <dl style={{ marginTop: 16, display: 'grid', gridTemplateColumns: '145px 1fr', gap: '8px 12px', fontSize: 12 }}>
          <dt style={{ color: 'var(--text-muted)' }}>Object</dt><dd><strong>{request.review.object.name}</strong></dd>
          <dt style={{ color: 'var(--text-muted)' }}>Type / ID</dt><dd>{request.review.object.type} · {request.review.object.id}</dd>
          <dt style={{ color: 'var(--text-muted)' }}>Configured account</dt><dd>act_{request.review.object.accountId.replace(/^act_/, '')}</dd>
          <dt style={{ color: 'var(--text-muted)' }}>Status change</dt><dd><strong>{request.review.transition.from} → {request.review.transition.to}</strong></dd>
          <dt style={{ color: 'var(--text-muted)' }}>Spend effect</dt><dd>{request.review.spendEffect.replaceAll('_', ' ')}</dd>
          <dt style={{ color: 'var(--text-muted)' }}>Recommendation</dt><dd>{request.review.linkedRecommendationId ?? 'Direct human request from Ad Manager'}{request.review.evidenceHref && <> · <a href={request.review.evidenceHref}>evidence</a></>}</dd>
          <dt style={{ color: 'var(--text-muted)' }}>Request</dt><dd>{request.id} · v{request.version}</dd>
        </dl>
        <div style={{ marginTop: 15 }}><strong style={{ fontSize: 12 }}>Risks</strong><ul style={{ margin: '7px 0 0 18px', fontSize: 11, color: 'var(--text-muted)' }}>{request.review.risks.map(risk => <li key={risk} style={{ marginBottom: 5 }}>{risk}</li>)}</ul></div>
        {request.review.resumeContext && <div style={{ marginTop: 14, padding: 12, borderRadius: 8, border: '1px solid var(--danger)', fontSize: 11 }}>
          <strong>Current readiness context (not a safety guarantee)</strong>
          <div style={{ marginTop: 5 }}>Tracking: {request.review.resumeContext.trackingStatus} · {request.review.resumeContext.trackingReady ? 'readiness signal available' : 'not ready / not proven'}</div>
          <div>Recommendation state: {request.review.resumeContext.recommendationState ?? 'unavailable'}</div>
          {request.review.resumeContext.blockers.length > 0 && <ul style={{ margin: '6px 0 0 17px', color: 'var(--danger)' }}>{request.review.resumeContext.blockers.map(item => <li key={item}>{item}</li>)}</ul>}
          <div style={{ marginTop: 7, color: 'var(--warning)' }}>{request.review.resumeContext.disclaimer}</div>
        </div>}
        {request.lifecycle === 'PENDING_CONFIRMATION' ? <div style={{ marginTop: 18 }}>
          <label style={{ fontSize: 12, fontWeight: 700 }}>Type exactly <code>{request.review.confirmationText}</code></label>
          <input className="s-input w-full" autoComplete="off" value={confirmation} onChange={event => setConfirmation(event.target.value)} style={{ marginTop: 7 }} />
          <div style={{ display: 'flex', gap: 8, justifyContent: 'flex-end', marginTop: 12 }}><button className="s-btn s-btn-secondary s-btn-sm" disabled={busy} onClick={() => void cancel()}>Cancel request</button><button className={resume ? 's-btn s-btn-danger s-btn-sm' : 's-btn s-btn-primary s-btn-sm'} disabled={busy || confirmation !== request.review.confirmationText} onClick={() => void execute()}>{busy ? 'Executing…' : `Confirm ${resume ? 'resume' : 'pause'}`}</button></div>
        </div> : <div style={{ marginTop: 18, padding: 14, borderRadius: 8, border: '1px solid var(--border)' }}>
          <strong>{request.lifecycle.replaceAll('_', ' ')}</strong>
          {request.error && <div style={{ color: request.lifecycle === 'UNKNOWN_EXTERNAL_STATE' ? 'var(--warning)' : 'var(--danger)', marginTop: 6, fontSize: 11 }}>{request.error}</div>}
          {request.lifecycle === 'UNKNOWN_EXTERNAL_STATE' && <div style={{ marginTop: 6, fontSize: 11 }}>Inspect this exact object in Meta Ads Manager. Do not retry this request.</div>}
          {request.lifecycle === 'NO_CHANGE' && <div style={{ marginTop: 6, fontSize: 11 }}>The target status already held. No Meta POST was sent.</div>}
        </div>}
      </>}
      {terminal && <div style={{ display: 'flex', justifyContent: 'flex-end', marginTop: 14 }}><button className="s-btn s-btn-secondary s-btn-sm" onClick={onClose}>Done</button></div>}
    </aside>
  </div>;
}
