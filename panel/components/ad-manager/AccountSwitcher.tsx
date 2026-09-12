'use client';
import { useEffect, useState, useCallback } from 'react';
import { Users, ChevronDown, CheckCircle } from 'lucide-react';

interface MetaAccount {
  id: number;
  account_id: string;
  name: string | null;
  created_at: string;
  last_used_at: string | null;
}

export default function AccountSwitcher({
  activeAccountId,
  onChange,
}: {
  activeAccountId: string | null;
  onChange: (accountId: string) => void;
}) {
  const [accounts, setAccounts] = useState<MetaAccount[]>([]);
  const [open, setOpen] = useState(false);
  const [loading, setLoading] = useState(true);

  const fetchAccounts = useCallback(async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/meta/accounts');
      const data = await res.json();
      if (res.ok) {
        setAccounts(data.accounts ?? []);
        // If no active id yet AND we have accounts, tell parent to use the top-of-list (most recent)
        if (!activeAccountId && data.activeAccountId) {
          onChange(data.activeAccountId);
        }
      }
    } catch { /* silent */ }
    setLoading(false);
  }, [activeAccountId, onChange]);

  useEffect(() => { fetchAccounts(); }, [fetchAccounts]);

  const pick = async (accountId: string) => {
    setOpen(false);
    if (accountId === activeAccountId) return;
    onChange(accountId);
    try {
      await fetch('/api/meta/accounts/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id: accountId }),
      });
    } catch { /* silent — UI already updated optimistically */ }
  };

  const activeLabel = (() => {
    if (loading) return 'Loading…';
    if (accounts.length === 0) return 'No Meta accounts';
    const active = accounts.find(a => a.account_id === activeAccountId) ?? accounts[0];
    return active.name || `act_${active.account_id}`;
  })();

  return (
    <div style={{ position: 'relative' }}>
      <button
        onClick={() => setOpen(o => !o)}
        style={{
          display: 'flex', alignItems: 'center', gap: 8,
          padding: '7px 12px', borderRadius: 8,
          border: '1px solid var(--border)',
          background: 'var(--surface)',
          color: 'var(--text)',
          fontSize: 13, fontWeight: 500,
          cursor: 'pointer',
          minWidth: 200,
        }}
      >
        <Users size={14} style={{ color: 'var(--accent)' }} />
        <span style={{ flex: 1, textAlign: 'left', overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
          {activeLabel}
        </span>
        <ChevronDown size={14} style={{ opacity: 0.6, transform: open ? 'rotate(180deg)' : 'none', transition: 'transform 0.15s' }} />
      </button>

      {open && (
        <>
          <div onClick={() => setOpen(false)} style={{ position: 'fixed', inset: 0, zIndex: 50 }} />
          <div style={{
            position: 'absolute', top: 'calc(100% + 4px)', left: 0, zIndex: 51,
            minWidth: 260, maxWidth: 360,
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            borderRadius: 10,
            boxShadow: '0 8px 24px rgba(0,0,0,0.15)',
            overflow: 'hidden',
          }}>
            <div style={{
              padding: '8px 12px', fontSize: 10, fontWeight: 700, color: 'var(--text-muted)',
              textTransform: 'uppercase', letterSpacing: '0.06em',
              borderBottom: '1px solid var(--border)',
            }}>
              Meta Ad Accounts
            </div>
            {accounts.length === 0 && (
              <div style={{ padding: '14px 12px', fontSize: 12, color: 'var(--text-muted)' }}>
                No accounts yet. Add one in <a href="/settings" style={{ color: 'var(--accent)' }}>Settings</a>.
              </div>
            )}
            {accounts.map(a => {
              const isActive = a.account_id === activeAccountId;
              return (
                <button
                  key={a.id}
                  onClick={() => pick(a.account_id)}
                  style={{
                    display: 'flex', width: '100%', alignItems: 'center', gap: 10,
                    padding: '10px 12px',
                    border: 'none',
                    background: isActive ? 'rgba(140,180,61,0.08)' : 'transparent',
                    color: 'var(--text)',
                    fontSize: 13, textAlign: 'left',
                    cursor: 'pointer',
                    borderBottom: '1px solid var(--border)',
                  }}
                  onMouseEnter={e => { if (!isActive) e.currentTarget.style.background = 'var(--surface-2)'; }}
                  onMouseLeave={e => { if (!isActive) e.currentTarget.style.background = 'transparent'; }}
                >
                  <div style={{ flex: 1, minWidth: 0 }}>
                    <div style={{ fontWeight: 600, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                      {a.name || `Account act_${a.account_id}`}
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 1 }}>
                      act_{a.account_id}
                      {a.last_used_at && ` · Last used ${formatRelative(a.last_used_at)}`}
                    </div>
                  </div>
                  {isActive && <CheckCircle size={14} style={{ color: 'var(--accent)', flexShrink: 0 }} />}
                </button>
              );
            })}
            <a
              href="/settings"
              style={{
                display: 'block', padding: '10px 12px', textAlign: 'center',
                fontSize: 12, color: 'var(--accent)', textDecoration: 'none',
                background: 'var(--surface-2)',
              }}
            >
              + Manage accounts in Settings
            </a>
          </div>
        </>
      )}
    </div>
  );
}

function formatRelative(iso: string): string {
  const then = new Date(iso.includes('T') ? iso : iso.replace(' ', 'T') + 'Z').getTime();
  const now = Date.now();
  const diff = Math.max(0, now - then);
  const min = Math.floor(diff / 60000);
  if (min < 1) return 'just now';
  if (min < 60) return `${min}m ago`;
  const hr = Math.floor(min / 60);
  if (hr < 24) return `${hr}h ago`;
  const d = Math.floor(hr / 24);
  return `${d}d ago`;
}
