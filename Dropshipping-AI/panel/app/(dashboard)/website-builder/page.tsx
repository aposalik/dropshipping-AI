'use client';
import { useState, useEffect, useRef } from 'react';

const NICHES = [
  'Pet Products', 'Home & Garden', 'Beauty & Skincare', 'Fitness & Sports',
  'Tech Gadgets', 'Baby & Kids', 'Fashion & Accessories', 'Kitchen & Cooking',
  'Outdoor & Camping', 'Car Accessories', 'Jewelry', 'Health & Wellness',
];

interface Store { id: number; name: string; shop_domain: string; }
interface Theme { file: string; displayName: string; }

interface GeneratedResult {
  themeId: number;
  themeName: string;
  themeEditorUrl: string;
  filesUploaded: number;
  ai: {
    storeName: string; tagline: string; heroHeadline: string; heroSubtext: string;
    aboutText: string; cta: string; productDescriptionStyle: string; font: string;
    colors: { primary: string; secondary: string; accent: string; text: string; background: string; buttonText: string };
  };
}

export default function WebsiteBuilderPage() {
  const [stores, setStores] = useState<Store[]>([]);
  const [selectedStore, setSelectedStore] = useState('');
  const [themes, setThemes] = useState<Theme[]>([]);
  const [selectedTheme, setSelectedTheme] = useState('');
  const [uploadingTheme, setUploadingTheme] = useState(false);
  const [uploadMsg, setUploadMsg] = useState('');
  const [niche, setNiche] = useState('');
  const [customNiche, setCustomNiche] = useState('');
  const [description, setDescription] = useState('');
  const [enhancing, setEnhancing] = useState(false);
  const [generating, setGenerating] = useState(false);
  const [result, setResult] = useState<GeneratedResult | null>(null);
  const [error, setError] = useState('');
  const [step, setStep] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);
  const dropRef = useRef<HTMLDivElement>(null);
  const stepTimers = useRef<ReturnType<typeof setTimeout>[]>([]);

  useEffect(() => {
    fetch('/api/shopify/stores').then(r => r.json()).then(d => {
      const arr = Array.isArray(d) ? d : [];
      setStores(arr);
      if (arr.length > 0) setSelectedStore(String(arr[0].id));
    });
    loadThemes();
  }, []);

  async function loadThemes() {
    const res = await fetch('/api/themes/list').then(r => r.json());
    const arr = Array.isArray(res) ? res : [];
    setThemes(arr);
    if (arr.length > 0) setSelectedTheme(arr[0].file);
  }

  async function uploadTheme(file: File) {
    if (!file.name.endsWith('.zip')) { setUploadMsg('Must be a .zip file'); return; }
    setUploadingTheme(true);
    setUploadMsg('Uploading...');
    const fd = new FormData();
    fd.append('file', file);
    const res = await fetch('/api/themes/upload', { method: 'POST', body: fd });
    const data = await res.json();
    if (res.ok) {
      setUploadMsg(`Uploaded: ${data.displayName}`);
      await loadThemes();
      setSelectedTheme(data.file);
    } else {
      setUploadMsg(data.error || 'Upload failed');
    }
    setUploadingTheme(false);
  }

  async function enhancePrompt() {
    setEnhancing(true);
    const res = await fetch('/api/themes/enhance-prompt', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ niche: customNiche || niche, currentDescription: description }),
    });
    const data = await res.json();
    if (data.enhanced) setDescription(data.enhanced);
    setEnhancing(false);
  }

  async function generate() {
    const activeNiche = customNiche || niche;
    if (!selectedTheme) return setError('Upload a base theme ZIP first');
    if (!activeNiche && !description) return setError('Pick a niche or write a description');
    if (!selectedStore) return setError('Connect a Shopify store in Settings first');

    setGenerating(true);
    setResult(null);
    setError('');
    setStep('Asking AI to design your store...');

    // Clear any lingering timers
    stepTimers.current.forEach(t => clearTimeout(t));
    stepTimers.current = [
      setTimeout(() => setStep('AI is working... generating brand identity...'), 4000),
      setTimeout(() => setStep('Creating theme in Shopify...'), 10000),
      setTimeout(() => setStep('Uploading theme files to Shopify... (30-60 sec)'), 14000),
    ];

    const clearTimers = () => {
      stepTimers.current.forEach(t => clearTimeout(t));
      stepTimers.current = [];
    };

    try {
      const res = await fetch('/api/themes/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          themeFile: selectedTheme,
          niche: activeNiche,
          description,
          vendor: 'gemini',
          storeId: Number(selectedStore),
        }),
      });
      const data = await res.json();
      clearTimers();
      if (!res.ok || data.error) {
        setError(data.error || 'Generation failed');
        setStep('');
      } else {
        setResult(data);
        setStep('');
      }
    } catch (err) {
      clearTimers();
      setStep('');
      setError('Network error — check the server is running');
    } finally {
      setGenerating(false);
    }
  }

  const onDrop = (e: React.DragEvent) => {
    e.preventDefault();
    const file = e.dataTransfer.files[0];
    if (file) uploadTheme(file);
  };

  return (
    <div>
      <div style={{ marginBottom: 28 }}>
        <h1 style={{ fontSize: 22, fontWeight: 700, margin: '0 0 4px' }}>AI Theme Builder</h1>
        <p style={{ color: 'var(--text-muted)', fontSize: 14, margin: 0 }}>
          Upload a base Shopify theme, describe your store, and AI will customize it and push it to Shopify as a draft
        </p>
      </div>

      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 24, alignItems: 'start' }}>

        {/* Left: Config */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>

          {/* Step 1: Upload theme */}
          <Card title="1. Base Theme">
            <div
              ref={dropRef}
              onDrop={onDrop}
              onDragOver={e => e.preventDefault()}
              onClick={() => fileRef.current?.click()}
              style={{
                border: '2px dashed var(--border)', borderRadius: 10, padding: '24px 20px',
                textAlign: 'center', cursor: 'pointer', marginBottom: 14,
                background: 'var(--surface-2)',
                transition: 'border-color 0.2s',
              }}
            >
              <div style={{ fontSize: 28, marginBottom: 8 }}>📁</div>
              <div style={{ fontSize: 13, fontWeight: 600 }}>Drop Shopify theme .zip here</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                or click to browse — Dawn, Refresh, Craft, any free theme works
              </div>
              <input
                ref={fileRef}
                type="file"
                accept=".zip"
                style={{ display: 'none' }}
                onChange={e => e.target.files?.[0] && uploadTheme(e.target.files[0])}
              />
            </div>

            {uploadMsg && (
              <div style={{
                padding: '8px 12px', borderRadius: 6, fontSize: 12, marginBottom: 12,
                background: uploadMsg.startsWith('Uploaded') ? 'rgba(52,211,153,0.1)' : 'rgba(248,113,113,0.1)',
                color: uploadMsg.startsWith('Uploaded') ? 'var(--success)' : 'var(--danger)',
                border: `1px solid ${uploadMsg.startsWith('Uploaded') ? 'rgba(52,211,153,0.3)' : 'rgba(248,113,113,0.3)'}`,
              }}>{uploadingTheme ? 'Uploading...' : uploadMsg}</div>
            )}

            {themes.length > 0 && (
              <div>
                <label style={labelStyle}>Select uploaded theme</label>
                <select value={selectedTheme} onChange={e => setSelectedTheme(e.target.value)} style={selectStyle}>
                  {themes.map(t => <option key={t.file} value={t.file}>{t.displayName}</option>)}
                </select>
              </div>
            )}
          </Card>

          {/* Step 2: Store */}
          <Card title="2. Target Store">
            {stores.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--danger)' }}>No stores connected — add one in Settings first</div>
            ) : (
              <select value={selectedStore} onChange={e => setSelectedStore(e.target.value)} style={selectStyle}>
                {stores.map(s => <option key={s.id} value={s.id}>{s.name} ({s.shop_domain})</option>)}
              </select>
            )}
          </Card>

          {/* Step 3: Niche */}
          <Card title="3. Niche">
            <div style={{ display: 'flex', flexWrap: 'wrap', gap: 7, marginBottom: 12 }}>
              {NICHES.map(n => (
                <button key={n} onClick={() => { setNiche(n); setCustomNiche(''); }}
                  style={{
                    padding: '5px 11px', borderRadius: 99, fontSize: 12, cursor: 'pointer',
                    border: '1px solid var(--border)',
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
          </Card>

          {/* Step 4: Description */}
          <Card title="4. Store Description (optional but makes it much better)">
            <textarea
              value={description}
              onChange={e => setDescription(e.target.value)}
              placeholder="Describe your target customer, vibe, key products, tone... or use the AI enhance button below"
              rows={5}
              style={{
                ...selectStyle, resize: 'vertical', lineHeight: 1.6,
                minHeight: 100, fontFamily: 'inherit',
              }}
            />
            <button
              onClick={enhancePrompt}
              disabled={enhancing || (!niche && !customNiche && !description)}
              style={{
                marginTop: 10, width: '100%', padding: '9px',
                background: 'rgba(91,154,245,0.1)', color: '#5b9af5',
                border: '1px solid rgba(91,154,245,0.3)', borderRadius: 8,
                fontSize: 13, fontWeight: 600, cursor: 'pointer',
                opacity: enhancing ? 0.7 : 1,
              }}
            >
              {enhancing ? 'AI is writing...' : '✦ Enhance description with AI'}
            </button>
          </Card>

          {/* Generate button */}
          <button
            onClick={generate}
            disabled={generating || !selectedTheme || stores.length === 0}
            style={{
              width: '100%', padding: '15px',
              background: 'linear-gradient(135deg, var(--accent), var(--accent-2))',
              color: '#fff', border: 'none', borderRadius: 10,
              fontSize: 16, fontWeight: 700, cursor: 'pointer',
              opacity: (generating || !selectedTheme || stores.length === 0) ? 0.6 : 1,
            }}
          >
            {generating ? 'Building your theme...' : 'Generate & Upload to Shopify'}
          </button>

          {step && (
            <div style={{
              padding: '12px 16px', borderRadius: 8, fontSize: 13,
              background: 'rgba(124,106,247,0.08)', border: '1px solid rgba(124,106,247,0.2)',
              color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 10,
            }}>
              <span style={{ animation: 'spin 1s linear infinite', display: 'inline-block' }}>⟳</span>
              {step}
            </div>
          )}

          {error && (
            <div style={{
              padding: '12px 16px', borderRadius: 8, fontSize: 13, lineHeight: 1.5,
              background: 'rgba(248,113,113,0.1)', border: '1px solid rgba(248,113,113,0.3)',
              color: 'var(--danger)',
            }}>{error}</div>
          )}
        </div>

        {/* Right: Result */}
        <div>
          {!result && !generating && (
            <div style={{
              background: 'var(--surface)', border: '1px solid var(--border)',
              borderRadius: 12, padding: '60px 24px', textAlign: 'center', color: 'var(--text-muted)',
            }}>
              <div style={{ fontSize: 48, marginBottom: 16 }}>🎨</div>
              <div style={{ fontSize: 15, fontWeight: 600, marginBottom: 8 }}>Your theme will appear here</div>
              <div style={{ fontSize: 13 }}>Upload a base theme, pick a niche, and click Generate</div>
            </div>
          )}

          {generating && !result && (
            <div style={{
              background: 'var(--surface)', border: '1px solid var(--border)',
              borderRadius: 12, padding: '60px 24px', textAlign: 'center', color: 'var(--text-muted)',
            }}>
              <div style={{ fontSize: 36, marginBottom: 16 }}>⚙️</div>
              <div style={{ fontSize: 15, fontWeight: 600 }}>Building your theme...</div>
              <div style={{ fontSize: 13, marginTop: 8 }}>{step}</div>
              <div style={{ fontSize: 12, marginTop: 16, color: 'var(--text-muted)' }}>
                This takes 30-60 seconds — uploading all theme files to Shopify
              </div>
            </div>
          )}

          {result && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>

              {/* Success banner */}
              <div style={{
                padding: '16px 20px', borderRadius: 12,
                background: 'rgba(52,211,153,0.1)', border: '1px solid rgba(52,211,153,0.3)',
              }}>
                <div style={{ fontWeight: 700, color: 'var(--success)', marginBottom: 6 }}>
                  Theme uploaded to Shopify!
                </div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
                  {result.filesUploaded} files uploaded · Draft theme: <strong style={{ color: 'var(--text)' }}>{result.themeName}</strong>
                </div>
                <a href={result.themeEditorUrl} target="_blank" rel="noreferrer" style={{
                  display: 'inline-block', padding: '10px 20px',
                  background: 'var(--success)', color: '#fff',
                  borderRadius: 8, fontWeight: 600, fontSize: 14,
                  textDecoration: 'none',
                }}>Open in Shopify Theme Editor →</a>
              </div>

              {/* Color palette */}
              <Card title="Generated Color Palette">
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {Object.entries(result.ai.colors).map(([k, v]) => (
                    <div key={k} style={{ textAlign: 'center' }}>
                      <div style={{ width: 44, height: 44, borderRadius: 10, background: v, border: '1px solid rgba(255,255,255,0.1)' }} />
                      <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 4, textTransform: 'capitalize' }}>
                        {k.replace(/([A-Z])/g, ' $1')}
                      </div>
                      <div style={{ fontSize: 10, fontFamily: 'monospace', color: 'var(--text-muted)' }}>{v}</div>
                    </div>
                  ))}
                </div>
              </Card>

              {/* Hero mockup */}
              <div style={{
                borderRadius: 12, overflow: 'hidden',
                border: '1px solid var(--border)',
              }}>
                <div style={{
                  padding: '28px 24px', textAlign: 'center',
                  background: `linear-gradient(135deg, ${result.ai.colors.primary}, ${result.ai.colors.secondary})`,
                }}>
                  <div style={{ fontSize: 24, fontWeight: 800, color: result.ai.colors.buttonText, marginBottom: 6 }}>
                    {result.ai.storeName}
                  </div>
                  <div style={{ fontSize: 14, color: `${result.ai.colors.buttonText}cc`, marginBottom: 12 }}>
                    {result.ai.tagline}
                  </div>
                  <div style={{ fontSize: 20, fontWeight: 700, color: result.ai.colors.buttonText, marginBottom: 6 }}>
                    {result.ai.heroHeadline}
                  </div>
                  <div style={{ fontSize: 13, color: `${result.ai.colors.buttonText}aa`, marginBottom: 18 }}>
                    {result.ai.heroSubtext}
                  </div>
                  <div style={{
                    display: 'inline-block', padding: '10px 24px', borderRadius: 999,
                    background: result.ai.colors.accent, color: result.ai.colors.buttonText,
                    fontWeight: 700, fontSize: 14,
                  }}>{result.ai.cta}</div>
                </div>
                <div style={{ padding: '16px 20px', background: result.ai.colors.background }}>
                  <div style={{ fontSize: 12, color: result.ai.colors.text, opacity: 0.6, marginBottom: 4, fontWeight: 600 }}>ABOUT</div>
                  <div style={{ fontSize: 13, color: result.ai.colors.text, lineHeight: 1.6 }}>{result.ai.aboutText}</div>
                </div>
              </div>

              {/* Copy content section */}
              <Card title="Content to paste in Shopify editor">
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 14, lineHeight: 1.5 }}>
                  Colors are already applied to your theme. Paste this text into your homepage sections in the Shopify editor:
                </div>
                {[
                  ['Store Name', result.ai.storeName],
                  ['Tagline', result.ai.tagline],
                  ['Hero Headline', result.ai.heroHeadline],
                  ['Hero Subtext', result.ai.heroSubtext],
                  ['About Text', result.ai.aboutText],
                  ['CTA Button', result.ai.cta],
                  ['Font', result.ai.font],
                  ['Product Description Style', result.ai.productDescriptionStyle],
                ].map(([label, value]) => (
                  <div key={label} style={{ marginBottom: 12 }}>
                    <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.05em' }}>{label}</div>
                    <div style={{
                      padding: '8px 12px', background: 'var(--surface-2)',
                      borderRadius: 6, fontSize: 13, lineHeight: 1.5,
                      cursor: 'pointer', border: '1px solid var(--border)',
                    }}
                      onClick={() => navigator.clipboard.writeText(value)}
                      title="Click to copy"
                    >{value} <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>📋</span></div>
                  </div>
                ))}
              </Card>
            </div>
          )}
        </div>
      </div>

      <style>{`
        @keyframes spin { from { transform: rotate(0deg); } to { transform: rotate(360deg); } }
      `}</style>
    </div>
  );
}

function Card({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <div style={{
      background: 'var(--surface)', border: '1px solid var(--border)',
      borderRadius: 12, padding: 20,
    }}>
      <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 14, color: 'var(--text)' }}>{title}</div>
      {children}
    </div>
  );
}

const labelStyle: React.CSSProperties = {
  display: 'block', fontSize: 12, fontWeight: 500,
  color: 'var(--text-muted)', marginBottom: 6,
};
const selectStyle: React.CSSProperties = {
  width: '100%', padding: '9px 13px',
  background: 'var(--surface-2)', border: '1px solid var(--border)',
  color: 'var(--text)', borderRadius: 8, fontSize: 13, outline: 'none',
};
