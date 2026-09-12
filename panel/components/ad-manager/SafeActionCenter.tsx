'use client';

import { useCallback, useEffect, useState } from 'react';

interface ActionItem {
  id: string; action: string; lifecycle: string; objectType: string | null; objectId: string | null; objectName: string | null;
  beforeStatus: string | null; targetStatus: string | null; afterStatus: string | null; recommendationId: string | null;
  createdAt: string; error: string | null;
}
interface BriefItem {
  id: string; createdAt: string; brief: {
    status: 'DRAFT'; campaignName: string; recommendationKind: string; objective: string; evidence: string[];
    keep: string[]; change: string[]; todos: string[]; publicationBoundary: string;
  };
}
export default function SafeActionCenter({ refreshKey = 0 }: { refreshKey?: number }) {
  const [actions, setActions] = useState<ActionItem[]>([]);
  const [briefs, setBriefs] = useState<BriefItem[]>([]);
  const [expandedBrief, setExpandedBrief] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setLoading(true);
    try {
      const response = await fetch('/api/meta/safe-actions?view=all&limit=50');
      const data = await response.json();
      if (response.ok) { setActions(data.actions ?? []); setBriefs(data.briefs ?? []); }
    } finally { setLoading(false); }
  }, []);
  useEffect(() => { void Promise.resolve().then(load); }, [load, refreshKey]);
  return <section style={{ marginBottom: 20, border: '1px solid var(--border)', borderRadius: 12, background: 'var(--surface)', overflow: 'hidden' }}>
    <header style={{ padding: '14px 18px', display: 'flex', justifyContent: 'space-between', gap: 12 }}>
      <div><strong style={{ fontSize: 14 }}>Safe Action Log + Creative Briefs</strong><div style={{ marginTop: 4, fontSize: 10, color: 'var(--text-muted)' }}>Append-only audited actions · human initiated only · no automatic execution or budget mutation</div></div>
      <button className="s-btn s-btn-secondary s-btn-sm" onClick={() => void load()} disabled={loading}>{loading ? 'Loading…' : 'Refresh log'}</button>
    </header>
    <div style={{ borderTop: '1px solid var(--border)', padding: 14, display: 'grid', gridTemplateColumns: 'minmax(0, 1.15fr) minmax(0, .85fr)', gap: 14 }}>
      <div><strong style={{ fontSize: 11 }}>ACTION LOG</strong><div style={{ marginTop: 7, display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 340, overflowY: 'auto' }}>
        {actions.map(item => <article key={item.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 9, fontSize: 10 }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><strong>{item.action.replaceAll('_', ' ')}</strong><span style={{ color: item.lifecycle === 'SUCCEEDED' ? 'var(--success)' : item.lifecycle === 'UNKNOWN_EXTERNAL_STATE' ? 'var(--warning)' : item.lifecycle === 'FAILED' ? 'var(--danger)' : 'var(--text-muted)', fontWeight: 800 }}>{item.lifecycle.replaceAll('_', ' ')}</span></div>
          <div style={{ marginTop: 3, color: 'var(--text-muted)' }}>{item.objectName ?? item.recommendationId ?? `Alert/local action ${item.id}`} {item.objectId ? `· ${item.objectType} ${item.objectId}` : ''}</div>
          {(item.beforeStatus || item.targetStatus) && <div>{item.beforeStatus ?? '—'} → {item.targetStatus ?? '—'}{item.afterStatus ? ` · observed ${item.afterStatus}` : ''}</div>}
          {item.error && <div style={{ marginTop: 3, color: item.lifecycle === 'UNKNOWN_EXTERNAL_STATE' ? 'var(--warning)' : 'var(--danger)' }}>{item.error}</div>}
          <div style={{ marginTop: 3, color: 'var(--text-muted)' }}>{new Date(item.createdAt).toLocaleString()} · {item.id}</div>
        </article>)}
        {!loading && actions.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>No safe actions logged yet.</div>}
      </div></div>
      <div><strong style={{ fontSize: 11 }}>REPLACEMENT CREATIVE BRIEFS</strong><div style={{ marginTop: 7, display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 340, overflowY: 'auto' }}>
        {briefs.map(item => <article key={item.id} style={{ border: '1px solid var(--border)', borderRadius: 8, padding: 9, fontSize: 10 }}>
          <button style={{ all: 'unset', cursor: 'pointer', width: '100%' }} onClick={() => setExpandedBrief(current => current === item.id ? null : item.id)}>
            <div style={{ display: 'flex', justifyContent: 'space-between', gap: 8 }}><strong>{item.brief.campaignName}</strong><span style={{ color: 'var(--warning)' }}>DRAFT</span></div>
            <div style={{ marginTop: 3, color: 'var(--text-muted)' }}>{item.brief.recommendationKind.replaceAll('_', ' ')} · {new Date(item.createdAt).toLocaleString()}</div>
          </button>
          {expandedBrief === item.id && <div style={{ marginTop: 8, borderTop: '1px solid var(--border)', paddingTop: 8 }}>
            <strong>Objective</strong><div>{item.brief.objective}</div>
            <strong style={{ display: 'block', marginTop: 6 }}>Evidence</strong><ul style={{ margin: '3px 0 0 16px' }}>{item.brief.evidence.map(line => <li key={line}>{line}</li>)}</ul>
            <strong style={{ display: 'block', marginTop: 6 }}>Keep</strong><ul style={{ margin: '3px 0 0 16px' }}>{item.brief.keep.map(line => <li key={line}>{line}</li>)}</ul>
            <strong style={{ display: 'block', marginTop: 6 }}>Change</strong><ul style={{ margin: '3px 0 0 16px' }}>{item.brief.change.map(line => <li key={line}>{line}</li>)}</ul>
            <strong style={{ display: 'block', marginTop: 6 }}>TODO</strong><ul style={{ margin: '3px 0 0 16px' }}>{item.brief.todos.map(line => <li key={line}>{line}</li>)}</ul>
            <div style={{ marginTop: 7, color: 'var(--danger)', fontWeight: 800 }}>{item.brief.publicationBoundary}</div>
          </div>}
        </article>)}
        {!loading && briefs.length === 0 && <div style={{ color: 'var(--text-muted)', fontSize: 11 }}>No local draft briefs yet.</div>}
      </div></div>
    </div>
  </section>;
}
