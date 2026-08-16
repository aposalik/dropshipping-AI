'use client';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';

interface BufferAccount {
  id: number;
  name: string;
  created_at: string;
}

export default function SocialMediaPage() {
  const router = useRouter();
  const [accounts, setAccounts] = useState<BufferAccount[]>([]);
  const [loading, setLoading] = useState(true);
  const [adding, setAdding] = useState(false);
  const [showForm, setShowForm] = useState(false);
  const [name, setName] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [error, setError] = useState('');
  const [deleting, setDeleting] = useState<number | null>(null);

  useEffect(() => { loadAccounts(); }, []);

  async function loadAccounts() {
    setLoading(true);
    try {
      const res = await fetch('/api/buffer/accounts');
      const data = await res.json();
      setAccounts(data.accounts ?? []);
    } finally {
      setLoading(false);
    }
  }

  async function addAccount() {
    if (!name.trim() || !apiKey.trim()) return;
    setAdding(true);
    setError('');
    try {
      const res = await fetch('/api/buffer/accounts', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, apiKey }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error);
      setName('');
      setApiKey('');
      setShowForm(false);
      await loadAccounts();
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to add account');
    } finally {
      setAdding(false);
    }
  }

  async function deleteAccount(id: number) {
    setDeleting(id);
    await fetch(`/api/buffer/accounts/${id}`, { method: 'DELETE' });
    setAccounts(prev => prev.filter(a => a.id !== id));
    setDeleting(null);
  }

  return (
    <div style={{ maxWidth: 800 }}>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 32 }}>
        <div>
          <h1 style={{ fontSize: 26, fontWeight: 700, margin: 0 }}>Manage Social Media</h1>
          <p style={{ color: 'var(--text-muted)', marginTop: 6, fontSize: 14 }}>
            Connect Buffer accounts to schedule and post across TikTok, Instagram, and YouTube.
          </p>
        </div>
        <button
          onClick={() => { setShowForm(true); setError(''); }}
          style={{ padding: '10px 20px', borderRadius: 8, border: 'none', background: 'var(--accent)', color: '#fff', fontWeight: 600, fontSize: 14, cursor: 'pointer' }}
        >
          + Add Buffer Account
        </button>
      </div>

      {/* Add account form */}
      {showForm && (
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24, marginBottom: 24 }}>
          <h3 style={{ margin: '0 0 16px', fontSize: 16, fontWeight: 700 }}>Add Buffer Account</h3>
          <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }}>ACCOUNT NAME</label>
              <input
                value={name}
                onChange={e => setName(e.target.value)}
                placeholder="e.g. PawsyMarket Brand"
                style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, boxSizing: 'border-box', outline: 'none' }}
              />
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', display: 'block', marginBottom: 6 }}>BUFFER API KEY</label>
              <input
                value={apiKey}
                onChange={e => setApiKey(e.target.value)}
                placeholder="Paste your Buffer API key..."
                type="password"
                style={{ width: '100%', padding: '10px 12px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 14, boxSizing: 'border-box', outline: 'none' }}
              />
              <p style={{ fontSize: 11, color: 'var(--text-muted)', margin: '6px 0 0' }}>
                Get your key at publish.buffer.com/settings/api — select all permissions.
              </p>
            </div>
            {error && <div style={{ fontSize: 13, color: '#ef4444', padding: '8px 12px', background: 'rgba(239,68,68,0.08)', borderRadius: 6 }}>{error}</div>}
            <div style={{ display: 'flex', gap: 8 }}>
              <button
                onClick={addAccount}
                disabled={adding || !name.trim() || !apiKey.trim()}
                style={{ padding: '10px 24px', borderRadius: 8, border: 'none', background: 'var(--accent)', color: '#fff', fontWeight: 600, fontSize: 14, cursor: adding ? 'wait' : 'pointer', opacity: adding ? 0.7 : 1 }}
              >
                {adding ? 'Verifying...' : 'Add Account'}
              </button>
              <button
                onClick={() => { setShowForm(false); setError(''); }}
                style={{ padding: '10px 16px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', fontSize: 14, cursor: 'pointer' }}
              >
                Cancel
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Accounts list */}
      {loading ? (
        <div style={{ color: 'var(--text-muted)', fontSize: 14, padding: '32px 0' }}>Loading...</div>
      ) : accounts.length === 0 ? (
        <div style={{ background: 'var(--surface)', border: '1px dashed var(--border)', borderRadius: 12, padding: '48px 24px', textAlign: 'center' }}>
          <div style={{ fontSize: 40, marginBottom: 12 }}>◑</div>
          <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>No Buffer accounts yet</div>
          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Add your first Buffer account to start managing social media.</div>
        </div>
      ) : (
        <div style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          {accounts.map(acc => (
            <div key={acc.id} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: '18px 22px', display: 'flex', alignItems: 'center', justifyContent: 'space-between' }}>
              <div style={{ display: 'flex', alignItems: 'center', gap: 14 }}>
                <div style={{ width: 40, height: 40, borderRadius: 10, background: 'linear-gradient(135deg, #2d6cdf, #00c2a8)', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 18, color: '#fff', fontWeight: 700 }}>
                  {acc.name.charAt(0).toUpperCase()}
                </div>
                <div>
                  <div style={{ fontWeight: 700, fontSize: 15 }}>{acc.name}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>
                    Added {new Date(acc.created_at).toLocaleDateString()}
                  </div>
                </div>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  onClick={() => router.push(`/social-media/${acc.id}`)}
                  style={{ padding: '8px 18px', borderRadius: 8, border: 'none', background: 'var(--accent)', color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer' }}
                >
                  Open Dashboard
                </button>
                <button
                  onClick={() => deleteAccount(acc.id)}
                  disabled={deleting === acc.id}
                  style={{ padding: '8px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: '#ef4444', fontSize: 13, cursor: 'pointer', opacity: deleting === acc.id ? 0.5 : 1 }}
                >
                  Remove
                </button>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
