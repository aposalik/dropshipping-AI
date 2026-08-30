'use client';
import { useState, useEffect } from 'react';
import { useSearchParams } from 'next/navigation';
import { Suspense } from 'react';
import { useTranslation } from '@/lib/i18n';
import TopBar from '@/components/TopBar';
import { CheckCircle, AlertTriangle, Store, Key, Zap, Globe, BarChart3, Image } from 'lucide-react';

interface StoreData {
  id: number;
  name: string;
  shop_domain: string;
  active: number;
  created_at: string;
}

interface Settings {
  claude_api_key?: string;
  openai_api_key?: string;
  fal_api_key?: string;
  elevenlabs_api_key?: string;
  elevenlabs_voice_id?: string;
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
  apify_api_token?: string;
  meta_ads_token?: string;
  cloudinary_cloud_name?: string;
  cloudinary_api_key?: string;
  cloudinary_api_secret?: string;
  replicate_api_key?: string;
}

function SettingsInner() {
  const searchParams = useSearchParams();
  const successMsg = searchParams.get('success');
  const errorMsg = searchParams.get('error');

  const [stores, setStores] = useState<StoreData[]>([]);
  const [settings, setSettings] = useState<Settings>({});
  const [saved, setSaved] = useState(false);
  const [testResult, setTestResult] = useState<Record<number, string>>({});
  const [metaTestResult, setMetaTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [metaTesting, setMetaTesting] = useState(false);
  const [cjTestResult, setCjTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [cjTesting, setCjTesting] = useState(false);
  const [zendropTestResult, setZendropTestResult] = useState<{ ok: boolean; message: string } | null>(null);
  const [zendropTesting, setZendropTesting] = useState(false);

  const [shopDomain, setShopDomain] = useState('');
  const [storeName, setStoreName] = useState('');
  const [credsSaved, setCredsSaved] = useState(false);

  const [manualMode, setManualMode] = useState(false);
  const [manualStore, setManualStore] = useState({ name: '', shop_domain: '', access_token: '' });
  const [manualError, setManualError] = useState('');
  const [manualLoading, setManualLoading] = useState(false);

  useEffect(() => {
    fetch('/api/shopify/stores').then(r => r.json()).then(d => setStores(Array.isArray(d) ? d : []));
    fetch('/api/settings').then(r => r.json()).then(d => setSettings(d || {}));
  }, [successMsg]);

  async function testCjConnection() {
    setCjTesting(true); setCjTestResult(null);
    await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cj_api_key: settings.cj_api_key, cj_email: settings.cj_email, cj_password: settings.cj_password }) });
    const res = await fetch('/api/cj/test');
    const data = await res.json();
    setCjTestResult(data.ok
      ? { ok: true, message: `Connected as ${data.email} — ${data.searchTest?.total ?? 0} products found` }
      : { ok: false, message: `[${data.step}] ${data.error ?? data.message ?? 'Failed'} (HTTP ${data.httpStatus ?? '?'})` });
    setCjTesting(false);
  }

  async function testZendropConnection() {
    setZendropTesting(true); setZendropTestResult(null);
    await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ zendrop_api_key: settings.zendrop_api_key, zendrop_api_base: settings.zendrop_api_base || null }) });
    const res = await fetch('/api/zendrop/test');
    const data = await res.json();
    let message = data.ok ? (data.message ?? 'Connected successfully') : (data.error ?? 'Connection failed');
    if (!data.ok && data.probeResults) {
      const statuses = (data.probeResults as { base: string; status: number | null }[]).map(r => `${r.base.replace('https://', '')}: ${r.status ?? 'err'}`).join(' | ');
      message += ` [${statuses}]`;
    }
    setZendropTestResult({ ok: !!data.ok, message });
    setZendropTesting(false);
  }

  async function testMetaConnection() {
    setMetaTesting(true); setMetaTestResult(null);
    await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ meta_account_id: settings.meta_account_id, meta_system_user_token: settings.meta_system_user_token }) });
    const res = await fetch('/api/meta/campaigns?date_preset=last_7d');
    const data = await res.json();
    setMetaTestResult(res.ok
      ? { ok: true, message: `Connected — ${(data.campaigns as unknown[]).length} campaigns found` }
      : { ok: false, message: data.error || 'Connection failed' });
    setMetaTesting(false);
  }

  async function saveSettings() {
    await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(settings) });
    setSaved(true);
    setTimeout(() => setSaved(false), 2500);
  }

  async function addManualStore() {
    setManualLoading(true); setManualError('');
    const res = await fetch('/api/shopify/stores', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(manualStore) });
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
    if (!settings.shopify_client_id || !settings.shopify_client_secret) { alert('Save Client ID and Client Secret first'); return; }
    if (!shopDomain) { alert('Enter your shop domain'); return; }
    await fetch('/api/settings', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ shopify_client_id: settings.shopify_client_id, shopify_client_secret: settings.shopify_client_secret }) });
    setCredsSaved(true);
    const domain = shopDomain.replace(/^https?:\/\//, '').replace(/\/$/, '');
    const name = storeName || domain;
    window.location.href = `/api/shopify/install?shop=${domain}&name=${encodeURIComponent(name)}`;
  }

  async function testStore(store: StoreData) {
    setTestResult(prev => ({ ...prev, [store.id]: 'Testing...' }));
    const res = await fetch('/api/shopify/test-by-id', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ storeId: store.id }) });
    const data = await res.json();
    setTestResult(prev => ({ ...prev, [store.id]: data.ok ? `Connected: ${data.shop?.name}` : `Failed: ${data.error}` }));
  }

  const field = (label: string, key: keyof Settings, placeholder: string, type = 'password') => (
    <div className="mb-4">
      <label className="s-label">{label}</label>
      <input
        type={type}
        value={settings[key] || ''}
        onChange={e => setSettings(prev => ({ ...prev, [key]: e.target.value }))}
        placeholder={placeholder}
        className="s-input"
      />
    </div>
  );

  const { t } = useTranslation();

  function TestResult({ result }: { result: { ok: boolean; message: string } | null }) {
    if (!result) return null;
    return (
      <div className={`text-xs rounded-lg py-2 px-3 mb-3 ${result.ok ? 's-badge-success' : 's-badge-danger'}`}
        style={{ display: 'block', background: result.ok ? 'var(--success-light)' : 'var(--danger-light)', fontSize: 12, wordBreak: 'break-word' }}>
        {result.ok ? <CheckCircle size={14} className="inline mr-1.5 -mt-0.5" /> : <AlertTriangle size={14} className="inline mr-1.5 -mt-0.5" />}
        {result.message}
      </div>
    );
  }

  function TestButton({ label, onClick, disabled, testing }: { label: string; onClick: () => void; disabled: boolean; testing: boolean }) {
    return (
      <button onClick={onClick} disabled={disabled || testing} className="s-btn s-btn-accent-outline w-full">
        {testing ? 'Testing...' : label}
      </button>
    );
  }

  return (
    <div>
      <TopBar title={t('settings.title')} subtitle={t('settings.subtitle')} />
      <div className="p-6">

        {/* Status banners */}
        {successMsg === 'connected' && (
          <div className="mb-5 p-3 rounded-lg text-sm font-medium" style={{ background: 'var(--success-light)', border: '1px solid rgba(52,211,153,0.3)', color: 'var(--success)' }}>
            <CheckCircle size={16} className="inline mr-2 -mt-0.5" />
            Store connected successfully! It will now appear in your dashboard.
          </div>
        )}
        {errorMsg && (
          <div className="mb-5 p-3 rounded-lg text-sm" style={{ background: 'var(--danger-light)', border: '1px solid rgba(248,113,113,0.3)', color: 'var(--danger)' }}>
            <AlertTriangle size={16} className="inline mr-2 -mt-0.5" />
            Connection error: {errorMsg}. Make sure the redirect URL is added in your Shopify app config.
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">

          {/* ── LEFT COLUMN: Stores ── */}
          <div className="space-y-5">
            <Section icon={<Store size={16} />} title="Shopify Stores">
              {stores.length > 0 && stores.map(store => (
                <div key={store.id} className="flex items-center justify-between rounded-lg p-3.5 mb-2" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
                  <div>
                    <div className="font-semibold text-sm" style={{ color: 'var(--text)' }}>{store.name}</div>
                    <div className="text-xs" style={{ color: 'var(--text-muted)' }}>{store.shop_domain}</div>
                  </div>
                  <button onClick={() => testStore(store)} className="s-btn s-btn-secondary s-btn-xs">Test</button>
                  {testResult[store.id] && (
                    <div className={`text-xs mt-2 py-1.5 px-2.5 rounded-md w-full ${testResult[store.id].startsWith('Connected') ? 's-badge-success' : 's-badge-danger'}`}
                      style={{ display: 'block', background: testResult[store.id].startsWith('Connected') ? 'var(--success-light)' : 'var(--danger-light)', marginTop: 8 }}>
                      {testResult[store.id]}
                    </div>
                  )}
                </div>
              ))}

              {/* Manual token entry */}
              <div className="mb-3">
                <button onClick={() => setManualMode(m => !m)} className={`s-btn w-full ${manualMode ? 's-btn-accent-outline' : 's-btn-secondary'}`} style={{ fontSize: 13 }}>
                  {manualMode ? 'Hide' : 'I have the access token — add manually'}
                </button>
                {manualMode && (
                  <div className="mt-2 p-4 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px solid var(--border)' }}>
                    <div className="mb-3">
                      <label className="s-label">Store Name</label>
                      <input value={manualStore.name} onChange={e => setManualStore(p => ({ ...p, name: e.target.value }))} className="s-input" placeholder="Pawsy Market" />
                    </div>
                    <div className="mb-3">
                      <label className="s-label">Shop Domain</label>
                      <input value={manualStore.shop_domain} onChange={e => setManualStore(p => ({ ...p, shop_domain: e.target.value }))} className="s-input" placeholder="pawsymarket-store.myshopify.com" />
                    </div>
                    <div className="mb-4">
                      <label className="s-label">Admin API Access Token</label>
                      <input type="password" value={manualStore.access_token} onChange={e => setManualStore(p => ({ ...p, access_token: e.target.value }))} className="s-input" placeholder="shpat_xxxxxxxxxxxxxxxxxxxx" />
                    </div>
                    {manualError && <div className="text-xs mb-3" style={{ color: 'var(--danger)' }}>{manualError}</div>}
                    <button onClick={addManualStore} disabled={manualLoading || !manualStore.name || !manualStore.shop_domain || !manualStore.access_token} className="s-btn s-btn-primary w-full">
                      {manualLoading ? 'Connecting...' : 'Add Store'}
                    </button>
                  </div>
                )}
              </div>

              {/* Connect via OAuth */}
              <div className="p-4 rounded-lg" style={{ background: 'var(--surface-2)', border: '1px dashed var(--border)' }}>
                <div className="font-semibold text-sm mb-1" style={{ color: 'var(--text)' }}>Connect a Store</div>
                <div className="s-info mb-4">
                  <strong>Step 1:</strong> Save your Client ID + Secret below (right panel)<br />
                  <strong>Step 2:</strong> In your Shopify app config, add this redirect URL:<br />
                  <code>http://100.117.235.76:3030/api/shopify/callback</code><br />
                  <strong>Step 3:</strong> Fill in below and click Connect
                </div>
                <div className="mb-3">
                  <label className="s-label">Store Name (optional)</label>
                  <input value={storeName} onChange={e => setStoreName(e.target.value)} className="s-input" placeholder="Pawsy Market" />
                </div>
                <div className="mb-4">
                  <label className="s-label">Shop Domain <span style={{ color: 'var(--danger)' }}>*</span></label>
                  <input value={shopDomain} onChange={e => setShopDomain(e.target.value)} className="s-input" placeholder="pawsymarket-store.myshopify.com" />
                </div>
                <button onClick={saveCredsAndConnect} disabled={!shopDomain || !settings.shopify_client_id || !settings.shopify_client_secret}
                  className="s-btn s-btn-primary w-full" style={{ background: 'linear-gradient(135deg, #96C93D, #00B09B)' }}>
                  Connect Store via Shopify OAuth
                </button>
                {(!settings.shopify_client_id || !settings.shopify_client_secret) && (
                  <div className="text-xs text-center mt-2" style={{ color: 'var(--warning)' }}>
                    Fill in Client ID + Client Secret in the right panel first, then click Save
                  </div>
                )}
              </div>
            </Section>
          </div>

          {/* ── RIGHT COLUMN: API Keys ── */}
          <div className="space-y-5">
            <Section icon={<Globe size={16} />} title="Meta Ads (Facebook & Instagram)">
              <div className="s-info mb-4">
                Get these from <strong>Business Manager</strong> → System Users → Generate Token
                (scopes: <code>ads_management, ads_read</code>)
              </div>
              {field('Ad Account ID', 'meta_account_id', 'act_123456789', 'text')}
              {field('System User Token', 'meta_system_user_token', 'EAAxxxxxxxxxxxxxxx')}
              <TestResult result={metaTestResult} />
              <TestButton label="Save & Test Connection" onClick={testMetaConnection} disabled={!settings.meta_account_id || !settings.meta_system_user_token} testing={metaTesting} />
            </Section>

            <Section icon={<Store size={16} />} title="Shopify App Credentials">
              {field('Client ID', 'shopify_client_id', '0f89cad51340e6debcca0f03c131fb07', 'text')}
              {field('Client Secret', 'shopify_client_secret', 'shpss_...')}
              <div className="s-info">From Partners Dashboard → your app → Settings → Credentials</div>
            </Section>

            <Section icon={<Zap size={16} />} title="CJ Dropshipping API">
              <div className="s-info mb-4">
                Get your API key from <strong>developers.cjdropshipping.com</strong> → API Access.<br />
                Format: <code>CJxxxxxxx@api@xxxxxxxxxxxxxxxx</code>
              </div>
              {field('CJ API Key', 'cj_api_key', 'CJxxxxxxx@api@xxxxxxxxxxxxxxxx', 'password')}
              <div className="text-xs mb-3 -mt-2" style={{ color: 'var(--text-muted)' }}>Or use email + password if you don&apos;t have an API key:</div>
              {field('CJ Developer Email', 'cj_email', 'your@email.com', 'text')}
              {field('CJ Developer Password', 'cj_password', '••••••••')}
              <TestResult result={cjTestResult} />
              <TestButton label="Save & Test CJ Connection" onClick={testCjConnection} disabled={!settings.cj_email && !settings.cj_password && !settings.cj_api_key} testing={cjTesting} />
            </Section>

            <Section icon={<Zap size={16} />} title="Zendrop">
              <div className="s-info mb-4">
                Generate a token at <strong>app.zendrop.com</strong> → Settings → API → Create Token.<br />
                Select all scopes: <code>catalog:read, my_products, orders, stores, billing</code>
              </div>
              {field('Zendrop API Token', 'zendrop_api_key', 'zdp_...')}
              {field('Zendrop API Base URL (optional)', 'zendrop_api_base', 'https://api.zendrop.com/v1')}
              <TestResult result={zendropTestResult} />
              <TestButton label="Save & Test Zendrop Connection" onClick={testZendropConnection} disabled={!settings.zendrop_api_key} testing={zendropTesting} />
            </Section>

            <Section icon={<BarChart3 size={16} />} title="Niche Scraper (Apify)">
              <div className="s-info mb-4">
                Powers TikTok Search, TikTok Shop, and Instagram Reels scraping.<br />
                Get your API token at <strong>console.apify.com</strong> → Settings → Integrations → API tokens.
              </div>
              {field('Apify API Token', 'apify_api_token', 'apify_api_...')}
              <div className="s-info -mt-2">
                <strong>Actors used:</strong><br />
                TikTok Videos: <code>GdWCkxBtKWOsKjdch</code><br />
                TikTok Shop: <code>pratikdani/tiktok-shop-scraper</code> ($25/1K)<br />
                Instagram: <code>apify/instagram-scraper</code> ($1.50/1K)
              </div>
            </Section>

            <Section icon={<Globe size={16} />} title="Meta Ad Library">
              <div className="s-info mb-4">
                Powers the <strong>Meta Ads</strong> source in Niche Scraper.<br />
                Uses the official Meta Ad Library API — no proxy needed.<br />
                Generate a token at <strong>developers.facebook.com</strong> → Tools → Graph API Explorer, then select your app and request <code>ads_read</code> scope.
              </div>
              {field('Meta Ads Access Token', 'meta_ads_token', 'EAAS...')}
            </Section>

            <Section icon={<BarChart3 size={16} />} title="Product Trends API">
              <div className="s-info mb-4">
                <strong>SerpAPI</strong> — Real Google Trends data. Free tier: 250 searches/month.<br />
                Sign up free at <strong>serpapi.com</strong> — no credit card needed.<br />
                <strong>eBay App ID</strong> — Listing count as demand proxy. Completely free.<br />
                Sign up at <strong>developer.ebay.com</strong> — instant approval.
              </div>
              {field('SerpAPI Key', 'serpapi_key', 'Get free at serpapi.com — 250 searches/month')}
              {field('eBay App ID (Client ID)', 'ebay_app_id', 'Get free at developer.ebay.com', 'text')}
            </Section>

            <Section icon={<Key size={16} />} title="AI API Keys">
              {field('Claude API Key', 'claude_api_key', 'sk-ant-...')}
              {field('OpenAI API Key (GPT Image 2 + analysis)', 'openai_api_key', 'sk-...')}
              <div className="s-info mb-4 -mt-2">Used for GPT Image 2 (avatar generation + compositing) and product analysis.</div>
              {field('fal.ai API Key (Seedance 2.0 video)', 'fal_api_key', 'key-...')}
              <div className="s-info mb-4 -mt-2">
                <strong>Required for video generation (Seedance 2.0, Kling fal.ai).</strong><br />
                Get a key at <strong>fal.ai</strong> → Dashboard → API Keys. Pricing: ~$0.30/sec of video.
              </div>
              {field('Replicate API Key (Kling Replicate + Imagen 4 Ultra)', 'replicate_api_key', 'r8_...')}
              <div className="s-info mb-4 -mt-2">
                Required for <strong>Kling 1.6 Std (Replicate)</strong> video model and <strong>Imagen 4 Ultra</strong> image model.<br />
                Get a key at <strong>replicate.com</strong> → Account → API Tokens.
              </div>
              {field('ElevenLabs API Key (voiceover)', 'elevenlabs_api_key', 'sk_...')}
              {field('ElevenLabs Voice ID (optional)', 'elevenlabs_voice_id', 'pNInz6obpgDQGcFmaJgB — default: Adam', 'text')}
              {field('Gemini API Key', 'gemini_api_key', 'AIza...')}
              <div className="s-info mb-4 -mt-2">
                Gemini is FREE — get a key at <strong>aistudio.google.com</strong> (must start with <code>AIza</code>)
              </div>
              {field('Pexels API Key (for real photos)', 'pexels_api_key', 'Get free key at pexels.com/api')}
              <div className="s-info mb-4 -mt-2">
                Pexels is FREE — get a key at <strong>pexels.com/api</strong>. Without this, themes are generated without real photos.
              </div>
            </Section>

            <Section icon={<Image size={16} />} title="Cloudinary (Media Storage)">
              {field('Cloud Name', 'cloudinary_cloud_name', 'my-cloud-name', 'text')}
              {field('API Key', 'cloudinary_api_key', '123456789012345', 'text')}
              {field('API Secret', 'cloudinary_api_secret', 'xxxxxxxxxxxxxxxxxxxxxxxx')}
              <div className="s-info -mt-2">
                Used by <strong>Viral2Viral</strong> to store reference videos. Free tier: 25GB. Get credentials at <strong>cloudinary.com</strong> → Dashboard.
              </div>
            </Section>

            <Section icon={<Zap size={16} />} title="Default AI Vendor">
              <div className="mb-4">
                <label className="s-label">Preferred Provider</label>
                <select
                  value={settings.default_ai_vendor || 'claude'}
                  onChange={e => setSettings(prev => ({ ...prev, default_ai_vendor: e.target.value }))}
                  className="s-input"
                >
                  <option value="claude">Claude (Anthropic)</option>
                  <option value="openai">GPT-4o (OpenAI)</option>
                  <option value="gemini">Gemini (Google)</option>
                </select>
              </div>
            </Section>

            {/* Save All */}
            <button onClick={saveSettings} className={`s-btn w-full ${saved ? 's-btn-accent-outline' : 's-btn-primary'}`} style={{ padding: '12px 20px', fontSize: 15 }}>
              {saved ? (
                <><CheckCircle size={18} /> Saved!</>
              ) : (
                'Save All Keys'
              )}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}

export default function SettingsPage() {
  return (
    <Suspense fallback={<div className="p-10" style={{ color: 'var(--text-muted)' }}>Loading...</div>}>
      <SettingsInner />
    </Suspense>
  );
}

function Section({ title, icon, children }: { title: string; icon?: React.ReactNode; children: React.ReactNode }) {
  return (
    <div className="s-card">
      <div className="s-card-header flex items-center gap-2">
        {icon && <span style={{ color: 'var(--text-muted)' }}>{icon}</span>}
        {title}
      </div>
      {children}
    </div>
  );
}
