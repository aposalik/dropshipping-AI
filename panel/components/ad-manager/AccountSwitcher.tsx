'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { CheckCircle2, ChevronDown, Megaphone } from 'lucide-react';
import styles from '@/app/(dashboard)/ad-manager/AdManager.module.css';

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

  useEffect(() => {
    let cancelled = false;
    fetch('/api/meta/accounts')
      .then(async response => ({ response, data: await response.json() }))
      .then(({ response, data }) => {
        if (cancelled || !response.ok) return;
        setAccounts(data.accounts ?? []);
        if (!activeAccountId && data.activeAccountId) onChange(data.activeAccountId);
      })
      .catch(() => { /* The parent keeps the legacy settings fallback active. */ })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [activeAccountId, onChange]);

  async function pick(accountId: string) {
    setOpen(false);
    if (accountId === activeAccountId) return;
    onChange(accountId);
    try {
      await fetch('/api/meta/accounts/active', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ account_id: accountId }),
      });
    } catch {
      // Optimistic selection remains valid for this session.
    }
  }

  const active = accounts.find(account => account.account_id === activeAccountId) ?? accounts[0];
  const activeLabel = loading ? 'Loading Meta account…' : active?.name || (active ? `Meta Account act_${active.account_id}` : 'No Meta account connected');

  return (
    <div className={styles.accountWrap}>
      <button type="button" className={styles.accountButton} onClick={() => setOpen(value => !value)} aria-expanded={open} aria-haspopup="listbox">
        <Megaphone size={15} className={styles.accountIcon} />
        <span className={styles.accountCopy}>
          <span className={styles.accountName}>{activeLabel}</span>
          <span className={styles.accountMeta}>{active ? `act_${active.account_id} · Most recently used` : 'Configure in Settings'}</span>
        </span>
        <ChevronDown size={14} style={{ color: '#94a3b8', transform: open ? 'rotate(180deg)' : undefined, transition: 'transform .18s' }} />
      </button>

      {open && (
        <>
          <button type="button" className={styles.accountBackdrop} onClick={() => setOpen(false)} aria-label="Close account menu" />
          <div className={styles.accountMenu} role="listbox" aria-label="Meta Ad Accounts">
            <div className={styles.accountMenuTitle}>Meta Ad Accounts</div>
            {accounts.length === 0 && <div style={{ padding: 14, color: '#64748b', fontSize: 10 }}>No accounts saved. The legacy Settings account will be used if configured.</div>}
            {accounts.map(account => {
              const selected = account.account_id === activeAccountId;
              return (
                <button key={account.id} type="button" role="option" aria-selected={selected} className={`${styles.accountOption} ${selected ? styles.accountOptionActive : ''}`} onClick={() => void pick(account.account_id)}>
                  <span className={styles.accountCopy}>
                    <span className={styles.accountName}>{account.name || `Meta Account act_${account.account_id}`}</span>
                    <span className={styles.accountMeta}>act_{account.account_id}{account.last_used_at ? ` · Used ${formatRelative(account.last_used_at)}` : ''}</span>
                  </span>
                  {selected && <CheckCircle2 size={15} style={{ color: '#059669', flex: '0 0 auto' }} />}
                </button>
              );
            })}
            <Link href="/settings" className={styles.accountManage}>Manage accounts in Settings →</Link>
          </div>
        </>
      )}
    </div>
  );
}

function formatRelative(iso: string): string {
  const timestamp = new Date(iso.includes('T') ? iso : `${iso.replace(' ', 'T')}Z`).getTime();
  const diff = Math.max(0, Date.now() - timestamp);
  const minutes = Math.floor(diff / 60000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}
