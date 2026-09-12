'use client';
import { useState, useEffect } from 'react';
import { useRouter } from 'next/navigation';
import { useTranslation, StaticText } from '@/lib/i18n';
import TopBar from '@/components/TopBar';
import { Plus, Trash2, ExternalLink, X } from 'lucide-react';

interface BufferAccount {
  id: number;
  name: string;
  created_at: string;
}

export default function SocialMediaPage() {
  const { locale, t, tx } = useTranslation();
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
      setError(e instanceof Error ? e.message : tx('Failed to add account'));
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
    <div>
      <TopBar title={t('socialMedia.title')} subtitle={t('socialMedia.subtitle')} />

      <div className="p-6 max-w-3xl">
        {/* Action bar */}
        <div className="flex justify-end mb-6">
          <button onClick={() => { setShowForm(true); setError(''); }} className="s-btn s-btn-primary">
            <Plus size={18} />
            <StaticText text={"Add Buffer Account"} /></button>
        </div>

        {/* Add account form */}
        {showForm && (
          <div className="s-card mb-6">
            <div className="flex items-center justify-between mb-4">
              <h3 className="text-base font-semibold m-0" style={{ color: 'var(--text)' }}>
                <StaticText text={"Add Buffer Account"} /></h3>
              <button onClick={() => { setShowForm(false); setError(''); }} className="s-btn s-btn-ghost s-btn-xs">
                <X size={16} />
              </button>
            </div>

            <div className="space-y-4">
              <div>
                <label className="s-label"><StaticText text={"Account Name"} /></label>
                <input
                  value={name}
                  onChange={e => setName(e.target.value)}
                  placeholder={tx("e.g. PawsyMarket Brand")}
                  className="s-input"
                />
              </div>
              <div>
                <label className="s-label"><StaticText text={"Buffer API Key"} /></label>
                <input
                  value={apiKey}
                  onChange={e => setApiKey(e.target.value)}
                  placeholder={tx("Paste your Buffer API key...")}
                  type="password"
                  className="s-input"
                />
                <p className="text-xs mt-1.5" style={{ color: 'var(--text-muted)' }}>
                  <StaticText text={"Get your key at publish.buffer.com/settings/api — select all permissions."} /></p>
              </div>

              {error && (
                <div className="s-badge-danger text-xs rounded-lg py-2 px-3" style={{ display: 'block', background: 'var(--danger-light)' }}>
                  {error}
                </div>
              )}

              <div className="flex gap-2">
                <button
                  onClick={addAccount}
                  disabled={adding || !name.trim() || !apiKey.trim()}
                  className="s-btn s-btn-primary"
                >
                  {adding ? tx("Verifying...") : tx("Add Account")}
                </button>
                <button onClick={() => { setShowForm(false); setError(''); }} className="s-btn s-btn-secondary">
                  <StaticText text={"Cancel"} /></button>
              </div>
            </div>
          </div>
        )}

        {/* Accounts list */}
        {loading ? (
          <div className="flex items-center gap-3 py-12 justify-center" style={{ color: 'var(--text-muted)' }}>
            <div className="s-spinner" />
            <StaticText text={"Loading..."} /></div>
        ) : accounts.length === 0 ? (
          <div className="s-empty">
            <div className="s-empty-icon">◑</div>
            <div className="s-empty-title"><StaticText text={"No Buffer accounts yet"} /></div>
            <div className="s-empty-desc"><StaticText text={"Add your first Buffer account to start managing social media."} /></div>
          </div>
        ) : (
          <div className="space-y-3">
            {accounts.map(acc => (
              <div key={acc.id} className="s-card flex items-center justify-between" style={{ padding: '18px 22px' }}>
                <div className="flex items-center gap-3.5">
                  <div
                    className="s-avatar s-avatar-md"
                    style={{ background: 'linear-gradient(135deg, var(--accent), #00c2a8)', borderRadius: 10 }}
                  >
                    {acc.name.charAt(0).toUpperCase()}
                  </div>
                  <div>
                    <div className="font-semibold text-[15px]" style={{ color: 'var(--text)' }}>{acc.name}</div>
                    <div className="text-xs mt-0.5" style={{ color: 'var(--text-muted)' }}>
                      <StaticText text={"Added"} />{' '}{new Date(acc.created_at).toLocaleDateString(locale === 'tr' ? 'tr-TR' : 'en-US')}
                    </div>
                  </div>
                </div>
                <div className="flex gap-2">
                  <button
                    onClick={() => router.push(`/social-media/${acc.id}`)}
                    className="s-btn s-btn-primary s-btn-sm"
                  >
                    <ExternalLink size={14} />
                    <StaticText text={"Open Dashboard"} /></button>
                  <button
                    onClick={() => deleteAccount(acc.id)}
                    disabled={deleting === acc.id}
                    className="s-btn s-btn-danger s-btn-sm"
                  >
                    <Trash2 size={14} />
                    <StaticText text={"Remove"} /></button>
                </div>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
