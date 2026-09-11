'use client';
import { useState, useEffect } from 'react';
import AutoMode from './AutoMode';
import Viral2ViralMode from './Viral2ViralMode';
import TemplatesMode from './TemplatesMode';
import { useTranslation, StaticText } from '@/lib/i18n';
import TopBar from '@/components/TopBar';

// ---------- TYPES ----------
interface Angle {
  angleName: string;
  emotionalDriver: string;
  mainPainPoint: string;
  targetPersona: string;
  hookVariations: string[];
  openingVisual: string;
  ugcCreatorType: string;
  adStyle: string;
}

interface Analysis {
  productName: string;
  primaryUseCase: string;
  productSummary: string;
  videoFriendliness: 'high' | 'medium' | 'low';
  angles: Angle[];
}

interface Scene {
  label: string;
  duration: number;
  speech: boolean;
  description: string;
  speechScript?: string;
  imagePrompt: string;
  videoPrompt: string;
}

interface Storyboard {
  hook: string;
  cta: string;
  totalDuration: number;
  scenes: Scene[];
}

interface MyProduct {
  shopifyId: number;
  title: string;
  image: string | null;
  storeName: string;
  storeDomain: string;
  price: string;
  status: string;
  bodyHtml: string | null;
  productType?: string | null;
  tags?: string[];
}

// ---------- DEMO DATA ----------
const DEMO_ANALYSIS: Analysis = {
  productName: 'Boyfriend Fit Striped Pyjama Set',
  primaryUseCase: 'Comfortable everyday sleepwear and loungewear',
  productSummary: 'Stylish sleepwear with an "accidentally chic" aesthetic that blurs the line between loungewear and streetwear. Textile products with strong visual texture and lifestyle context perform extremely well on TikTok and Instagram Reels.',
  videoFriendliness: 'high',
  angles: [
    {
      angleName: 'The "Seen in the Wild" Angle',
      emotionalDriver: 'Social validation & aspiration',
      mainPainPoint: 'Sleepwear that looks frumpy — not something you\'d ever want to be seen in outside',
      targetPersona: 'Women 22-32, apartment dwellers, aesthetic-conscious even at home',
      hookVariations: [
        'POV: your pyjamas are better than most people\'s going-out outfit',
        'I wore these to get coffee and got 4 compliments',
        'The set that blurred the line between sleepwear and streetwear',
      ],
      openingVisual: 'Woman steps out of apartment in the pyjama set, strangers doing a double-take',
      ugcCreatorType: 'Stylish woman 24-28, minimal makeup, casual confidence, aesthetic apartment',
      adStyle: 'Lifestyle',
    },
    {
      angleName: 'The Comfort Upgrade Angle',
      emotionalDriver: 'Relief & self-care',
      mainPainPoint: 'Scratchy, unflattering sleepwear that ruins your morning mood',
      targetPersona: 'Busy women 28-38, self-care focused, willing to invest in home comfort',
      hookVariations: [
        'I didn\'t know I was sleeping wrong until I tried these',
        'The pyjamas that made me actually look forward to bedtime',
        'Ditch the mismatched sets — this is what comfort looks like',
      ],
      openingVisual: 'Extreme close-up of fabric being draped over skin — softness visible in the texture',
      ugcCreatorType: 'Woman 28-35, cozy home setting, warm and relatable energy',
      adStyle: 'Problem-Solution',
    },
    {
      angleName: 'The Effortless Morning Angle',
      emotionalDriver: 'Identity & aspiration',
      mainPainPoint: 'Morning routines feel chaotic and unglamorous',
      targetPersona: 'Women 25-35 who follow "that girl" / soft life content on TikTok',
      hookVariations: [
        'Your morning routine deserves better than a faded t-shirt',
        'This is what a 10/10 lazy morning looks like',
        'The pyjama set that makes even a bad day feel put-together',
      ],
      openingVisual: 'Golden morning light, woman in the set making coffee by a large window',
      ugcCreatorType: 'Aesthetic-focused woman 23-30, soft luxe energy, minimal Scandinavian apartment',
      adStyle: 'Lifestyle',
    },
  ],
};

const DEMO_STORYBOARD: Storyboard = {
  hook: 'POV: your pyjamas are better than most people\'s going-out outfit',
  cta: 'Shop now — link in bio',
  totalDuration: 28,
  scenes: [
    {
      label: 'Avatar Shot A',
      duration: 10,
      speech: true,
      description: 'Avatar looks down at her outfit, then up at camera. Says: "Okay I need to talk about these — I literally got stopped at my coffee shop this morning and asked where I got them. They\'re pyjamas."',
      imagePrompt: '9:16 portrait — Young woman, 25-28, dark wavy hair, no makeup, wearing soft pink and ecru striped pyjama set. Standing in a minimal Scandinavian-style apartment hallway, holding a white coffee cup in both hands. Warm morning light from window on left. Slight surprised smile, direct eye contact with camera. Lifestyle photography, Canon 85mm, shallow depth of field, editorial feel.',
      videoPrompt: 'Subject walks into frame looking down at outfit, pauses, then looks up at camera with a surprised-pleased expression. Camera holds at medium shot. Warm morning light, cozy lifestyle mood. 10 seconds.',
    },
    {
      label: 'Avatar Shot B',
      duration: 7,
      speech: true,
      description: 'Avatar spreads arms showing the full set, does a slow spin. Says: "The fabric is ridiculously soft, the fit is relaxed but not sloppy — and I\'ve worn this outside. Twice."',
      imagePrompt: '9:16 portrait — Same young woman in the striped pyjama set, arms extended sideways showing the full outfit. Cozy bedroom background, white linen bedding visible. Laughing naturally, full body visible. Warm diffused morning light. Lifestyle photography, authentic and casual.',
      videoPrompt: 'Subject spreads arms showing outfit, does a slow spin facing camera. Wide shot that tightens to medium as she faces forward again. Natural and playful energy. 7 seconds.',
    },
    {
      label: 'Product Shot',
      duration: 6,
      speech: false,
      description: 'The pyjama set laid flat on white linen bed — stripe detail visible, camera slowly pushes in.',
      imagePrompt: '9:16 portrait — Flat-lay overhead of soft pink and ecru striped pyjama set on white linen bedding. Small sprig of eucalyptus placed beside it. Bright natural light from above. Clean, minimal editorial product photography. No people. Sharp stripe and fabric texture detail visible.',
      videoPrompt: 'Slow overhead push-in on flat-lay pyjama set, camera moves from full shot to close on stripe texture. Clean, minimal, bright. 6 seconds.',
    },
    {
      label: 'Problem Shot',
      duration: 5,
      speech: false,
      description: 'Woman in worn-out mismatched old sleepwear looking tired in a morning mirror — relatable "before" moment.',
      imagePrompt: '9:16 portrait — Woman from behind, standing at bathroom mirror in a faded oversized grey t-shirt and mismatched worn shorts, frumpy morning look. Harsh bathroom lighting. Slightly slumped posture. No product visible. Relatable "before" energy — dull, unglamorous, unflattering.',
      videoPrompt: 'Subject looks at reflection in bathroom mirror, adjusts her frumpy sleepwear awkwardly. Camera holds at medium shot. Flat harsh lighting, realistic before-state tone. 5 seconds.',
    },
  ],
};

// ---------- CONSTANTS ----------
const AD_TYPES = [
  { id: 'ugc', label: 'Product in Hand', desc: 'Avatar holds and uses the product. 4 scenes. Best for fashion, accessories, home goods.', icon: '◎', scenes: 4 },
  { id: 'reaction', label: 'Reaction Video', desc: 'Split-screen: product on top, avatar reacting on bottom. 3 scenes × 6s. High trust feel.', icon: '◑', scenes: 3 },
  { id: 'cinematic', label: 'Cinematic', desc: 'No actor. Pure product shots + environment + music. Best for premium products.', icon: '◈', scenes: null },
  { id: 'faceless', label: 'Faceless / B-Roll', desc: 'Product close-ups, text overlays, voiceover optional. Fast to produce.', icon: '◧', scenes: null },
];

function GrokBlock({ videoPrompt, speechScript }: { videoPrompt: string; speechScript?: string }) {
  const { tx } = useTranslation();
  const [copied, setCopied] = useState(false);
  const wordCount = speechScript ? speechScript.trim().split(/\s+/).length : 0;
  const combined = speechScript
    ? `${videoPrompt}\n\n[SCRIPT] "${speechScript}"`
    : videoPrompt;
  return (
    <div>
      <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 6 }}>
        <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.07em' }}>
          <StaticText text={"Grok Prompt"} />{' '}{speechScript ? tx("+ Script") : ''}
        </div>
        <button onClick={() => { navigator.clipboard.writeText(combined); setCopied(true); setTimeout(() => setCopied(false), 1800); }}
          className="s-btn s-btn-accent-outline s-btn-xs" style={copied ? { background: 'var(--success-light)', color: 'var(--success)', borderColor: 'var(--success)' } : {}}>
          {copied ? tx("Copied!") : tx("Copy")}
        </button>
      </div>
      <div style={{ fontSize: 13, lineHeight: 1.7, background: 'rgba(140,180,61,0.05)', borderRadius: 8, padding: '10px 12px', border: '1px solid rgba(140,180,61,0.2)', whiteSpace: 'pre-line' }}>
        {videoPrompt}
        {speechScript && (
          <>
            <div style={{ borderTop: '1px dashed rgba(140,180,61,0.2)', margin: '8px 0' }} />
            <div style={{ display: 'flex', alignItems: 'baseline', gap: 6 }}>
              <span style={{ color: '#f59e0b', fontWeight: 600, fontSize: 11 }}><StaticText text="SCRIPT" /></span>
              <span style={{ fontSize: 10, color: wordCount > 15 ? '#ef4444' : 'var(--text-muted)', fontWeight: 600 }}>
                {wordCount}w {wordCount > 15 ? tx("— too long for 6s!") : ''}
              </span>
            </div>
            <span style={{ fontStyle: 'italic' }}>"{speechScript}"</span>
          </>
        )}
      </div>
    </div>
  );
}

const AD_STYLE_COLORS: Record<string, string> = {
  'Lifestyle': 'var(--accent)',
  'Problem-Solution': '#ef4444',
  'Native UGC': '#10b981',
  'Testimonial': '#3b82f6',
  'Humor': '#f59e0b',
  'Comparison': '#8b5cf6',
  'Luxury': '#ec4899',
  'Founder Story': '#06b6d4',
};

type Step = 'select-product' | 'select-angle' | 'setup' | 'storyboard';
type InputMode = 'url' | 'myproducts';

export default function CreateAdVideosPage() {
  const { tx } = useTranslation();
  const { t } = useTranslation();
  const [step, setStep] = useState<Step>('select-product');
  const [inputMode, setInputMode] = useState<InputMode>('url');
  const [productUrl, setProductUrl] = useState('');
  const [myProducts, setMyProducts] = useState<MyProduct[]>([]);
  const [productsLoading, setProductsLoading] = useState(false);
  const [productSearch, setProductSearch] = useState('');
  const [selectedMyProduct, setSelectedMyProduct] = useState<MyProduct | null>(null);

  const [analysis, setAnalysis] = useState<Analysis | null>(null);
  const [selectedAngle, setSelectedAngle] = useState<Angle | null>(null);
  const [selectedType, setSelectedType] = useState('');
  const [actorPrefs, setActorPrefs] = useState('');
  const [actorReasoning, setActorReasoning] = useState('');
  const [storyboard, setStoryboard] = useState<Storyboard | null>(null);

  const [productImage, setProductImage] = useState<string | null>(null);

  const [loading, setLoading] = useState(false);
  const [suggestingActor, setSuggestingActor] = useState(false);
  const [generatingImages, setGeneratingImages] = useState<Set<number>>(new Set());
  const [imageUrls, setImageUrls] = useState<Record<number, string>>({});
  const [error, setError] = useState('');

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

  // Auto-suggest actor when ad type is selected
  useEffect(() => {
    if (selectedType && selectedAngle && analysis && step === 'setup') {
      autoSuggestActor();
    }
  }, [selectedType]);

  const filteredProducts = myProducts.filter(p =>
    p.title.toLowerCase().includes(productSearch.toLowerCase()),
  );

  async function autoSuggestActor() {
    if (!analysis || !selectedAngle || !selectedType) return;
    setSuggestingActor(true);
    setActorPrefs('');
    setActorReasoning('');
    try {
      const res = await fetch('/api/ad-videos/actor-suggest', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          productName: analysis.productName,
          selectedAngle,
          adType: selectedType,
        }),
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
      setStep('select-angle');
      setLoading(false);
    }, 800);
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
            ? { title: selectedMyProduct.title, image: selectedMyProduct.image, price: selectedMyProduct.price, storeDomain: selectedMyProduct.storeDomain, description: selectedMyProduct.bodyHtml ?? null, productType: selectedMyProduct.productType ?? null, tags: (selectedMyProduct.tags ?? []).join(', ') || null }
            : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Analysis failed');
      setAnalysis(data);
      setStep('select-angle');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  function pickAngle(angle: Angle) {
    setSelectedAngle(angle);
    setSelectedType('');
    setActorPrefs('');
    setActorReasoning('');
    setStep('setup');
  }

  // Demo shortcut for storyboard
  function useDemoStoryboard() {
    setStoryboard(DEMO_STORYBOARD);
    setImageUrls({});
    setStep('storyboard');
  }

  async function generateStoryboard() {
    if (!selectedType || !actorPrefs.trim() || !selectedAngle) return;
    // Demo shortcut
    if (actorPrefs.toLowerCase().includes('demo') || actorPrefs.toLowerCase().includes('test')) {
      useDemoStoryboard();
      return;
    }
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/ad-videos/storyboard', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ analysis, selectedAngle, adType: selectedType, actorPrefs }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Generation failed');
      setStoryboard(data);
      setImageUrls({});
      setStep('storyboard');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function generateImage(sceneIndex: number, prompt: string) {
    setGeneratingImages(prev => { const s = new Set(prev); s.add(sceneIndex); return s; });
    try {
      const scene = storyboard?.scenes?.[sceneIndex];
      const isAvatarScene = scene?.speech === true;
      // For avatar scenes after the first, use Scene 0's generated image as reference to keep the same person
      const avatarReferenceUrl = isAvatarScene && sceneIndex > 0 && imageUrls[0] ? imageUrls[0] : undefined;
      const res = await fetch('/api/ad-videos/generate-image', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          productImageUrl: avatarReferenceUrl ? undefined : productImage,
          avatarReferenceUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Image generation failed');
      setImageUrls(prev => ({ ...prev, [sceneIndex]: data.url }));
    } catch (e: any) {
      setError(e.message);
    } finally {
      setGeneratingImages(prev => { const s = new Set(prev); s.delete(sceneIndex); return s; });
    }
  }

  function reset() {
    setStep('select-product');
    setAnalysis(null);
    setSelectedAngle(null);
    setSelectedType('');
    setActorPrefs('');
    setActorReasoning('');
    setStoryboard(null);
    setProductUrl('');
    setSelectedMyProduct(null);
    setProductSearch('');
    setProductImage(null);
    setImageUrls({});
    setGeneratingImages(new Set());
    setError('');
  }

  const STEPS: { key: Step; label: string }[] = [
    { key: 'select-product', label: '1. Product' },
    { key: 'select-angle', label: '2. Angles' },
    { key: 'setup', label: '3. Setup' },
    { key: 'storyboard', label: '4. Storyboard' },
  ];
  const currentStepIdx = STEPS.findIndex(s => s.key === step);

  const [pageMode, setPageMode] = useState<'templates' | 'auto' | 'viral2viral' | 'manual'>('templates');

  // Shared data for Viral2Viral / Templates tabs (avoids re-fetching)
  const [sharedProducts, setSharedProducts] = useState<MyProduct[]>([]);
  const [sharedProductsLoading, setSharedProductsLoading] = useState(false);
  const [sharedAvatars, setSharedAvatars] = useState<{ id: number; label: string; country: string; description: string; image_url: string; created_at: string }[]>([]);
  const [currentUserRole, setCurrentUserRole] = useState<'admin' | 'customer' | null>(null);

  useEffect(() => {
    if ((pageMode === 'viral2viral' || pageMode === 'templates') && sharedProducts.length === 0 && !sharedProductsLoading) {
      setSharedProductsLoading(true);
      Promise.all([
        fetch('/api/shopify/products').then(r => r.json()).catch(() => ({ products: [] })),
        fetch('/api/ugc-avatars').then(r => r.json()).catch(() => ({ avatars: [] })),
      ]).then(([pData, aData]) => {
        setSharedProducts(pData.products ?? []);
        setSharedAvatars(aData.avatars ?? []);
      }).finally(() => setSharedProductsLoading(false));
    }
  }, [pageMode]);

  useEffect(() => {
    if (pageMode === 'templates' && currentUserRole === null) {
      fetch('/api/auth/me').then(r => r.json()).then(d => {
        setCurrentUserRole((d?.user?.role as 'admin' | 'customer') ?? 'customer');
      }).catch(() => setCurrentUserRole('customer'));
    }
  }, [pageMode, currentUserRole]);

  const MODE_TABS: { mode: 'templates' | 'auto' | 'viral2viral' | 'manual'; label: string; desc: string }[] = [
    { mode: 'templates',   label: '🪄 Like Higgsfield',       desc: 'Pick a validated template, drop in product + avatar + edit notes → template pipeline generates your version.' },
    { mode: 'auto',        label: '⚡ Auto Full AI Pipeline', desc: 'Multi-scene UGC: Claude plans → Seedance generates all clips with audio → ffmpeg stitches.' },
    { mode: 'viral2viral', label: '🦠 Viral2Viral',           desc: 'Upload viral video → Gemini 2.5 Flash full-video analysis → Claude adapts for your product → fal.ai generates.' },
    { mode: 'manual',      label: '🎬 Manual (Grok)',         desc: 'Claude builds storyboard. You generate images and Grok videos.' },
  ];

  return (
    <div>
      <TopBar title={t('adVideos.title')} subtitle={t('adVideos.subtitle')} />
      <div style={{ padding: 24, maxWidth: 900, margin: '0 auto' }}>

      {/* Mode tabs */}
      <div className="flex gap-2 mb-7 flex-wrap">
        {MODE_TABS.map(({ mode, label }) => (
          <button key={mode} onClick={() => setPageMode(mode)} className="s-pill" data-active={pageMode === mode}
            style={pageMode === mode ? { background: 'var(--accent)', color: 'var(--accent-text)', borderColor: 'var(--accent)' } : {}}>
            {label}
          </button>
        ))}
      </div>

      {pageMode === 'auto' && <AutoMode />}
      {pageMode === 'viral2viral' && (
        // eslint-disable-next-line @typescript-eslint/no-explicit-any
        <Viral2ViralMode products={sharedProducts as any} productsLoading={sharedProductsLoading} savedAvatars={sharedAvatars as any} />
      )}
      {pageMode === 'templates' && (
        <TemplatesMode
          savedAvatars={sharedAvatars}
          isAdmin={currentUserRole === 'admin'}
        />
      )}
      {pageMode === 'manual' && (<>

      {/* Progress */}
      <div style={{ display: 'flex', gap: 0, marginBottom: 36, borderRadius: 10, overflow: 'hidden', border: '1px solid var(--border)' }}>
        {STEPS.map((s, i) => {
          const done = i < currentStepIdx;
          const active = i === currentStepIdx;
          return (
            <div key={s.key} style={{
              flex: 1, padding: '12px 16px',
              background: done ? 'rgba(140,180,61,0.08)' : active ? 'rgba(140,180,61,0.18)' : 'transparent',
              borderRight: i < STEPS.length - 1 ? '1px solid var(--border)' : 'none',
              textAlign: 'center',
            }}>
              <div style={{ fontSize: 12, fontWeight: active ? 700 : 500, color: active ? 'var(--accent)' : done ? 'var(--accent)' : 'var(--text-muted)' }}>
                {done ? '✓ ' : ''}{tx(s.label)}
              </div>
            </div>
          );
        })}
      </div>

      {error && (
        <div className="rounded-xl p-4 mb-6 text-sm flex items-center" style={{ background: 'var(--danger-light)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--danger)' }}>
          {error}
          <button onClick={() => setError('')} className="s-btn s-btn-ghost s-btn-xs ml-3">×</button>
        </div>
      )}

      {/* STEP 1: Product Selection */}
      {step === 'select-product' && (
        <div className="s-card" style={{ padding: 28 }}>
          <h2 className="text-[17px] font-semibold mb-4"><StaticText text={"Select a Product"} /></h2>

          {/* Mode Tabs */}
          <div className="flex mb-6 gap-1">
            {(['url', 'myproducts'] as InputMode[]).map(tab => (
              <button key={tab} onClick={() => { setInputMode(tab); setSelectedMyProduct(null); setProductUrl(''); setError(''); }}
                className="s-pill" data-active={inputMode === tab}
                style={inputMode === tab ? { background: 'var(--accent)', color: 'var(--accent-text)', borderColor: 'var(--accent)' } : {}}>
                {tab === 'url' ? tx("Paste URL") : tx("My Products")}
              </button>
            ))}
          </div>

          {inputMode === 'url' && (
            <div>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14, marginTop: 0 }}>
                <StaticText text={"Paste any Shopify or AliExpress product URL. Claude will analyze it and generate 3 marketing angles."} /></p>
              <div className="flex gap-3">
                <input value={productUrl} onChange={e => setProductUrl(e.target.value)}
                  placeholder="https://yourstore.myshopify.com/products/..."
                  onKeyDown={e => e.key === 'Enter' && analyzeProduct()}
                  className="s-input" style={{ flex: 1 }} />
                <button onClick={analyzeProduct} disabled={loading || !productUrl.trim()} className="s-btn s-btn-primary">
                  {loading ? tx("Analyzing...") : tx("Analyze")}
                </button>
              </div>
              <div style={{ marginTop: 20, padding: '14px 18px', borderRadius: 10, border: '1px dashed rgba(140,180,61,0.4)', background: 'rgba(140,180,61,0.05)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 16 }}>
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 3 }}><StaticText text={"No API key yet?"} /></div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)' }}><StaticText text={"Run a demo to see the full flow with a sample pyjama set product."} /></div>
                </div>
                <button onClick={runDemo} disabled={loading} className="s-btn s-btn-accent-outline s-btn-sm whitespace-nowrap">
                  {loading ? tx("Loading...") : tx("Try Demo")}
                </button>
              </div>
            </div>
          )}

          {inputMode === 'myproducts' && (
            <div>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14, marginTop: 0 }}><StaticText text={"Pick a product from your connected Shopify stores."} /></p>
              <input value={productSearch} onChange={e => setProductSearch(e.target.value)} placeholder={tx("Search products...")} className="s-input mb-3.5" />
              {productsLoading ? (
                <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--text-muted)', fontSize: 13 }}><StaticText text={"Loading products..."} /></div>
              ) : filteredProducts.length === 0 ? (
                <div style={{ textAlign: 'center', padding: '32px 0', color: 'var(--text-muted)', fontSize: 13 }}>
                  {myProducts.length === 0 ? tx("No Shopify stores connected. Go to Settings.") : tx("No products match your search.")}
                </div>
              ) : (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 8, maxHeight: 360, overflowY: 'auto', paddingRight: 4 }}>
                  {filteredProducts.map(p => {
                    const sel = selectedMyProduct?.shopifyId === p.shopifyId;
                    return (
                      <div key={p.shopifyId} onClick={() => { setSelectedMyProduct(p); setProductImage(p.image); }}
                        style={{ display: 'flex', alignItems: 'center', gap: 14, padding: '12px 14px', borderRadius: 10, cursor: 'pointer', border: sel ? '2px solid var(--accent)' : '1px solid var(--border)', background: sel ? 'rgba(140,180,61,0.08)' : 'transparent' }}>
                        <div style={{ width: 52, height: 52, borderRadius: 8, overflow: 'hidden', flexShrink: 0, background: 'var(--bg)', border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          {p.image ? <img src={p.image} alt={p.title} style={{ width: '100%', height: '100%', objectFit: 'cover' }} /> : <span style={{ fontSize: 22, color: 'var(--text-muted)' }}>◈</span>}
                        </div>
                        <div style={{ flex: 1, minWidth: 0 }}>
                          <div style={{ fontWeight: 600, fontSize: 14, whiteSpace: 'nowrap', overflow: 'hidden', textOverflow: 'ellipsis' }}>{p.title}</div>
                          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 3 }}>{p.storeName} · ${p.price}</div>
                        </div>
                        <span className={`s-badge ${p.status === 'active' ? 's-badge-success' : 's-badge-muted'}`}>{p.status}</span>
                      </div>
                    );
                  })}
                </div>
              )}
              {selectedMyProduct && (
                <div style={{ marginTop: 16, display: 'flex', alignItems: 'center', gap: 14 }}>
                  <div style={{ flex: 1, fontSize: 13, color: 'var(--text-muted)' }}>
                    <StaticText text={"Selected:"} />{' '}<strong style={{ color: 'var(--text)' }}>{selectedMyProduct.title}</strong>
                  </div>
                  <button onClick={analyzeProduct} disabled={loading} className="s-btn s-btn-primary">
                    {loading ? tx("Analyzing...") : tx("Analyze Product")}
                  </button>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* STEP 2: Select Angle */}
      {step === 'select-angle' && analysis && (
        <div>
          {/* Product summary */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: '18px 24px', marginBottom: 20, display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 16 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', letterSpacing: '0.08em', marginBottom: 5, textTransform: 'uppercase' }}><StaticText text={"Product Analyzed"} /></div>
              <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 6 }}>{analysis.productName}</div>
              {analysis.primaryUseCase && (
                <div style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 600, marginBottom: 5, padding: '3px 8px', background: 'rgba(140,180,61,0.08)', borderRadius: 5, display: 'inline-block' }}>
                  <StaticText text={"Use case:"} />{' '}{analysis.primaryUseCase}
                </div>
              )}
              <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.5, marginTop: analysis.primaryUseCase ? 6 : 0 }}>{analysis.productSummary}</div>
            </div>
            <span style={{ fontSize: 12, fontWeight: 600, padding: '4px 10px', borderRadius: 20, flexShrink: 0,
              background: analysis.videoFriendliness === 'high' ? 'rgba(16,185,129,0.1)' : analysis.videoFriendliness === 'medium' ? 'rgba(245,158,11,0.1)' : 'rgba(239,68,68,0.1)',
              color: analysis.videoFriendliness === 'high' ? '#10b981' : analysis.videoFriendliness === 'medium' ? '#f59e0b' : '#ef4444' }}>
              <StaticText text={"Video:"} />{' '}{analysis.videoFriendliness}
            </span>
          </div>

          <h2 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}><StaticText text={"Pick a Marketing Angle"} /></h2>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 20, marginTop: 0 }}>
            <StaticText text={"The storyboard, hook, and image prompts will all be built around the angle you pick."} /></p>

          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {analysis.angles.map((angle, i) => {
              const styleColor = AD_STYLE_COLORS[angle.adStyle] || 'var(--accent)';
              return (
                <div key={i}
                  style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 22, cursor: 'pointer', transition: 'border-color 0.15s' }}
                  onMouseEnter={e => (e.currentTarget.style.borderColor = 'var(--accent)')}
                  onMouseLeave={e => (e.currentTarget.style.borderColor = 'var(--border)')}>

                  {/* Angle header */}
                  <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
                    <div>
                      <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 4 }}><StaticText text={"Angle"} />{' '}{i + 1}: {angle.angleName}</div>
                      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                        <span style={{ fontSize: 11, fontWeight: 600, padding: '3px 10px', borderRadius: 20, background: `${styleColor}20`, color: styleColor }}>
                          {angle.adStyle}
                        </span>
                        <span style={{ fontSize: 11, padding: '3px 10px', borderRadius: 20, background: 'var(--bg)', color: 'var(--text-muted)', border: '1px solid var(--border)' }}>
                          {angle.emotionalDriver}
                        </span>
                      </div>
                    </div>
                    <button onClick={() => pickAngle(angle)} className="s-btn s-btn-primary s-btn-sm whitespace-nowrap flex-shrink-0">
                      <StaticText text={"Use This Angle"} /></button>
                  </div>

                  {/* 8 points in 2 columns */}
                  <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 24px', marginBottom: 14 }}>
                    <div>
                      <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 3 }}><StaticText text={"Pain Point"} /></div>
                      <div style={{ fontSize: 13, lineHeight: 1.4 }}>{angle.mainPainPoint}</div>
                    </div>
                    <div>
                      <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 3 }}><StaticText text={"Target Persona"} /></div>
                      <div style={{ fontSize: 13, lineHeight: 1.4 }}>{angle.targetPersona}</div>
                    </div>
                    <div>
                      <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 3 }}><StaticText text={"Opening Visual"} /></div>
                      <div style={{ fontSize: 13, lineHeight: 1.4 }}>{angle.openingVisual}</div>
                    </div>
                    <div>
                      <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 3 }}><StaticText text={"UGC Creator Type"} /></div>
                      <div style={{ fontSize: 13, lineHeight: 1.4 }}>{angle.ugcCreatorType}</div>
                    </div>
                  </div>

                  {/* Hook variations */}
                  <div>
                    <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 8 }}><StaticText text={"Hook Variations"} /></div>
                    <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                      {angle.hookVariations.map((hook, h) => (
                        <div key={h} style={{ fontSize: 13, padding: '8px 12px', borderRadius: 8, background: h === 0 ? 'rgba(245,158,11,0.08)' : 'var(--bg)', border: `1px solid ${h === 0 ? 'rgba(245,158,11,0.2)' : 'var(--border)'}`, fontStyle: 'italic', color: h === 0 ? 'var(--text)' : 'var(--text-muted)' }}>
                          {h === 0 && <span style={{ fontSize: 10, fontWeight: 700, color: '#f59e0b', marginRight: 6, fontStyle: 'normal' }}><StaticText text={"BEST"} /></span>}
                          "{hook}"
                        </div>
                      ))}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      )}

      {/* STEP 3: Ad Type + Actor Setup */}
      {step === 'setup' && analysis && selectedAngle && (
        <div>
          {/* Selected angle summary */}
          <div style={{ background: 'rgba(140,180,61,0.06)', border: '1px solid rgba(140,180,61,0.2)', borderRadius: 12, padding: '14px 20px', marginBottom: 20, display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
            <div>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 3 }}><StaticText text={"Selected Angle"} /></div>
              <div style={{ fontSize: 14, fontWeight: 600 }}>{selectedAngle.angleName}</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2, fontStyle: 'italic' }}>"{selectedAngle.hookVariations[0]}"</div>
            </div>
            <button onClick={() => { setStep('select-angle'); setSelectedType(''); setActorPrefs(''); }}
              style={{ padding: '7px 14px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', fontSize: 12, cursor: 'pointer', whiteSpace: 'nowrap' }}>
              <StaticText text={"Change Angle"} /></button>
          </div>

          {/* Ad Type Selection */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24, marginBottom: 20 }}>
            <h2 style={{ fontSize: 16, fontWeight: 600, marginBottom: 16 }}><StaticText text={"Select Ad Video Type"} /></h2>
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12 }}>
              {AD_TYPES.map(type => (
                <div key={type.id} onClick={() => setSelectedType(type.id)}
                  style={{ padding: '16px 18px', borderRadius: 10, cursor: 'pointer', position: 'relative',
                    border: selectedType === type.id ? '2px solid var(--accent)' : '1px solid var(--border)',
                    background: selectedType === type.id ? 'rgba(140,180,61,0.08)' : 'transparent' }}>
                  <div style={{ fontSize: 20, marginBottom: 8 }}>{type.icon}</div>
                  <div style={{ fontWeight: 600, fontSize: 13, marginBottom: 4 }}>{tx(type.label)}</div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.5 }}>{tx(type.desc)}</div>
                  {type.scenes && (
                    <div style={{ marginTop: 8, fontSize: 11, fontWeight: 700, color: 'var(--accent)' }}>{type.scenes} {' '}<StaticText text={"scenes"} /></div>
                  )}
                </div>
              ))}
            </div>
          </div>

          {/* Actor Setup — auto-filled when type is selected */}
          {selectedType && (
            <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24 }}>
              <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 6 }}>
                <h2 style={{ fontSize: 16, fontWeight: 600, margin: 0 }}><StaticText text={"Actor & Scene Setup"} /></h2>
                <button onClick={autoSuggestActor} disabled={suggestingActor}
                  style={{ padding: '7px 16px', borderRadius: 8, border: '1px solid rgba(140,180,61,0.5)', background: 'rgba(140,180,61,0.08)', color: 'var(--accent)', fontWeight: 600, fontSize: 12, cursor: suggestingActor ? 'wait' : 'pointer', opacity: suggestingActor ? 0.6 : 1 }}>
                  {suggestingActor ? tx("Generating...") : tx("Re-suggest")}
                </button>
              </div>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', marginBottom: 14 }}>
                <StaticText text={"Auto-filled from your selected angle. Edit if needed, or click Re-suggest for a different take."} /></p>

              {actorReasoning && (
                <div style={{ marginBottom: 12, padding: '10px 14px', borderRadius: 8, background: 'rgba(140,180,61,0.06)', border: '1px solid rgba(140,180,61,0.2)', fontSize: 12, color: 'var(--text-muted)' }}>
                  <strong style={{ color: 'var(--accent)' }}><StaticText text={"Why this setup:"} /></strong> {actorReasoning}
                </div>
              )}

              {suggestingActor ? (
                <div style={{ padding: '20px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                  <StaticText text={"AI is generating actor setup from your angle..."} /></div>
              ) : (
                <textarea value={actorPrefs} onChange={e => { setActorPrefs(e.target.value); setActorReasoning(''); }}
                  rows={4}
                  placeholder={tx("Waiting for AI suggestion, or type your own setup here...")}
                  style={{ width: '100%', padding: '12px 14px', borderRadius: 8, boxSizing: 'border-box', border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 13, resize: 'vertical', outline: 'none', lineHeight: 1.6 }} />
              )}

              <button onClick={generateStoryboard} disabled={loading || !actorPrefs.trim() || suggestingActor}
                style={{ marginTop: 14, padding: '12px 28px', borderRadius: 8, border: 'none', background: 'var(--accent)', color: '#fff', fontWeight: 600, fontSize: 14, cursor: loading ? 'wait' : 'pointer', opacity: (loading || suggestingActor) ? 0.7 : 1 }}>
                {loading ? tx("Generating Storyboard...") : tx("Generate Storyboard")}
              </button>
            </div>
          )}
        </div>
      )}

      {/* STEP 4: Storyboard */}
      {step === 'storyboard' && storyboard && (
        <div>
          {/* Header */}
          <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 24, marginBottom: 20 }}>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16 }}>
              <div>
                <h2 style={{ fontSize: 17, fontWeight: 600, margin: 0 }}><StaticText text={"Storyboard"} /></h2>
                <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                  {storyboard.scenes?.length} {' '}<StaticText text="scenes ·" />{' '}{storyboard.totalDuration}<StaticText text={"s total · all images 9:16"} /></div>
              </div>
              <button onClick={reset}
                style={{ padding: '8px 16px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', fontSize: 13, cursor: 'pointer' }}>
                <StaticText text={"Start New"} /></button>
            </div>

            {/* Hook */}
            <div style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.2)', borderRadius: 8, padding: '12px 16px', marginBottom: 12 }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#f59e0b', marginBottom: 4, textTransform: 'uppercase', letterSpacing: '0.08em' }}><StaticText text={"Hook"} /></div>
              <div style={{ fontSize: 15, fontWeight: 600, fontStyle: 'italic' }}>"{storyboard.hook}"</div>
            </div>

            {/* CTA */}
            {storyboard.cta && (
              <div style={{ background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.2)', borderRadius: 8, padding: '10px 16px' }}>
                <div style={{ fontSize: 11, fontWeight: 700, color: '#10b981', marginBottom: 3, textTransform: 'uppercase', letterSpacing: '0.08em' }}><StaticText text={"CTA"} /></div>
                <div style={{ fontSize: 14, fontWeight: 600 }}>{storyboard.cta}</div>
              </div>
            )}
          </div>

          {/* Scenes */}
          <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
            {storyboard.scenes?.map((scene, i) => (
              <div key={i} style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, overflow: 'hidden' }}>
                {/* Scene header */}
                <div style={{ background: 'rgba(255,255,255,0.03)', padding: '10px 18px', borderBottom: '1px solid var(--border)', display: 'flex', alignItems: 'center', gap: 12 }}>
                  <span style={{ fontWeight: 700, fontSize: 14 }}><StaticText text={"Scene"} />{' '}{i + 1} — {scene.label}</span>
                  <span style={{ fontSize: 12, color: 'var(--text-muted)', background: 'var(--bg)', padding: '2px 8px', borderRadius: 20, border: '1px solid var(--border)' }}>{scene.duration}s</span>
                  {scene.speech !== undefined && (
                    <span style={{ fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 20,
                      background: scene.speech ? 'rgba(140,180,61,0.1)' : 'rgba(156,163,175,0.1)',
                      color: scene.speech ? 'var(--accent)' : 'var(--text-muted)' }}>
                      {scene.speech ? tx("Speech") : tx("Silent")}
                    </span>
                  )}
                </div>

                <div style={{ padding: 18 }}>
                  {/* Scene description (brief context) */}
                  {scene.description && (
                    <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 14px', lineHeight: 1.6, fontStyle: 'italic' }}>{scene.description}</p>
                  )}

                  <div style={{ display: 'grid', gridTemplateColumns: imageUrls[i] ? '1fr 1fr' : '1fr', gap: 16 }}>
                    <div>
                      {/* Image section */}
                      <div style={{ marginBottom: 12 }}>
                        <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', marginBottom: 8 }}>
                          <div style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em' }}>
                            <StaticText text={"Image Prompt"} /></div>
                          <button onClick={() => generateImage(i, scene.imagePrompt)} disabled={generatingImages.has(i) || (scene.speech && i > 0 && !imageUrls[0])}
                            title={scene.speech && i > 0 && !imageUrls[0] ? 'Generate Scene 1 first — it locks the avatar for all other scenes' : undefined}
                            style={{ padding: '5px 14px', borderRadius: 6, border: 'none', background: generatingImages.has(i) ? 'rgba(140,180,61,0.4)' : (scene.speech && i > 0 && !imageUrls[0]) ? 'rgba(156,163,175,0.3)' : 'var(--accent)', color: '#fff', fontWeight: 600, fontSize: 11, cursor: (generatingImages.has(i) || (scene.speech && i > 0 && !imageUrls[0])) ? 'not-allowed' : 'pointer' }}>
                            {generatingImages.has(i) ? tx("Generating...") : imageUrls[i] ? tx("Re-generate") : tx("Generate Image")}
                          </button>
                        </div>
                        {scene.speech && i > 0 && !imageUrls[0] && (
                          <div style={{ fontSize: 11, color: '#f59e0b', marginBottom: 8, padding: '5px 8px', background: 'rgba(245,158,11,0.08)', borderRadius: 6, border: '1px solid rgba(245,158,11,0.2)' }}>
                            <StaticText text={"Generate Scene 1 first — it locks the avatar so all scenes show the same person."} /></div>
                        )}
                        <div style={{ fontSize: 12, lineHeight: 1.6, background: 'var(--bg)', borderRadius: 8, padding: '10px 12px', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>
                          {scene.imagePrompt}
                        </div>
                      </div>

                      {/* Grok prompt — video + script combined, single copy */}
                      <GrokBlock
                        videoPrompt={scene.videoPrompt}
                        speechScript={scene.speech ? scene.speechScript : undefined}
                      />
                    </div>

                    {/* Generated image preview */}
                    {imageUrls[i] && (
                      <div style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 8 }}>
                        <div style={{ fontSize: 11, fontWeight: 600, color: '#10b981', textTransform: 'uppercase', letterSpacing: '0.07em', alignSelf: 'flex-start' }}><StaticText text={"Generated"} /></div>
                        <div style={{ borderRadius: 10, overflow: 'hidden', border: '1px solid var(--border)', aspectRatio: '9/16', width: '100%', maxWidth: 200, margin: '0 auto' }}>
                          <img src={imageUrls[i]} alt={`${tx("Scene")} ${i + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        </div>
                        <a href={imageUrls[i]} target="_blank" rel="noreferrer"
                          style={{ fontSize: 11, color: 'var(--accent)', textDecoration: 'none' }}>
                          <StaticText text={"Open full size"} /></a>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            ))}
          </div>

          {/* Next Steps */}
          <div style={{ marginTop: 20, background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 20 }}>
            <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 10 }}><StaticText text={"Next Steps"} /></div>
            <ol style={{ margin: 0, padding: '0 0 0 18px', fontSize: 13, color: 'var(--text-muted)', lineHeight: 2.2 }}>
              <li><StaticText text={"Click"} />{' '}<strong style={{ color: 'var(--text)' }}><StaticText text={"Generate Image"} /></strong> {' '}<StaticText text={"on each scene — images download at 9:16"} /></li>
              <li><StaticText text={"Upload each generated image to"} />{' '}<strong style={{ color: 'var(--text)' }}>Grok</strong> {' '}<StaticText text={"with the Video Prompt — generate clips one by one"} /></li>
              <li><StaticText text={"Import clips into"} />{' '}<strong style={{ color: 'var(--text)' }}>CapCut</strong> {' '}<StaticText text={"in scene order, add music + transitions"} /></li>
              <li><StaticText text={"Publish"} /></li>
            </ol>
          </div>
        </div>
      )}
      </>)}
      </div>
    </div>
  );
}
