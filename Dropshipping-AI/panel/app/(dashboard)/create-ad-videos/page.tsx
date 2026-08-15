'use client';
import { useState, useEffect } from 'react';

// ---------- DEMO DATA ----------
const DEMO_ANALYSIS = {
  productName: 'Boyfriend Fit Striped Pyjama Set',
  targetAudience: 'Women 20-35 who love relaxed, stylish sleepwear',
  keyFeatures: ['Relaxed boyfriend fit', 'Soft pink & ecru stripes', 'Lightweight breathable fabric', 'Ideal for sleep or lounging'],
  realSellingPoint: 'It looks good enough to wear outside — the "accidentally stylish" angle is the hook, not just comfort',
  videoFriendliness: 'high',
  videoFriendlinessReason: 'Textile products with lifestyle context perform extremely well on TikTok and Instagram Reels',
  summary: 'This pyjama set has strong visual appeal — stripe pattern, soft palette, and versatile styling make it highly "scroll-stoppable". The relaxed fit is a genuine trend angle right now. Target audience is very active on TikTok and responds well to aspirational lifestyle content.',
  recommendation: 'Go UGC. Show a real lifestyle moment — morning routine, reading in bed, lazy Sunday. The product sells itself visually once you get someone wearing it in context. Avoid static close-ups; movement and texture shot on fabric are what drive saves and clicks for this category.',
  suggestedAdTypes: ['ugc', 'faceless'],
  hook: 'The pyjama set you\'ll want to wear way past bedtime — and honestly, to brunch too.',
};

const DEMO_STORYBOARD = {
  hook: 'The pyjama set you\'ll want to wear past bedtime — and honestly, to brunch too.',
  cta: 'Shop now — link in bio',
  totalDuration: 28,
  scenes: [
    {
      label: 'Hook',
      duration: 3,
      description: 'Actor unfolds the set on a white bed — first look at the stripe pattern.',
      imagePrompt: 'Young woman with dark hair, 25-28, wearing no makeup, sitting on a white linen bed near a window with warm morning light. She is shaking open a soft pink and ecru striped pyjama set, fabric catching the light. Camera at mid-height, slightly above eye level. Lifestyle photography, editorial feel, shallow depth of field.',
      videoPrompt: 'Slow zoom-in as woman unfolds striped fabric over white bed, fabric ripples softly in morning light. Camera pushes in gently, warm golden tone. 3 seconds.',
    },
    {
      label: 'Wearing It',
      duration: 6,
      description: 'Actor is now wearing the set, lounging with a book on the bed.',
      imagePrompt: 'Same young woman now wearing the striped pyjama set — soft pink and ecru. She is lying sideways on a white bed holding an open book, relaxed smile, legs bent casually. Window light from the left, cozy apartment bedroom background slightly blurred. Lifestyle photography, warm soft tones, Canon 85mm feel.',
      videoPrompt: 'Pan slowly from feet to face as she lounges reading, camera movement smooth and unhurried. Subject slightly shifts position mid-shot. Cozy, aspirational mood. 6 seconds.',
    },
    {
      label: 'Texture Close-Up',
      duration: 4,
      description: 'Extreme close-up of the stripe detail and fabric texture — sell the quality.',
      imagePrompt: 'Macro close-up of soft pink and ecru striped pyjama fabric draped over a wrist and forearm. Fabric texture visible, light catches the threads. Very shallow depth of field, blurred background. Clean, editorial product photography style. Warm studio light from side.',
      videoPrompt: 'Extreme close-up dolly across fabric texture, focus racking from foreground thread to background stripe. Very slow movement. 4 seconds.',
    },
    {
      label: 'Lifestyle Moment',
      duration: 7,
      description: 'Actor holds a coffee cup near a window — aspirational morning scene.',
      imagePrompt: 'Same young woman in the striped pyjama set standing near a large window holding a white ceramic coffee mug with both hands. Morning light coming through sheer curtains. Slight smile, eyes toward window. Full-length shot, apartment interior in background softly blurred. Warm, cozy, aspirational editorial tone.',
      videoPrompt: 'Slow arc shot around subject as she stands by window with coffee, camera circles from side to front. Natural light, warm grade. 7 seconds.',
    },
    {
      label: 'CTA',
      duration: 4,
      description: 'Final product beauty shot on bed with text overlay — CTA.',
      imagePrompt: 'Flat-lay overhead of the striped pyjama set neatly laid out on white linen bedding. Small sprig of eucalyptus placed beside it. Soft natural light from above. Clean, minimal, lifestyle product photography. No people. Crisp and editorial.',
      videoPrompt: 'Slow overhead drone-style push in on flat-lay product, comes to rest centered. Subtle shadow movement from curtain. 4 seconds.',
    },
  ],
};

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

type Step = 'select-product' | 'select-type' | 'storyboard';
type InputMode = 'url' | 'myproducts';

interface MyProduct {
  shopifyId: number;
  title: string;
  image: string | null;
  storeName: string;
  storeDomain: string;
  price: string;
  status: string;
}

export default function CreateAdVideosPage() {
  const [step, setStep] = useState<Step>('select-product');
  const [inputMode, setInputMode] = useState<InputMode>('url');
  const [productUrl, setProductUrl] = useState('');

  // My Products
  const [myProducts, setMyProducts] = useState<MyProduct[]>([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [selectedMyProduct, setSelectedMyProduct] = useState<MyProduct | null>(null);

  const [analysis, setAnalysis] = useState<any>(null);
  const [selectedType, setSelectedType] = useState('');
  const [actorPrefs, setActorPrefs] = useState('');
  const [storyboard, setStoryboard] = useState<any>(null);
  const [loading, setLoading] = useState(false);
  const [suggestingActor, setSuggestingActor] = useState(false);
  const [actorReasoning, setActorReasoning] = useState('');
  const [error, setError] = useState('');

  // Load My Products when tab switches
  useEffect(() => {
    if (inputMode === 'myproducts' && myProducts.length === 0) {
      setProductsLoading(true);
      fetch('/api/shopify/products')
        .then(r => r.json())
        .then(data => setMyProducts(data.products || []))
        .catch(() => {})
        .finally(() => setProductsLoading(false));
    }
  }, [inputMode]);

  const filteredProducts = myProducts.filter(p =>
    p.title.toLowerCase().includes(productSearch.toLowerCase())
  );

  async function suggestActor() {
    if (!analysis || !selectedType) return;
    setSuggestingActor(true);
    setActorReasoning('');
    try {
      const res = await fetch('/api/ad-videos/actor-suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ analysis, adType: selectedType }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Suggestion failed');
      setActorPrefs(data.suggestion);
      setActorReasoning(data.reasoning);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setSuggestingActor(false);
    }
  }

  function runDemo() {
    setLoading(true);
    setError('');
    setTimeout(() => {
      setAnalysis(DEMO_ANALYSIS);
      setStep('select-type');
      setLoading(false);
    }, 900);
  }

  async function analyzeProduct() {
    let url = productUrl.trim();

    if (inputMode === 'myproducts') {
      if (!selectedMyProduct) return;
      url = `https://${selectedMyProduct.storeDomain}/products/${selectedMyProduct.shopifyId}`;
    }

    if (!url) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/ad-videos/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          url,
          productData: inputMode === 'myproducts' && selectedMyProduct
            ? { title: selectedMyProduct.title, image: selectedMyProduct.image, price: selectedMyProduct.price, storeDomain: selectedMyProduct.storeDomain }
            : null,
        }),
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
    // Demo shortcut — skip API if no key set yet
    if (actorPrefs.toLowerCase().includes('demo') || actorPrefs.toLowerCase().includes('test')) {
      setTimeout(() => {
        setStoryboard(DEMO_STORYBOARD);
        setStep('storyboard');
        setLoading(false);
      }, 1200);
      return;
    }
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

  function reset() {
    setStep('select-product');
    setAnalysis(null);
    setSelectedType('');
    setActorPrefs('');
    setStoryboard(null);
    setProductUrl('');
    setSelectedMyProduct(null);
    setProductSearch('');
    setError('');
  }

  const STEPS: { key: Step; label: string }[] = [
    { key: 'select-product', label: '1. Product' },
    { key: 'select-type', label: '2. Ad Type' },
    { key: 'storyboard', label: '3. Storyboard' },
  ];
  const currentStepIdx = STEPS.findIndex(s => s.key === step);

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
        {STEPS.map((s, i) => {
          const done = i < currentStepIdx;
          const active = i === currentStepIdx;
          return (
            <div key={s.key} style={{
              flex: 1,
              padding: '12px 16px',
              background: done ? 'rgba(124,106,247,0.08)' : active ? 'rgba(124,106,247,0.18)' : 'transparent',
              borderRight: i < STEPS.length - 1 ? '1px solid var(--border)' : 'none',
              textAlign: 'center',
            }}>
              <div style={{ fontSize: 12, fontWeight: active ? 700 : 500, color: active ? 'var(--accent)' : 'var(--text-muted)' }}>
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

      {/* Step 1: Product Selection */}
      {step === 'select-product' && (
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 28 }}>
          <h2 style={{ fontSize: 17, fontWeight: 600, marginBottom: 18 }}>Select a Product</h2>

          {/* Mode Tabs */}
          <div style={{ display: 'flex', gap: 0, marginBottom: 24, border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden', width: 'fit-content' }}>
            {([
              { id: 'url' as InputMode, label: 'Paste URL' },
              { id: 'myproducts' as InputMode, label: 'My Products' },
            ] as { id: InputMode; label: string }[]).map((tab, i) => (
              <button
                key={tab.id}
                onClick={() => { setInputMode(tab.id); setSelectedMyProduct(null); setProductUrl(''); setError(''); }}
                style={{
                  padding: '9px 20px',
                  border: 'none',
                  borderRight: i === 0 ? '1px solid var(--border)' : 'none',
                  background: inputMode === tab.id ? 'var(--accent)' : 'transparent',
                  color: inputMode === tab.id ? '#fff' : 'var(--text-muted)',
                  fontWeight: inputMode === tab.id ? 600 : 400,
                  fontSize: 13,
                  cursor: 'pointer',
                  transition: 'all 0.15s',
                }}
              >
                {tab.label}
              </button>
            ))}
          </div>

          {/* URL Input */}
          {inputMode === 'url' && (
            <div>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14, marginTop: 0 }}>
                Paste any Shopify or AliExpress product URL. Claude will fetch and analyze it.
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
                    fontSize: 14, cursor: loading ? 'wait' : 'pointer', opacity: loading ? 0.7 : 1,
                  }}
                >
                  {loading ? 'Analyzing...' : 'Analyze'}
                </button>
              </div>

              {/* Demo banner */}
              <div style={{
                marginTop: 20, padding: '14px 18px', borderRadius: 10,
                border: '1px dashed rgba(124,106,247,0.4)',
                background: 'rgba(124,106,247,0.05)',
                display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16,
              }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 3 }}>No API key yet?</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}>
                    Run a demo to see the full flow with a sample product — Pyjama Set ad.
                  </div>
                </div>
                <button
                  onClick={runDemo}
                  disabled={loading}
                  style={{
                    padding: '9px 20px', borderRadius: 8, border: '1px solid rgba(124,106,247,0.5)',
                    background: 'transparent', color: 'var(--accent)', fontWeight: 600,
                    fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap', flexShrink: 0,
                  }}
                >
                  {loading ? 'Loading...' : 'Try Demo'}
                </button>
              </div>
            </div>
          )}

          {/* My Products */}
          {inputMode === 'myproducts' && (
            <div>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14, marginTop: 0 }}>
                Pick a product from your connected Shopify stores.
              </p>

              {/* Search */}
              <input
                value={productSearch}
                onChange={e => setProductSearch(e.target.value)}
                placeholder="Search products..."
                style={{
                  width: '100%', padding: '10px 14px', borderRadius: 8, boxSizing: 'border-box',
                  border: '1px solid var(--border)', background: 'var(--bg)',
                  color: 'var(--text)', fontSize: 13, outline: 'none', marginBottom: 14,
                }}
              />

              {productsLoading ? (
                <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--text-muted)', fontSize: 13 }}>
                  Loading products...
                </div>
              ) : filteredProducts.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--text-muted)', fontSize: 13 }}>
                  {myProducts.length === 0 ? 'No Shopify stores connected. Go to Settings to connect one.' : 'No products match your search.'}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 360, overflowY: 'auto', paddingRight: 4 }}>
                  {filteredProducts.map(p => {
                    const selected = selectedMyProduct?.shopifyId === p.shopifyId;
                    return (
                      <div
                        key={p.shopifyId}
                        onClick={() => setSelectedMyProduct(p)}
                        style={{
                          display: 'flex', alignItems: 'center', gap: 14,
                          padding: '12px 14px', borderRadius: 10, cursor: 'pointer',
                          border: selected ? '2px solid var(--accent)' : '1px solid var(--border)',
                          background: selected ? 'rgba(124,106,247,0.08)' : 'transparent',
                          transition: 'all 0.12s',
                        }}
                      >
                        {/* Image */}
                        <div style={{
                          width: 52, height: 52, borderRadius: 8, overflow: 'hidden', flexShrink: 0,
                          background: 'var(--bg)', border: '1px solid var(--border)',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                        }}>
                          {p.image
                            ? <img src={p.image} alt={p.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            : <span style={{ fontSize: 22, color: 'var(--text-muted)' }}>◈</span>
                          }
                        </div>

                        {/* Info */}
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>
                            {p.title}
                          </div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3 }}>
                            {p.storeName} · ${p.price}
                          </div>
                        </div>

                        {/* Status */}
                        <div style={{
                          fontSize: 11, fontWeight: 600, padding: '3px 8px', borderRadius: 20,
                          background: p.status === 'active' ? 'rgba(16,185,129,0.1)' : 'rgba(156,163,175,0.1)',
                          color: p.status === 'active' ? '#10b981' : 'var(--text-muted)',
                          flexShrink: 0,
                        }}>
                          {p.status}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Selected product confirm button */}
              {selectedMyProduct && (
                <div style={{ marginTop: 16, display: 'flex', alignItems: 'center', gap: 14 }}>
                  <div style={{ flex: 1, fontSize: 13, color: 'var(--text-muted)' }}>
                    Selected: <strong style={{ color: 'var(--text)' }}>{selectedMyProduct.title}</strong>
                  </div>
                  <button
                    onClick={analyzeProduct}
                    disabled={loading}
                    style={{
                      padding: '11px 28px', borderRadius: 8, border: 'none',
                      background: 'var(--accent)', color: '#fff', fontWeight: 600,
                      fontSize: 14, cursor: loading ? 'wait' : 'pointer', opacity: loading ? 0.7 : 1,
                    }}
                  >
                    {loading ? 'Analyzing...' : 'Analyze Product'}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Step 2: Select Ad Type + Setup */}
      {step === 'select-type' && analysis && (
        <div>
          {/* Analysis Result */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24, marginBottom: 20 }}>
            <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', letterSpacing: '0.08em', marginBottom: 10, textTransform: 'uppercase' }}>
              Claude's Analysis
            </div>
            <h3 style={{ fontSize: 16, fontWeight: 700, margin: '0 0 8px' }}>{analysis.productName}</h3>
            <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 12 }}>
              <span style={{ fontSize: 12, background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 20, padding: '3px 10px', color: 'var(--text-muted)' }}>
                {analysis.targetAudience}
              </span>
              <span style={{
                fontSize: 12, borderRadius: 20, padding: '3px 10px', fontWeight: 600,
                background: analysis.videoFriendliness === 'high' ? 'rgba(16,185,129,0.1)' : analysis.videoFriendliness === 'medium' ? 'rgba(245,158,11,0.1)' : 'rgba(239,68,68,0.1)',
                color: analysis.videoFriendliness === 'high' ? '#10b981' : analysis.videoFriendliness === 'medium' ? '#f59e0b' : '#ef4444',
              }}>
                Video: {analysis.videoFriendliness}
              </span>
            </div>
            <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '0 0 14px', lineHeight: 1.6 }}>{analysis.summary}</p>
            <div style={{ background: 'rgba(124,106,247,0.08)', borderRadius: 8, padding: '12px 16px' }}>
              <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 5 }}>Recommendation</div>
              <p style={{ fontSize: 13, margin: 0, lineHeight: 1.6 }}>{analysis.recommendation}</p>
            </div>
            {analysis.hook && (
              <div style={{ marginTop: 12, background: 'rgba(245,158,11,0.08)', borderRadius: 8, padding: '10px 14px' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#f59e0b', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Suggested Hook</div>
                <div style={{ fontSize: 13, fontStyle: 'italic' }}>"{analysis.hook}"</div>
              </div>
            )}
          </div>

          {/* Ad Type Selection */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24, marginBottom: 20 }}>
            <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 18 }}>Select Ad Video Type</h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              {AD_TYPES.map(type => {
                const suggested = analysis.suggestedAdTypes?.includes(type.id);
                return (
                  <div
                    key={type.id}
                    onClick={() => setSelectedType(type.id)}
                    style={{
                      padding: '16px 18px', borderRadius: 10, cursor: 'pointer', position: 'relative',
                      border: selectedType === type.id ? '2px solid var(--accent)' : '1px solid var(--border)',
                      background: selectedType === type.id ? 'rgba(124,106,247,0.08)' : 'transparent',
                      transition: 'all 0.15s',
                    }}
                  >
                    {suggested && (
                      <div style={{
                        position: 'absolute', top: 10, right: 10,
                        fontSize: 10, fontWeight: 700, color: '#10b981',
                        background: 'rgba(16,185,129,0.1)', padding: '2px 7px', borderRadius: 20,
                      }}>
                        Suggested
                      </div>
                    )}
                    <div style={{ fontSize: 20, marginBottom: 8 }}>{type.icon}</div>
                    <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 5 }}>{type.label}</div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>{type.desc}</div>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Actor Setup */}
          {selectedType && (
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24 }}>
              <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 6 }}>
                <h2 style={{ fontSize: 16, fontWeight: 600, margin: 0 }}>Actor & Scene Setup</h2>
                <button
                  onClick={suggestActor}
                  disabled={suggestingActor || !selectedType}
                  style={{
                    padding: '7px 16px', borderRadius: 8, border: '1px solid rgba(124,106,247,0.5)',
                    background: 'rgba(124,106,247,0.08)', color: 'var(--accent)', fontWeight: 600,
                    fontSize: 12, cursor: suggestingActor ? 'wait' : 'pointer',
                    opacity: suggestingActor ? 0.6 : 1, whiteSpace: 'nowrap', flexShrink: 0,
                  }}
                >
                  {suggestingActor ? 'Thinking...' : 'AI Suggest'}
                </button>
              </div>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
                Describe the actor, location, vibe — or click <strong>AI Suggest</strong> and let Claude decide based on the product.
              </p>

              {actorReasoning && (
                <div style={{ marginBottom: 12, padding: '10px 14px', borderRadius: 8, background: 'rgba(124,106,247,0.06)', border: '1px solid rgba(124,106,247,0.2)', fontSize: 12, color: 'var(--text-muted)' }}>
                  <strong style={{ color: 'var(--accent)' }}>Why Claude picked this:</strong> {actorReasoning}
                </div>
              )}

              <textarea
                value={actorPrefs}
                onChange={e => { setActorPrefs(e.target.value); setActorReasoning(''); }}
                rows={4}
                placeholder="e.g. Young woman, 25-30, dark hair, casual stylish outfit. Location: cozy apartment bedroom with soft morning light. Vibe: warm, relaxed, aspirational.&#10;&#10;Tip: type 'demo' to preview a sample storyboard without API key."
                style={{
                  width: '100%', padding: '12px 14px', borderRadius: 8, boxSizing: 'border-box',
                  border: '1px solid var(--border)', background: 'var(--bg)',
                  color: 'var(--text)', fontSize: 13, resize: 'vertical', outline: 'none', lineHeight: 1.6,
                }}
              />
              <button
                onClick={generateStoryboard}
                disabled={loading || !actorPrefs.trim()}
                style={{
                  marginTop: 14, padding: '12px 28px', borderRadius: 8, border: 'none',
                  background: 'var(--accent)', color: '#fff', fontWeight: 600,
                  fontSize: 14, cursor: loading ? 'wait' : 'pointer', opacity: loading ? 0.7 : 1,
                }}
              >
                {loading ? 'Generating Storyboard...' : 'Generate Storyboard + Prompts'}
              </button>
            </div>
          )}
        </div>
      )}

      {/* Step 3: Storyboard */}
      {step === 'storyboard' && storyboard && (
        <div>
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24, marginBottom: 24 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 20 }}>
              <div>
                <h2 style={{ fontSize: 17, fontWeight: 600, margin: 0 }}>Storyboard</h2>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                  {storyboard.scenes?.length} scenes · {storyboard.totalDuration}s total
                </div>
              </div>
              <button
                onClick={reset}
                style={{ padding: '8px 16px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', fontSize: 13, cursor: 'pointer' }}
              >
                Start New
              </button>
            </div>

            {storyboard.hook && (
              <div style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.2)', borderRadius: 8, padding: '12px 16px', marginBottom: 20 }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#f59e0b', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.08em' }}>Hook Text</div>
                <div style={{ fontSize: 14, fontWeight: 600, fontStyle: 'italic' }}>"{storyboard.hook}"</div>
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
                    {scene.description && (
                      <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 12px', lineHeight: 1.5 }}>{scene.description}</p>
                    )}
                    <div style={{ marginBottom: 12 }}>
                      <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                        Image Prompt — paste into GPT
                      </div>
                      <div style={{ fontSize: 13, lineHeight: 1.6, background: 'var(--bg)', borderRadius: 8, padding: '10px 12px', border: '1px solid var(--border)' }}>
                        {scene.imagePrompt}
                      </div>
                    </div>
                    <div>
                      <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 6, textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                        Video Prompt — paste into Grok
                      </div>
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
            <ol style={{ margin: 0, padding: '0 0 0 18px', fontSize: 13, color: 'var(--text-muted)', lineHeight: 2.2 }}>
              <li>Copy each <strong style={{ color: 'var(--text)' }}>Image Prompt</strong> into GPT — download images to Downloads folder</li>
              <li>Copy each <strong style={{ color: 'var(--text)' }}>Video Prompt</strong> into Grok — generate clips one by one</li>
              <li>Import clips into CapCut in scene order, add music + transitions</li>
              <li>Publish</li>
            </ol>
          </div>
        </div>
      )}
    </div>
  );
}
