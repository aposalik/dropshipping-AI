'use client';
import { useState, useEffect } from 'react';

interface Store {
  id: number;
  name: string;
  shop_domain: string;
  active: number;
  created_at: string;
}

interface Settings {
  claude_api_key?: string;
  openai_api_key?: string;
  gemini_api_key?: string;
  default_ai_vendor?: string;
}

export default function SettingsPage() {
  const [stores, setStores] = useState<Store[]>([]);
  const [settings, setSettings] = useState<Settings>({});
  const [saved, setSaved] = useState(false);
  const [testResult, setTestResult] = useState<Record<number, string>>({});

  // New store form
  const [newStore, setNewStore] = useState({ name: '', shop_domain: '', access_token: '', api_key: '', api_secret: '' });
  const [addingStore, setAddingStore] = useState(false);
  const [storeError, setStoreError] = useState('');

  useEffect(() => {
    fetch('/api/shopify/stores').then(r => r.json()).then(d => setStores(Array.isArray(d) ? d : []));
    fetch('/api/settings').then(r => r.json()).then(d => setSettings(d || {}));
  }, []);

  async function saveSettings() {
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  }

  async function addStore() {
    setAddingStore(true);
    setStoreError('');
    const res = await fetch('/api/shopify/stores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newStore),
    });
    const data = await res.json();
    if (res.ok) {
      setNewStore({ name: '', shop_domain: '', access_token: '', api_key: '', api_secret: '' });
      const updated = await fetch('/api/shopify/stores').then(r => r.json());
      setStores(Array.isArray(updated) ? updated : []);
    } else {
      setStoreError(data.error || 'Failed to add store');
    }
    setAddingStore(false);
  }

  async function testStore(store: Store) {
    setTestResult(prev => ({ ...prev, [store.id]: 'Testing...' }));
    // Test uses only public domain info - real token check done server-side via stored record
    const res = await fetch('/api/shopify/test-by-id', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ storeId: store.id }),
    });
    const data = await res.json();
    setTestResult(prev => ({
      ...prev,
      [store.id]: data.ok ? `Connected: ${data.shop?.name}` : `Failed: ${data.error}`,
    }));
  }

  const field = (label: string, key: keyof Settings, placeholder: string, type = 'password') => (
    <div style={{ marginBottom: 16 }}>
      <label style={labelStyle}>{label}</label>
      <input
        type={type}
        value={settings[key] || ''}
        onChange={e => setSettings(prev => ({ ...prev, [key]: e.target.value }))}
        placeholder={placeholder}
        style={inputStyle}
      />
    </div>
  );

  return (
    <div>
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, margin: '0 0 4px' }}>Settings</h1>
        <p style={{ color: 'var(--text-muted)', fontSize: 14, margin: 0 }}>API keys, store connections, and preferences</p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, alignItems: 'start' }}>

        {/* Shopify Stores */}
        <div>
          <Section title="Shopify Stores">
            {stores.length === 0 ? (
              <div style={{ color: 'var(--text-muted)', fontSize: 13, marginBottom: 16 }}>No stores connected yet.</div>
            ) : (
              stores.map(store => (
                <div key={store.id} style={{
                  background: 'var(--surface-2)', border: '1px solid var(--border)',
                  borderRadius: 8, padding: '14px 16px', marginBottom: 8,
                }}>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <div>
                      <div style={{ fontWeight: 600, fontSize: 14 }}>{store.name}</div>
                      <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{store.shop_domain}</div>
                    </div>
                    <button
                      onClick={() => testStore(store)}
                      style={{
                        padding: '6px 12px', borderRadius: 6, fontSize: 12,
                        border: '1px solid var(--border)', background: 'var(--surface)',
                        color: 'var(--text-muted)', cursor: 'pointer',
                      }}
                    >Test</button>
                  </div>
                  {testResult[store.id] && (
                    <div style={{
                      marginTop: 8, fontSize: 12, padding: '6px 10px', borderRadius: 6,
                      background: testResult[store.id].startsWith('Connected') ? 'rgba(52,211,153,0.1)' : 'rgba(248,113,113,0.1)',
                      color: testResult[store.id].startsWith('Connected') ? 'var(--success)' : 'var(--danger)',
                    }}>{testResult[store.id]}</div>
                  )}
                </div>
              ))
            )}

            {/* Add store form */}
            <div style={{
              background: 'var(--surface-2)', border: '1px dashed var(--border)',
              borderRadius: 8, padding: '16px',
            }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Add New Store</div>
              <div style={{
                fontSize: 11, color: 'var(--text-muted)', marginBottom: 14,
                background: 'rgba(91,154,245,0.08)', border: '1px solid rgba(91,154,245,0.2)',
                borderRadius: 6, padding: '8px 10px', lineHeight: 1.6,
              }}>
                In Shopify Admin: Apps &rarr; Develop apps &rarr; your app &rarr; API credentials<br />
                You need: <strong style={{ color: 'var(--text)' }}>Admin API access token</strong> (shpat_...) + <strong style={{ color: 'var(--text)' }}>Client ID</strong> + <strong style={{ color: 'var(--text)' }}>Client secret</strong><br />
                Required scopes: <code style={{ fontSize: 10 }}>read_orders, read_products, write_themes</code>
              </div>
              <div style={{ marginBottom: 10 }}>
                <label style={labelStyle}>Store Name</label>
                <input value={newStore.name} onChange={e => setNewStore(p => ({ ...p, name: e.target.value }))} style={inputStyle} placeholder="My Store" />
              </div>
              <div style={{ marginBottom: 10 }}>
                <label style={labelStyle}>Shop Domain</label>
                <input value={newStore.shop_domain} onChange={e => setNewStore(p => ({ ...p, shop_domain: e.target.value }))} style={inputStyle} placeholder="mystore.myshopify.com" />
              </div>
              <div style={{ marginBottom: 10 }}>
                <label style={labelStyle}>Admin API Access Token <span style={{ color: 'var(--danger)' }}>*</span></label>
                <input type="password" value={newStore.access_token} onChange={e => setNewStore(p => ({ ...p, access_token: e.target.value }))} style={inputStyle} placeholder="shpat_xxxxxxxxxxxxxxxxxxxx" />
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>Click "Reveal token once" in Shopify — it only shows one time</div>
              </div>
              <div style={{ marginBottom: 10 }}>
                <label style={labelStyle}>Client ID (API Key)</label>
                <input value={newStore.api_key} onChange={e => setNewStore(p => ({ ...p, api_key: e.target.value }))} style={inputStyle} placeholder="497cc5bf3115a53a13de8b24203780fc" />
              </div>
              <div style={{ marginBottom: 14 }}>
                <label style={labelStyle}>Client Secret (API Secret)</label>
                <input type="password" value={newStore.api_secret} onChange={e => setNewStore(p => ({ ...p, api_secret: e.target.value }))} style={inputStyle} placeholder="shpss_..." />
              </div>
              {storeError && (
                <div style={{ color: 'var(--danger)', fontSize: 12, marginBottom: 10 }}>{storeError}</div>
              )}
              <button
                onClick={addStore}
                disabled={addingStore || !newStore.name || !newStore.shop_domain || !newStore.access_token}
                style={{
                  width: '100%', padding: '10px',
                  background: 'rgba(124,106,247,0.15)', color: 'var(--accent)',
                  border: '1px solid rgba(124,106,247,0.3)', borderRadius: 8,
                  fontSize: 13, fontWeight: 600, cursor: 'pointer',
                  opacity: (addingStore || !newStore.name || !newStore.shop_domain || !newStore.access_token) ? 0.5 : 1,
                }}
              >{addingStore ? 'Connecting...' : 'Connect Store'}</button>
            </div>
          </Section>
        </div>

        {/* API Keys */}
        <div>
          <Section title="AI API Keys">
            {field('Claude API Key', 'claude_api_key', 'sk-ant-...')}
            {field('OpenAI API Key', 'openai_api_key', 'sk-...')}
            {field('Gemini API Key', 'gemini_api_key', 'AIza...')}

            <div style={{ marginBottom: 20 }}>
              <label style={labelStyle}>Default AI Vendor</label>
              <select
                value={settings.default_ai_vendor || 'claude'}
                onChange={e => setSettings(prev => ({ ...prev, default_ai_vendor: e.target.value }))}
                style={inputStyle}
              >
                <option value="claude">Claude (Anthropic)</option>
                <option value="openai">GPT-4o (OpenAI)</option>
                <option value="gemini">Gemini (Google)</option>
              </select>
            </div>

            <button
              onClick={saveSettings}
              style={{
                width: '100%', padding: '12px',
                background: saved ? 'rgba(52,211,153,0.15)' : 'linear-gradient(135deg, var(--accent), var(--accent-2))',
                color: saved ? 'var(--success)' : '#fff',
                border: saved ? '1px solid rgba(52,211,153,0.3)' : 'none',
                borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer',
              }}
            >
              {saved ? 'Saved!' : 'Save API Keys'}
            </button>
          </Section>
        </div>
      </div>
    </div>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{
      background: 'var(--surface)', border: '1px solid var(--border)',
      borderRadius: 12, padding: 24, marginBottom: 20,
    }}>
      <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 18, borderBottom: '1px solid var(--border)', paddingBottom: 14 }}>
        {title}
      </div>
      {children}
    </div>
  );
}

const labelStyle: React.CSSProperties = {
  display: 'block', fontSize: 12, fontWeight: 500,
  color: 'var(--text-muted)', marginBottom: 6,
};
const inputStyle: React.CSSProperties = {
  width: '100%', padding: '9px 13px',
  background: 'var(--surface)', border: '1px solid var(--border)',
  color: 'var(--text)', borderRadius: 8, fontSize: 13, outline: 'none',
};
