'use client';
import { useState, useEffect } from 'react';

const NICHES = [
  'Pet Products', 'Home & Garden', 'Beauty & Skincare', 'Fitness & Sports',
  'Tech Gadgets', 'Baby & Kids', 'Fashion & Accessories', 'Kitchen & Cooking',
  'Outdoor & Camping', 'Car Accessories',
];

const AI_VENDORS = [
  { id: 'gemini-flash', label: 'Gemini 2.0 Flash', badge: 'FREE', color: '#34d399' },
  { id: 'gpt4o-mini',  label: 'GPT-4o Mini',      badge: '$0.0002/gen', color: '#5b9af5' },
  { id: 'claude-haiku',label: 'Claude Haiku 4.5',  badge: '$0.0003/gen', color: '#7c6af7' },
  { id: 'openai',      label: 'GPT-4o',            badge: '$0.003/gen',  color: '#7878a0' },
  { id: 'claude',      label: 'Claude Sonnet',     badge: '$0.004/gen',  color: '#7878a0' },
  { id: 'gemini',      label: 'Gemini 1.5 Pro',    badge: '$0.0004/gen', color: '#7878a0' },
];

interface Store {
  id: number;
  name: string;
  shop_domain: string;
}

interface GeneratedDesign {
  storeName: string;
  tagline: string;
  colors: { primary: string; secondary: string; accent: string };
  font: string;
  heroHeadline: string;
  heroSub: string;
  aboutText: string;
  productDescStyle: string;
  cta: string;
}

export default function WebsiteBuilderPage() {
  const [stores, setStores] = useState<Store[]>([]);
  const [selectedStore, setSelectedStore] = useState('');
  const [niche, setNiche] = useState('');
  const [customNiche, setCustomNiche] = useState('');
  const [vendor, setVendor] = useState('gemini-flash');
  const [generating, setGenerating] = useState(false);
  const [design, setDesign] = useState<GeneratedDesign | null>(null);
  const [applying, setApplying] = useState(false);
  const [applyResult, setApplyResult] = useState('');
  const [genError, setGenError] = useState('');

  useEffect(() => {
    fetch('/api/shopify/stores').then(r => r.json()).then(d => {
      setStores(Array.isArray(d) ? d : []);
      if (d.length > 0) setSelectedStore(String(d[0].id));
    });
  }, []);

  async function generate() {
    const activeNiche = customNiche || niche;
    if (!activeNiche) return alert('Pick a niche first');
    if (!selectedStore) return alert('Connect a Shopify store in Settings first');

    setGenerating(true);
    setDesign(null);
    setApplyResult('');
    setGenError('');

    try {
      const res = await fetch('/api/ai/design', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ niche: activeNiche, vendor, storeId: selectedStore }),
      });
      const data = await res.json();
      if (!res.ok || data.error) {
        setGenError(data.error || 'Generation failed');
      } else {
        setDesign(data.design || null);
      }
    } catch {
      setGenError('Network error — failed to reach generation API');
    } finally {
      setGenerating(false);
    }
  }

  async function applyToShopify() {
    if (!design) return;
    setApplying(true);
    setApplyResult('');
    const res = await fetch('/api/ai/apply-design', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ design, storeId: selectedStore }),
    });
    const data = await res.json();
    setApplyResult(data.ok ? 'Applied to Shopify successfully!' : (data.error || 'Failed to apply'));
    setApplying(false);
  }

  return (
    <div>
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, margin: '0 0 4px' }}>AI Website Builder</h1>
        <p style={{ color: 'var(--text-muted)', fontSize: 14, margin: 0 }}>Generate a complete Shopify store design with AI based on your niche</p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24 }}>
        {/* Config panel */}
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24 }}>
          <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 20 }}>Configure</div>

          <div style={{ marginBottom: 18 }}>
            <label style={labelStyle}>Shopify Store</label>
            {stores.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--danger)', padding: '10px 0' }}>
                No stores connected. Add one in Settings first.
              </div>
            ) : (
              <select value={selectedStore} onChange={e => setSelectedStore(e.target.value)} style={selectStyle}>
                {stores.map(s => <option key={s.id} value={s.id}>{s.name} ({s.shop_domain})</option>)}
              </select>
            )}
          </div>

          <div style={{ marginBottom: 18 }}>
            <label style={labelStyle}>Niche</label>
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
              {NICHES.map(n => (
                <button
                  key={n}
                  onClick={() => { setNiche(n); setCustomNiche(''); }}
                  style={{
                    padding: '6px 12px', borderRadius: 99, fontSize: 12,
                    border: '1px solid var(--border)', cursor: 'pointer',
                    background: niche === n ? 'var(--accent)' : 'var(--surface-2)',
                    color: niche === n ? '#fff' : 'var(--text-muted)',
                  }}
                >{n}</button>
              ))}
            </div>
            <input
              placeholder="Or type a custom niche..."
              value={customNiche}
              onChange={e => { setCustomNiche(e.target.value); setNiche(''); }}
              style={{ ...selectStyle, marginTop: 4 }}
            />
          </div>

          <div style={{ marginBottom: 24 }}>
            <label style={labelStyle}>AI Model</label>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {AI_VENDORS.map(v => (
                <label key={v.id} onClick={() => setVendor(v.id)} style={{
                  display: 'flex', alignItems: 'center', justifyContent: 'space-between',
                  padding: '9px 12px', borderRadius: 8, cursor: 'pointer',
                  border: `1px solid ${vendor === v.id ? 'rgba(124,106,247,0.4)' : 'var(--border)'}`,
                  background: vendor === v.id ? 'rgba(124,106,247,0.08)' : 'var(--surface-2)',
                  transition: 'all 0.15s',
                }}>
                  <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
                    <input type="radio" name="vendor" value={v.id} checked={vendor === v.id}
                      onChange={() => setVendor(v.id)} style={{ accentColor: 'var(--accent)' }} />
                    <span style={{ fontSize: 13, fontWeight: vendor === v.id ? 600 : 400 }}>{v.label}</span>
                  </div>
                  <span style={{
                    fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 99,
                    background: v.badge === 'FREE' ? 'rgba(52,211,153,0.15)' : 'rgba(120,120,160,0.12)',
                    color: v.badge === 'FREE' ? '#34d399' : 'var(--text-muted)',
                    letterSpacing: '0.03em',
                  }}>{v.badge}</span>
                </label>
              ))}
            </div>
          </div>

          <button
            onClick={generate}
            disabled={generating || stores.length === 0}
            style={{
              width: '100%', padding: '13px',
              background: 'linear-gradient(135deg, var(--accent), var(--accent-2))',
              color: '#fff', border: 'none', borderRadius: 8,
              fontSize: 15, fontWeight: 600, cursor: 'pointer',
              opacity: (generating || stores.length === 0) ? 0.6 : 1,
            }}
          >
            {generating ? 'Generating design...' : 'Generate Website Design'}
          </button>

          {genError && (
            <div style={{
              marginTop: 12, padding: '12px 14px', borderRadius: 8,
              background: 'rgba(248,113,113,0.1)', border: '1px solid rgba(248,113,113,0.3)',
              color: 'var(--danger)', fontSize: 13, lineHeight: 1.5,
            }}>
              {genError}
              {genError.toLowerCase().includes('gemini') && (
                <div style={{ marginTop: 6, fontSize: 12, color: 'var(--text-muted)' }}>
                  Get a free Gemini API key at{' '}
                  <span style={{ color: 'var(--accent)' }}>aistudio.google.com</span>
                  {' '}— valid keys start with <code>AIza</code>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Preview panel */}
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24 }}>
          <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 20 }}>Preview</div>

          {!design && !generating && (
            <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-muted)' }}>
              <div style={{ fontSize: 40, marginBottom: 12 }}>◧</div>
              <div>Configure and generate to see the design here</div>
            </div>
          )}

          {generating && (
            <div style={{ textAlign: 'center', padding: '60px 20px', color: 'var(--text-muted)' }}>
              <div style={{ fontSize: 14 }}>AI is designing your store...</div>
            </div>
          )}

          {design && (
            <div>
              {/* Color swatches */}
              <div style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 8 }}>Color Palette</div>
                <div style={{ display: 'flex', gap: 8 }}>
                  {Object.entries(design.colors).map(([k, v]) => (
                    <div key={k} style={{ textAlign: 'center' }}>
                      <div style={{ width: 40, height: 40, borderRadius: 8, background: v, marginBottom: 4 }} />
                      <div style={{ fontSize: 10, color: 'var(--text-muted)', textTransform: 'capitalize' }}>{k}</div>
                    </div>
                  ))}
                </div>
              </div>

              <div style={{ borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border)', marginBottom: 16 }}>
                {/* Fake hero */}
                <div style={{
                  padding: 24, textAlign: 'center',
                  background: `linear-gradient(135deg, ${design.colors.primary}, ${design.colors.secondary})`,
                }}>
                  <div style={{ fontSize: 22, fontWeight: 800, color: '#fff', marginBottom: 8 }}>{design.storeName}</div>
                  <div style={{ fontSize: 14, color: 'rgba(255,255,255,0.85)', marginBottom: 6 }}>{design.tagline}</div>
                  <div style={{ fontSize: 18, fontWeight: 700, color: '#fff', marginBottom: 4 }}>{design.heroHeadline}</div>
                  <div style={{ fontSize: 13, color: 'rgba(255,255,255,0.8)', marginBottom: 16 }}>{design.heroSub}</div>
                  <button style={{
                    padding: '10px 24px', borderRadius: 999,
                    background: design.colors.accent, color: '#fff',
                    border: 'none', fontWeight: 700, fontSize: 14,
                  }}>{design.cta}</button>
                </div>
                <div style={{ padding: 16, background: '#fff', color: '#333' }}>
                  <div style={{ fontSize: 12, marginBottom: 4, fontWeight: 600 }}>About</div>
                  <div style={{ fontSize: 12, lineHeight: 1.5 }}>{design.aboutText}</div>
                </div>
              </div>

              <div style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4 }}>Product Description Style</div>
                <div style={{ fontSize: 13, padding: '10px 14px', background: 'var(--surface-2)', borderRadius: 8 }}>
                  {design.productDescStyle}
                </div>
              </div>

              <button
                onClick={applyToShopify}
                disabled={applying}
                style={{
                  width: '100%', padding: '12px',
                  background: applying ? 'var(--surface-2)' : 'rgba(52,211,153,0.15)',
                  color: 'var(--success)', border: '1px solid rgba(52,211,153,0.3)',
                  borderRadius: 8, fontSize: 14, fontWeight: 600, cursor: 'pointer',
                }}
              >
                {applying ? 'Applying...' : 'Apply to Shopify Store'}
              </button>

              {applyResult && (
                <div style={{
                  marginTop: 12, padding: '10px 14px', borderRadius: 8, fontSize: 13,
                  background: applyResult.includes('success') ? 'rgba(52,211,153,0.1)' : 'rgba(248,113,113,0.1)',
                  color: applyResult.includes('success') ? 'var(--success)' : 'var(--danger)',
                  border: `1px solid ${applyResult.includes('success') ? 'rgba(52,211,153,0.3)' : 'rgba(248,113,113,0.3)'}`,
                }}>
                  {applyResult}
                </div>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

const labelStyle: React.CSSProperties = {
  display: 'block', fontSize: 13, fontWeight: 500,
  color: 'var(--text-muted)', marginBottom: 8,
};
const selectStyle: React.CSSProperties = {
  width: '100%', padding: '10px 14px',
  background: 'var(--surface-2)', border: '1px solid var(--border)',
  color: 'var(--text)', borderRadius: 8, fontSize: 13, outline: 'none',
};
