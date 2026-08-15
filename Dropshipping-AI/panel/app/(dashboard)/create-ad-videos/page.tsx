'use client';
import { useState } from 'react';

const AD_TYPES = [
  {
    id: 'ugc',
    label: 'UGC / Product in Hand',
    desc: 'Actor holds and uses the product. Lifestyle feel. Best for fashion, accessories, home goods.',
    icon: '◎',
  },
  {
    id: 'reaction',
    label: 'Reaction Video',
    desc: 'Person speaks to camera while product usage plays in background. High trust, authentic feel.',
    icon: '◑',
  },
  {
    id: 'cinematic',
    label: 'Cinematic Product Ad',
    desc: 'No actor. Pure product shots, environment, music. Best for premium or visual products.',
    icon: '◈',
  },
  {
    id: 'faceless',
    label: 'Faceless / B-Roll',
    desc: 'Product close-ups, text overlays, voiceover optional. Fast to produce, works at scale.',
    icon: '◧',
  },
];

type Step = 'select-product' | 'analyze' | 'select-type' | 'actor-setup' | 'generate-images' | 'storyboard';

export default function CreateAdVideosPage() {
  const [step, setStep] = useState<Step>('select-product');
  const [productUrl, setProductUrl] = useState('');
  const [analysis, setAnalysis] = useState<any>(null);
  const [selectedType, setSelectedType] = useState('');
  const [actorPrefs, setActorPrefs] = useState('');
  const [storyboard, setStoryboard] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  async function analyzeProduct() {
    if (!productUrl.trim()) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/ad-videos/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: productUrl }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Analysis failed');
      setAnalysis(data);
      setStep('select-type');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function generateStoryboard() {
    if (!selectedType || !actorPrefs.trim()) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/ad-videos/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ analysis, adType: selectedType, actorPrefs }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Generation failed');
      setStoryboard(data);
      setStep('storyboard');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  return (
    <div style={{ maxWidth: 860, margin: '0 auto' }}>
      {/* Header */}
      <div style={{ marginBottom: 32 }}>
        <h1 style={{ fontSize: 26, fontWeight: 700, margin: 0 }}>Create Ad Videos</h1>
        <p style={{ color: 'var(--text-muted)', marginTop: 6, fontSize: 14 }}>
          Claude analyzes your product, builds the storyboard + image prompts. You generate images via GPT and videos via Grok.
        </p>
      </div>

      {/* Progress Steps */}
      <div style={{ display: 'flex', gap: 0, marginBottom: 40, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--border)' }}>
        {[
          { key: 'select-product', label: '1. Product' },
          { key: 'select-type', label: '2. Ad Type' },
          { key: 'actor-setup', label: '3. Setup' },
          { key: 'storyboard', label: '4. Storyboard' },
        ].map((s, i) => {
          const steps: Step[] = ['select-product', 'select-type', 'actor-setup', 'storyboard'];
          const currentIdx = steps.indexOf(step);
          const stepIdx = steps.indexOf(s.key as Step);
          const done = stepIdx < currentIdx;
          const active = stepIdx === currentIdx;
          return (
            <div key={s.key} style={{
              flex: 1,
              padding: '12px 16px',
              background: done ? 'rgba(124,106,247,0.08)' : active ? 'rgba(124,106,247,0.18)' : 'transparent',
              borderRight: i < 3 ? '1px solid var(--border)' : 'none',
              textAlign: 'center',
            }}>
              <div style={{ fontSize: 12, fontWeight: active ? 700 : 500, color: active ? 'var(--accent)' : done ? 'var(--text-muted)' : 'var(--text-muted)' }}>
                {done ? '✓ ' : ''}{s.label}
              </div>
            </div>
          );
        })}
      </div>

      {error && (
        <div style={{ background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', borderRadius: 8, padding: '12px 16px', marginBottom: 24, color: '#ef4444', fontSize: 14 }}>
          {error}
        </div>
      )}

      {/* Step 1: Product URL */}
      {(step === 'select-product' || step === 'analyze') && (
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 28 }}>
          <h2 style={{ fontSize: 17, fontWeight: 600, marginBottom: 6 }}>Product URL or Details</h2>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 20 }}>
            Paste your Shopify product URL or AliExpress link. Claude will analyze the product, images, and features.
          </p>
          <div style={{ display: 'flex', gap: 12 }}>
            <input
              value={productUrl}
              onChange={e => setProductUrl(e.target.value)}
              placeholder="https://yourstore.myshopify.com/products/..."
              style={{
                flex: 1, padding: '11px 14px', borderRadius: 8,
                border: '1px solid var(--border)', background: 'var(--bg)',
                color: 'var(--text)', fontSize: 14, outline: 'none',
              }}
              onKeyDown={e => e.key === 'Enter' && analyzeProduct()}
            />
            <button
              onClick={analyzeProduct}
              disabled={loading || !productUrl.trim()}
              style={{
                padding: '11px 24px', borderRadius: 8, border: 'none',
                background: 'var(--accent)', color: '#fff', fontWeight: 600,
                fontSize: 14, cursor: loading ? 'wait' : 'pointer',
                opacity: loading ? 0.7 : 1,
              }}
            >
              {loading ? 'Analyzing...' : 'Analyze'}
            </button>
          </div>
        </div>
      )}

      {/* Step 2: Select Ad Type */}
      {step === 'select-type' && analysis && (
        <div>
          {/* Analysis Result */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24, marginBottom: 24 }}>
            <div style={{ fontSize: 12, fontWeight: 700, color: 'var(--accent)', letterSpacing: '0.08em', marginBottom: 10, textTransform: 'uppercase' }}>
              Claude's Analysis
            </div>
            <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 8px' }}>{analysis.productName}</h3>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '0 0 14px', lineHeight: 1.6 }}>{analysis.summary}</p>
            <div style={{ background: 'rgba(124,106,247,0.08)', borderRadius: 8, padding: '12px 16px' }}>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6 }}>Claude's Recommendation</div>
              <p style={{ fontSize: 13, margin: 0, lineHeight: 1.5 }}>{analysis.recommendation}</p>
            </div>
          </div>

          {/* Ad Type Selection */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24, marginBottom: 24 }}>
            <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 18 }}>Select Ad Video Type</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              {AD_TYPES.map(type => (
                <div
                  key={type.id}
                  onClick={() => setSelectedType(type.id)}
                  style={{
                    padding: '16px 18px', borderRadius: 10, cursor: 'pointer',
                    border: selectedType === type.id ? '2px solid var(--accent)' : '1px solid var(--border)',
                    background: selectedType === type.id ? 'rgba(124,106,247,0.08)' : 'transparent',
                    transition: 'all 0.15s',
                  }}
                >
                  <div style={{ fontSize: 20, marginBottom: 8 }}>{type.icon}</div>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 5 }}>{type.label}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>{type.desc}</div>
                </div>
              ))}
            </div>
          </div>

          {/* Actor / Setup */}
          {selectedType && (
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24, marginBottom: 24 }}>
              <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 6 }}>Actor & Scene Setup</h2>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
                Describe the actor, location, vibe, and any specifics. Claude will use this for all image prompts.
              </p>
              <textarea
                value={actorPrefs}
                onChange={e => setActorPrefs(e.target.value)}
                rows={4}
                placeholder="e.g. Young woman, 25-30, dark hair, casual stylish outfit. Location: cozy apartment bedroom with soft morning light. Vibe: warm, relaxed, aspirational."
                style={{
                  width: '100%', padding: '12px 14px', borderRadius: 8,
                  border: '1px solid var(--border)', background: 'var(--bg)',
                  color: 'var(--text)', fontSize: 13, resize: 'vertical',
                  outline: 'none', boxSizing: 'border-box', lineHeight: 1.6,
                }}
              />
              <button
                onClick={generateStoryboard}
                disabled={loading || !actorPrefs.trim()}
                style={{
                  marginTop: 14, padding: '12px 28px', borderRadius: 8, border: 'none',
                  background: 'var(--accent)', color: '#fff', fontWeight: 600,
                  fontSize: 14, cursor: loading ? 'wait' : 'pointer',
                  opacity: loading ? 0.7 : 1,
                }}
              >
                {loading ? 'Generating Storyboard...' : 'Generate Storyboard + Prompts'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Step 4: Storyboard */}
      {step === 'storyboard' && storyboard && (
        <div>
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24, marginBottom: 24 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <h2 style={{ fontSize: 17, fontWeight: 600, margin: 0 }}>Storyboard</h2>
              <button
                onClick={() => { setStep('select-product'); setAnalysis(null); setSelectedType(''); setActorPrefs(''); setStoryboard(null); setProductUrl(''); }}
                style={{ padding: '8px 16px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', fontSize: 13, cursor: 'pointer' }}
              >
                Start New
              </button>
            </div>

            {storyboard.hook && (
              <div style={{ background: 'rgba(124,106,247,0.08)', borderRadius: 8, padding: '12px 16px', marginBottom: 20 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Hook</div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{storyboard.hook}</div>
              </div>
            )}

            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              {storyboard.scenes?.map((scene: any, i: number) => (
                <div key={i} style={{ border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden' }}>
                  <div style={{ background: 'rgba(255,255,255,0.03)', padding: '10px 16px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontWeight: 700, fontSize: 13 }}>Scene {i + 1} — {scene.label}</span>
                    <span style={{ fontSize: 12, color: 'var(--text-muted)', background: 'var(--border)', padding: '2px 8px', borderRadius: 20 }}>{scene.duration}s</span>
                  </div>
                  <div style={{ padding: 16 }}>
                    <div style={{ marginBottom: 12 }}>
                      <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 5, textTransform: 'uppercase', letterSpacing: '0.07em' }}>Image Prompt (GPT)</div>
                      <div style={{ fontSize: 13, lineHeight: 1.6, background: 'var(--bg)', borderRadius: 8, padding: '10px 12px', border: '1px solid var(--border)' }}>
                        {scene.imagePrompt}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 5, textTransform: 'uppercase', letterSpacing: '0.07em' }}>Video Prompt (Grok)</div>
                      <div style={{ fontSize: 13, lineHeight: 1.6, background: 'var(--bg)', borderRadius: 8, padding: '10px 12px', border: '1px solid var(--border)' }}>
                        {scene.videoPrompt}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>

            {storyboard.cta && (
              <div style={{ marginTop: 14, background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.2)', borderRadius: 8, padding: '12px 16px' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#10b981', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.08em' }}>CTA</div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{storyboard.cta}</div>
              </div>
            )}
          </div>

          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 20 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}>Next Steps</div>
            <ol style={{ margin: 0, padding: '0 0 0 18px', fontSize: 13, color: 'var(--text-muted)', lineHeight: 2 }}>
              <li>Copy each <strong>Image Prompt</strong> into GPT — download images to Downloads folder</li>
              <li>Copy each <strong>Video Prompt</strong> into Grok — generate clips one by one</li>
              <li>Import clips into CapCut in scene order</li>
              <li>Add music, transitions, and publish</li>
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}
