'use client';
import { useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';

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
  pexels_api_key?: string;
  default_ai_vendor?: string;
  shopify_client_id?: string;
  shopify_client_secret?: string;
  meta_account_id?: string;
  meta_system_user_token?: string;
  cj_api_key?: string;
  cj_email?: string;
  cj_password?: string;
  serpapi_key?: string;
  ebay_app_id?: string;
  zendrop_api_key?: string;
  zendrop_api_base?: string;
}

function SettingsInner() {
  const searchParams = useSearchParams();
  const successMsg = searchParams.get('success');
  const errorMsg = searchParams.get('error');

  const [stores, setStores] = useState<Store[]>([]);
  const [settings, setSettings] = useState<Settings>({});
  const [saved, setSaved] = useState(false);
  const [testResult, setTestResult] = useState<Record<number, string>>({});
  const [metaTestResult, setMetaTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [metaTesting, setMetaTesting] = useState(false);
  const [cjTestResult, setCjTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [cjTesting, setCjTesting] = useState(false);
  const [zendropTestResult, setZendropTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [zendropTesting, setZendropTesting] = useState(false);

  // OAuth connect form
  const [shopDomain, setShopDomain] = useState('');
  const [storeName, setStoreName] = useState('');
  const [credsSaved, setCredsSaved] = useState(false);

  // Manual connect form
  const [manualMode, setManualMode] = useState(false);
  const [manualStore, setManualStore] = useState({ name: '', shop_domain: '', access_token: '' });
  const [manualError, setManualError] = useState('');
  const [manualLoading, setManualLoading] = useState(false);

  useEffect(() => {
    fetch('/api/shopify/stores').then(r => r.json()).then(d => setStores(Array.isArray(d) ? d : []));
    fetch('/api/settings').then(r => r.json()).then(d => setSettings(d || {}));
  }, [successMsg]); // re-fetch on redirect back from Shopify

  async function testCjConnection() {
    setCjTesting(true);
    setCjTestResult(null);
    // Save current CJ fields first
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ cj_api_key: settings.cj_api_key, cj_email: settings.cj_email, cj_password: settings.cj_password }),
    });
    const res = await fetch('/api/cj/test');
    const data = await res.json();
    if (data.ok) {
      setCjTestResult({ ok: true, message: `Connected as ${data.email} — ${data.searchTest?.total ?? 0} products found` });
    } else {
      setCjTestResult({ ok: false, message: `[${data.step}] ${data.error ?? data.message ?? 'Failed'} (HTTP ${data.httpStatus ?? '?'})` });
    }
    setCjTesting(false);
  }

  async function testZendropConnection() {
    setZendropTesting(true);
    setZendropTestResult(null);
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        zendrop_api_key: settings.zendrop_api_key,
        zendrop_api_base: settings.zendrop_api_base || null,
      }),
    });
    const res = await fetch('/api/zendrop/test');
    const data = await res.json();
    let message = data.ok
      ? (data.message ?? 'Connected successfully')
      : (data.error ?? 'Connection failed');
    if (!data.ok && data.probeResults) {
      const statuses = (data.probeResults as { base: string; status: number | null }[])
        .map(r => `${r.base.replace('https://', '')}: ${r.status ?? 'err'}`)
        .join(' | ');
      message += ` [${statuses}]`;
    }
    setZendropTestResult({ ok: !!data.ok, message });
    setZendropTesting(false);
  }

  async function testMetaConnection() {
    setMetaTesting(true);
    setMetaTestResult(null);
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        meta_account_id: settings.meta_account_id,
        meta_system_user_token: settings.meta_system_user_token,
      }),
    });
    const res = await fetch('/api/meta/campaigns?date_preset=last_7d');
    const data = await res.json();
    if (res.ok) {
      setMetaTestResult({ ok: true, message: `Connected — ${(data.campaigns as unknown[]).length} campaigns found` });
    } else {
      setMetaTestResult({ ok: false, message: data.error || 'Connection failed' });
    }
    setMetaTesting(false);
  }

  async function saveSettings() {
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(settings),
    });
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  }

  async function addManualStore() {
    setManualLoading(true);
    setManualError('');
    const res = await fetch('/api/shopify/stores', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(manualStore),
    });
    const data = await res.json();
    if (res.ok) {
      setManualStore({ name: '', shop_domain: '', access_token: '' });
      setManualMode(false);
      const updated = await fetch('/api/shopify/stores').then(r => r.json());
      setStores(Array.isArray(updated) ? updated : []);
    } else {
      setManualError(data.error || 'Failed to add store');
    }
    setManualLoading(false);
  }

  async function saveCredsAndConnect() {
    if (!settings.shopify_client_id || !settings.shopify_client_secret) {
      alert('Save Client ID and Client Secret first');
      return;
    }
    if (!shopDomain) { alert('Enter your shop domain'); return; }

    // Save credentials first
    await fetch('/api/settings', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        shopify_client_id: settings.shopify_client_id,
        shopify_client_secret: settings.shopify_client_secret,
      }),
    });
    setCredsSaved(true);

    const domain = shopDomain.replace(/^https?:\/\//, '').replace(/\/$/, '');
    const name = storeName || domain;
    window.location.href = `/api/shopify/install?shop=${domain}&name=${encodeURIComponent(name)}`;
  }

  async function testStore(store: Store) {
    setTestResult(prev => ({ ...prev, [store.id]: 'Testing...' }));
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

      {/* Status banners */}
      {successMsg === 'connected' && (
        <div style={{
          marginBottom: 20, padding: '12px 16px', borderRadius: 8,
          background: 'rgba(52,211,153,0.1)', border: '1px solid rgba(52,211,153,0.3)',
          color: 'var(--success)', fontSize: 14, fontWeight: 500,
        }}>Store connected successfully! It will now appear in your dashboard.</div>
      )}
      {errorMsg && (
        <div style={{
          marginBottom: 20, padding: '12px 16px', borderRadius: 8,
          background: 'rgba(248,113,113,0.1)', border: '1px solid rgba(248,113,113,0.3)',
          color: 'var(--danger)', fontSize: 14,
        }}>Connection error: {errorMsg}. Make sure the redirect URL is added in your Shopify app config.</div>
      )}

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, alignItems: 'start' }}>

        {/* Shopify Stores */}
        <div>
          <Section title="Shopify Stores">

            {/* Connected stores */}
            {stores.length > 0 && stores.map(store => (
              <div key={store.id} style={{
                background: 'var(--surface-2)', border: '1px solid var(--border)',
                borderRadius: 8, padding: '14px 16px', marginBottom: 8,
              }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                  <div>
                    <div style={{ fontWeight: 600, fontSize: 14 }}>{store.name}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>{store.shop_domain}</div>
                  </div>
                  <button onClick={() => testStore(store)} style={{
                    padding: '6px 12px', borderRadius: 6, fontSize: 12,
                    border: '1px solid var(--border)', background: 'var(--surface)',
                    color: 'var(--text-muted)', cursor: 'pointer',
                  }}>Test</button>
                </div>
                {testResult[store.id] && (
                  <div style={{
                    marginTop: 8, fontSize: 12, padding: '6px 10px', borderRadius: 6,
                    background: testResult[store.id].startsWith('Connected') ? 'rgba(52,211,153,0.1)' : 'rgba(248,113,113,0.1)',
                    color: testResult[store.id].startsWith('Connected') ? 'var(--success)' : 'var(--danger)',
                  }}>{testResult[store.id]}</div>
                )}
              </div>
            ))}

            {/* Manual token entry */}
            <div style={{ marginBottom: 12 }}>
              <button
                onClick={() => setManualMode(m => !m)}
                style={{
                  width: '100%', padding: '10px', borderRadius: 8, fontSize: 13,
                  border: '1px solid var(--border)', background: manualMode ? 'rgba(52,211,153,0.1)' : 'var(--surface-2)',
                  color: manualMode ? 'var(--success)' : 'var(--text-muted)', cursor: 'pointer', fontWeight: 500,
                }}
              >
                {manualMode ? 'Hide' : 'I have the access token — add manually'}
              </button>

              {manualMode && (
                <div style={{
                  marginTop: 8, background: 'var(--surface-2)',
                  border: '1px solid rgba(52,211,153,0.25)', borderRadius: 8, padding: 16,
                }}>
                  <div style={{ marginBottom: 10 }}>
                    <label style={labelStyle}>Store Name</label>
                    <input value={manualStore.name} onChange={e => setManualStore(p => ({ ...p, name: e.target.value }))}
                      style={inputStyle} placeholder="Pawsy Market" />
                  </div>
                  <div style={{ marginBottom: 10 }}>
                    <label style={labelStyle}>Shop Domain</label>
                    <input value={manualStore.shop_domain} onChange={e => setManualStore(p => ({ ...p, shop_domain: e.target.value }))}
                      style={inputStyle} placeholder="pawsymarket-store.myshopify.com" />
                  </div>
                  <div style={{ marginBottom: 14 }}>
                    <label style={labelStyle}>Admin API Access Token</label>
                    <input type="password" value={manualStore.access_token} onChange={e => setManualStore(p => ({ ...p, access_token: e.target.value }))}
                      style={inputStyle} placeholder="shpat_xxxxxxxxxxxxxxxxxxxx" />
                  </div>
                  {manualError && <div style={{ color: 'var(--danger)', fontSize: 12, marginBottom: 10 }}>{manualError}</div>}
                  <button
                    onClick={addManualStore}
                    disabled={manualLoading || !manualStore.name || !manualStore.shop_domain || !manualStore.access_token}
                    style={{
                      width: '100%', padding: '10px',
                      background: 'rgba(52,211,153,0.15)', color: 'var(--success)',
                      border: '1px solid rgba(52,211,153,0.3)', borderRadius: 8,
                      fontSize: 13, fontWeight: 600, cursor: 'pointer',
                      opacity: (!manualStore.name || !manualStore.shop_domain || !manualStore.access_token) ? 0.5 : 1,
                    }}
                  >{manualLoading ? 'Connecting...' : 'Add Store'}</button>
                </div>
              )}
            </div>

            {/* Connect via OAuth */}
            <div style={{
              background: 'var(--surface-2)', border: '1px dashed var(--border)',
              borderRadius: 8, padding: '16px',
            }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>Connect a Store</div>
              <div style={{
                fontSize: 11, color: 'var(--text-muted)', marginBottom: 14,
                background: 'rgba(91,154,245,0.08)', border: '1px solid rgba(91,154,245,0.2)',
                borderRadius: 6, padding: '8px 10px', lineHeight: 1.7,
              }}>
                <strong style={{ color: 'var(--text)' }}>Step 1:</strong> Save your Client ID + Secret below (AI Keys section)<br />
                <strong style={{ color: 'var(--text)' }}>Step 2:</strong> In your Shopify app config, add this redirect URL:<br />
                <code style={{ fontSize: 10, background: 'rgba(0,0,0,0.2)', padding: '2px 5px', borderRadius: 3 }}>
                  http://100.117.235.76:3030/api/shopify/callback
                </code><br />
                <strong style={{ color: 'var(--text)' }}>Step 3:</strong> Fill in below and click Connect
              </div>

              <div style={{ marginBottom: 10 }}>
                <label style={labelStyle}>Store Name (optional)</label>
                <input
                  value={storeName}
                  onChange={e => setStoreName(e.target.value)}
                  style={inputStyle}
                  placeholder="Pawsy Market"
                />
              </div>
              <div style={{ marginBottom: 14 }}>
                <label style={labelStyle}>Shop Domain <span style={{ color: 'var(--danger)' }}>*</span></label>
                <input
                  value={shopDomain}
                  onChange={e => setShopDomain(e.target.value)}
                  style={inputStyle}
                  placeholder="pawsymarket-store.myshopify.com"
                />
              </div>

              <button
                onClick={saveCredsAndConnect}
                disabled={!shopDomain || !settings.shopify_client_id || !settings.shopify_client_secret}
                style={{
                  width: '100%', padding: '11px',
                  background: 'linear-gradient(135deg, #96C93D, #00B09B)',
                  color: '#fff', border: 'none', borderRadius: 8,
                  fontSize: 14, fontWeight: 600, cursor: 'pointer',
                  opacity: (!shopDomain || !settings.shopify_client_id || !settings.shopify_client_secret) ? 0.5 : 1,
                }}
              >
                Connect Store via Shopify OAuth
              </button>
              {(!settings.shopify_client_id || !settings.shopify_client_secret) && (
                <div style={{ fontSize: 11, color: 'var(--warning)', marginTop: 8, textAlign: 'center' }}>
                  Fill in Client ID + Client Secret in the right panel first, then click Save
                </div>
              )}
            </div>
          </Section>
        </div>

        {/* API Keys */}
        <div>
          <Section title="Meta Ads (Facebook & Instagram)">
            <div style={{
              fontSize: 11, color: 'var(--text-muted)', marginBottom: 16,
              padding: '8px 10px', background: 'rgba(91,154,245,0.06)',
              border: '1px solid rgba(91,154,245,0.15)', borderRadius: 6, lineHeight: 1.7,
            }}>
              Get these from <strong style={{ color: 'var(--text)' }}>Business Manager</strong> &rarr; System Users &rarr; Generate Token
              (scopes: <code style={{ fontSize: 10 }}>ads_management, ads_read</code>)
            </div>
            <div style={{ marginBottom: 16 }}>
              <label style={labelStyle}>Ad Account ID</label>
              <input
                type="text"
                value={settings.meta_account_id || ''}
                onChange={e => setSettings(prev => ({ ...prev, meta_account_id: e.target.value }))}
                placeholder="act_123456789"
                style={inputStyle}
              />
            </div>
            <div style={{ marginBottom: 16 }}>
              <label style={labelStyle}>System User Token</label>
              <input
                type="password"
                value={settings.meta_system_user_token || ''}
                onChange={e => setSettings(prev => ({ ...prev, meta_system_user_token: e.target.value }))}
                placeholder="EAAxxxxxxxxxxxxxxx"
                style={inputStyle}
              />
            </div>
            {metaTestResult && (
              <div style={{
                marginBottom: 12, padding: '8px 12px', borderRadius: 8, fontSize: 12,
                background: metaTestResult.ok ? 'rgba(52,211,153,0.08)' : 'rgba(248,113,113,0.08)',
                border: `1px solid ${metaTestResult.ok ? 'rgba(52,211,153,0.25)' : 'rgba(248,113,113,0.25)'}`,
                color: metaTestResult.ok ? 'var(--success)' : 'var(--danger)',
              }}>
                {metaTestResult.message}
              </div>
            )}
            <button
              onClick={testMetaConnection}
              disabled={metaTesting || !settings.meta_account_id || !settings.meta_system_user_token}
              style={{
                width: '100%', padding: '10px',
                background: 'rgba(91,154,245,0.1)', color: '#5b9af5',
                border: '1px solid rgba(91,154,245,0.25)', borderRadius: 8,
                fontSize: 13, fontWeight: 600, cursor: 'pointer',
                opacity: (!settings.meta_account_id || !settings.meta_system_user_token) ? 0.5 : 1,
              }}
            >
              {metaTesting ? 'Testing...' : 'Save & Test Connection'}
            </button>
          </Section>

          <Section title="Shopify App Credentials">
            {field('Client ID', 'shopify_client_id', '0f89cad51340e6debcca0f03c131fb07', 'text')}
            {field('Client Secret', 'shopify_client_secret', 'shpss_...')}
            <div style={{
              fontSize: 11, color: 'var(--text-muted)', marginBottom: 16,
              padding: '8px 10px', background: 'rgba(124,106,247,0.08)',
              border: '1px solid rgba(124,106,247,0.15)', borderRadius: 6, lineHeight: 1.6,
            }}>
              From Partners Dashboard &rarr; your app &rarr; Settings &rarr; Credentials
            </div>
          </Section>

          <Section title="CJ Dropshipping API">
            <div style={{
              fontSize: 11, color: 'var(--text-muted)', marginBottom: 16,
              padding: '8px 10px', background: 'rgba(52,211,153,0.06)',
              border: '1px solid rgba(52,211,153,0.15)', borderRadius: 6, lineHeight: 1.7,
            }}>
              Get your API key from <strong style={{ color: 'var(--text)' }}>developers.cjdropshipping.com</strong> &rarr; API Access.<br />
              Format: <code style={{ fontSize: 10, background: 'rgba(0,0,0,0.2)', padding: '1px 4px', borderRadius: 3 }}>CJxxxxxxx@api@xxxxxxxxxxxxxxxx</code>
            </div>
            {field('CJ API Key', 'cj_api_key', 'CJxxxxxxx@api@xxxxxxxxxxxxxxxx', 'password')}
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 12, marginTop: -8 }}>
              Or use email + password if you don&apos;t have an API key:
            </div>
            {field('CJ Developer Email', 'cj_email', 'your@email.com', 'text')}
            {field('CJ Developer Password', 'cj_password', '••••••••')}
            {cjTestResult && (
              <div style={{
                marginBottom: 12, padding: '8px 12px', borderRadius: 8, fontSize: 12,
                background: cjTestResult.ok ? 'rgba(52,211,153,0.08)' : 'rgba(248,113,113,0.08)',
                border: `1px solid ${cjTestResult.ok ? 'rgba(52,211,153,0.25)' : 'rgba(248,113,113,0.25)'}`,
                color: cjTestResult.ok ? 'var(--success)' : 'var(--danger)',
                wordBreak: 'break-word',
              }}>
                {cjTestResult.message}
              </div>
            )}
            <button
              onClick={testCjConnection}
              disabled={cjTesting || (!settings.cj_api_key && !settings.cj_email && !settings.cj_password)}
              style={{
                width: '100%', padding: '10px',
                background: 'rgba(52,211,153,0.1)', color: 'var(--success)',
                border: '1px solid rgba(52,211,153,0.25)', borderRadius: 8,
                fontSize: 13, fontWeight: 600, cursor: 'pointer',
                opacity: (!settings.cj_email || !settings.cj_password) ? 0.5 : 1,
              }}
            >
              {cjTesting ? 'Testing...' : 'Save & Test CJ Connection'}
            </button>
          </Section>

          <Section title="Zendrop">
            <div style={{
              fontSize: 11, color: 'var(--text-muted)', marginBottom: 16,
              padding: '8px 10px', background: 'rgba(124,106,247,0.06)',
              border: '1px solid rgba(124,106,247,0.15)', borderRadius: 6, lineHeight: 1.7,
            }}>
              Generate a token at <strong style={{ color: 'var(--text)' }}>app.zendrop.com</strong> &rarr; Settings &rarr; API &rarr; Create Token.<br />
              Select all scopes: <code style={{ fontSize: 10 }}>catalog:read, my_products, orders, stores, billing</code>
            </div>
            {field('Zendrop API Token', 'zendrop_api_key', 'zdp_...')}
            {field('Zendrop API Base URL (optional)', 'zendrop_api_base', 'https://api.zendrop.com/v1')}
            {zendropTestResult && (
              <div style={{
                marginBottom: 12, padding: '8px 12px', borderRadius: 8, fontSize: 12,
                background: zendropTestResult.ok ? 'rgba(52,211,153,0.08)' : 'rgba(248,113,113,0.08)',
                border: `1px solid ${zendropTestResult.ok ? 'rgba(52,211,153,0.25)' : 'rgba(248,113,113,0.25)'}`,
                color: zendropTestResult.ok ? 'var(--success)' : 'var(--danger)',
              }}>
                {zendropTestResult.message}
              </div>
            )}
            <button
              onClick={testZendropConnection}
              disabled={zendropTesting || !settings.zendrop_api_key}
              style={{
                width: '100%', padding: '10px',
                background: 'rgba(124,106,247,0.1)', color: '#7c6af7',
                border: '1px solid rgba(124,106,247,0.25)', borderRadius: 8,
                fontSize: 13, fontWeight: 600, cursor: 'pointer',
                opacity: !settings.zendrop_api_key ? 0.5 : 1,
              }}
            >
              {zendropTesting ? 'Testing...' : 'Save & Test Zendrop Connection'}
            </button>
          </Section>

          <Section title="Product Trends API">
            <div style={{
              fontSize: 11, color: 'var(--text-muted)', marginBottom: 16,
              padding: '8px 10px', background: 'rgba(251,191,36,0.06)',
              border: '1px solid rgba(251,191,36,0.2)', borderRadius: 6, lineHeight: 1.7,
            }}>
              <strong style={{ color: 'var(--text)' }}>SerpAPI</strong> — Real Google Trends data. Free tier: 250 searches/month.<br />
              Sign up free at <strong style={{ color: 'var(--text)' }}>serpapi.com</strong> — no credit card needed.<br />
              <strong style={{ color: 'var(--text)' }}>eBay App ID</strong> — Listing count as demand proxy. Completely free.<br />
              Sign up at <strong style={{ color: 'var(--text)' }}>developer.ebay.com</strong> — instant approval.
            </div>
            {field('SerpAPI Key', 'serpapi_key', 'Get free at serpapi.com — 250 searches/month')}
            {field('eBay App ID (Client ID)', 'ebay_app_id', 'Get free at developer.ebay.com', 'text')}
          </Section>

          <Section title="AI API Keys">
            {field('Claude API Key', 'claude_api_key', 'sk-ant-...')}
            {field('OpenAI API Key', 'openai_api_key', 'sk-...')}
            {field('Gemini API Key', 'gemini_api_key', 'AIza...')}
            <div style={{
              fontSize: 11, color: 'var(--text-muted)', marginBottom: 16, marginTop: -8,
              padding: '7px 10px', background: 'rgba(52,211,153,0.06)',
              border: '1px solid rgba(52,211,153,0.15)', borderRadius: 6, lineHeight: 1.6,
            }}>
              Gemini is FREE — get a key at{' '}
              <strong style={{ color: 'var(--text)' }}>aistudio.google.com</strong>
              {' '}(must start with <code>AIza</code>)
            </div>
            {field('Pexels API Key (for real photos)', 'pexels_api_key', 'Get free key at pexels.com/api')}
            <div style={{
              fontSize: 11, color: 'var(--text-muted)', marginBottom: 16, marginTop: -8,
              padding: '7px 10px', background: 'rgba(91,154,245,0.06)',
              border: '1px solid rgba(91,154,245,0.15)', borderRadius: 6, lineHeight: 1.6,
            }}>
              Pexels is FREE — get a key at{' '}
              <strong style={{ color: 'var(--text)' }}>pexels.com/api</strong>
              {' '}. Without this, themes are generated without real photos.
            </div>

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

            <button onClick={saveSettings} style={{
              width: '100%', padding: '12px',
              background: saved ? 'rgba(52,211,153,0.15)' : 'linear-gradient(135deg, var(--accent), var(--accent-2))',
              color: saved ? 'var(--success)' : '#fff',
              border: saved ? '1px solid rgba(52,211,153,0.3)' : 'none',
              borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer',
            }}>
              {saved ? 'Saved!' : 'Save All Keys'}
            </button>
          </Section>
        </div>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<div style={{ padding: 40, color: 'var(--text-muted)' }}>Loading...</div>}>
      <SettingsInner />
    </Suspense>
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
