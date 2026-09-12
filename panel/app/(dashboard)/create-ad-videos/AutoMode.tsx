'use client';
import { useState, useEffect, useRef } from 'react';
import { StaticText, useTranslation } from '@/lib/i18n';
import { VIDEO_MODELS, IMAGE_MODELS, modelHasAudio, estimateVideoCost, COMPOSITE_IMAGE_COST } from './videoModels';

// ─── Types ────────────────────────────────────────────────────────────────────

interface Product {
  shopifyId: number;
  title: string;
  image: string | null;
  storeName: string;
  storeDomain: string;
  bodyHtml: string | null;
  price: string;
}

interface Avatar {
  id: number;
  label: string;
  country: string;
  description: string;
  image_url: string;
  created_at: string;
}

interface GeneratedAvatar {
  index: number;
  description: string;
  imageUrl: string | null;
  error: string | null;
}

interface Scene {
  label: string;
  type: string;
  duration: number;
  spokenLine: string;
  visualPrompt: string;
}

interface MultiSceneResult {
  scenes: Scene[];
  hookOverlayText: string;
  ctaOverlayText: string;
  totalDuration: number;
}

interface SceneProgress {
  status: 'idle' | 'submitting' | 'in_queue' | 'in_progress' | 'completed' | 'failed';
  videoUrl?: string;
  error?: string;
  requestId?: string;
  statusUrl?: string;
  responseUrl?: string;
  model?: string;
  provider?: string;
}

// ─── Constants ───────────────────────────────────────────────────────────────

const COUNTRIES = [
  { code: 'TR', label: '🇹🇷 Turkey' },
  { code: 'US', label: '🇺🇸 United States' },
  { code: 'DE', label: '🇩🇪 Germany' },
  { code: 'GB', label: '🇬🇧 United Kingdom' },
  { code: 'FR', label: '🇫🇷 France' },
  { code: 'ES', label: '🇪🇸 Spain' },
  { code: 'AU', label: '🇦🇺 Australia' },
  { code: 'NL', label: '🇳🇱 Netherlands' },
  { code: 'AE', label: '🇦🇪 UAE' },
  { code: 'SA', label: '🇸🇦 Saudi Arabia' },
  { code: 'BR', label: '🇧🇷 Brazil' },
  { code: 'IT', label: '🇮🇹 Italy' },
  { code: 'PL', label: '🇵🇱 Poland' },
  { code: 'CA', label: '🇨🇦 Canada' },
];

const TEMPLATE_TYPES = [
  { key: 'Product in Hand', desc: 'Hold & examine the product naturally' },
  { key: 'Storytelling', desc: 'Before/after personal story' },
  { key: 'Unboxing', desc: 'Open & react to the product' },
  { key: 'Problem-Solution', desc: 'Pain point → this product fixed it' },
  { key: 'Reaction', desc: 'Try it on camera, authentic reaction' },
];

const DURATIONS = [
  { val: 15, label: '15s', hint: '3 scenes' },
  { val: 30, label: '30s', hint: '4–5 scenes' },
  { val: 45, label: '45s', hint: '5–6 scenes' },
];


// ─── Helpers ──────────────────────────────────────────────────────────────────

function stripHtml(html: string | null) {
  if (!html) return '';
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600);
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(reader.result as string);
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

// ─── UI Components ───────────────────────────────────────────────────────────

function Card({ children, style }: { children: React.ReactNode; style?: React.CSSProperties }) {
  return (
    <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 20, ...style }}>
      {children}
    </div>
  );
}

function SectionTitle({ step, title }: { step: number; title: string }) {
  return (
    <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
      <div style={{
        width: 26, height: 26, borderRadius: '50%', background: 'var(--accent)', color: '#fff',
        fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', flexShrink: 0,
      }}>{step}</div>
      <div style={{ fontSize: 14, fontWeight: 600 }}>{title}</div>
    </div>
  );
}

function Spinner() {
  return (
    <span style={{
      display: 'inline-block', width: 14, height: 14,
      border: '2px solid currentColor', borderTopColor: 'transparent',
      borderRadius: '50%', animation: 'spin 0.7s linear infinite',
    }} />
  );
}

function TabBtn({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button onClick={onClick} style={{
      padding: '7px 16px', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer',
      border: `1.5px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
      background: active ? 'var(--accent)' : 'transparent',
      color: active ? '#fff' : 'var(--text)',
      transition: 'all 0.15s',
    }}>{children}</button>
  );
}

function Btn({
  onClick, disabled, loading, children, variant = 'primary', style,
}: {
  onClick?: () => void; disabled?: boolean; loading?: boolean;
  children: React.ReactNode; variant?: 'primary' | 'secondary' | 'danger';
  style?: React.CSSProperties;
}) {
  return (
    <button
      style={{
        display: 'inline-flex', alignItems: 'center', gap: 6,
        padding: '8px 16px', borderRadius: 8, fontSize: 13, fontWeight: 600, cursor: 'pointer',
        border: '1px solid transparent', transition: 'opacity 0.15s',
        opacity: disabled || loading ? 0.55 : 1,
        pointerEvents: disabled || loading ? 'none' : 'auto',
        ...(variant === 'primary' ? { background: 'var(--accent)', color: '#fff' } :
          variant === 'danger' ? { background: '#ef4444', color: '#fff' } :
            { background: 'var(--surface-2, #f3f4f6)', color: 'var(--text)', border: '1px solid var(--border)' }),
        ...style,
      }}
      onClick={onClick}
      disabled={disabled || loading}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

function AvatarCard({
  imageUrl, label, sublabel, selected, onSelect, onDelete,
}: {
  imageUrl: string; label: string; sublabel?: string;
  selected: boolean; onSelect: () => void; onDelete?: () => void;
}) {
  const { tx } = useTranslation();
  return (
    <div style={{ position: 'relative' }}>
      <button onClick={onSelect} style={{
        width: '100%', padding: 8, borderRadius: 10, cursor: 'pointer', textAlign: 'center',
        border: `2px solid ${selected ? 'var(--accent)' : 'var(--border)'}`,
        background: selected ? 'rgba(99,102,241,0.06)' : 'var(--surface)',
        transition: 'border-color 0.15s',
      }}>
        <img src={imageUrl} alt={label}
          style={{ width: '100%', aspectRatio: '1/1', objectFit: 'cover', borderRadius: 6, marginBottom: 5 }} />
        <div style={{ fontSize: 11, fontWeight: 600, lineHeight: 1.3 }}>{label}</div>
        {sublabel && <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{sublabel}</div>}
      </button>
      {onDelete && (
        <button onClick={onDelete} title={tx("Remove")}
          style={{
            position: 'absolute', top: 4, right: 4, width: 18, height: 18,
            borderRadius: '50%', background: '#ef444488', color: '#fff',
            border: 'none', cursor: 'pointer', fontSize: 12,
            display: 'flex', alignItems: 'center', justifyContent: 'center',
          }}>×</button>
      )}
    </div>
  );
}

// ─── Scene status badge ───────────────────────────────────────────────────────

const SCENE_TYPE_COLORS: Record<string, string> = {
  hook: '#f59e0b', problem: '#ef4444', solution: '#8CB43D',
  proof: '#3b82f6', cta: '#10b981',
};

function SceneStatusDot({ status }: { status: SceneProgress['status'] }) {
  const cfg = {
    idle:       { bg: 'var(--border)', content: '' },
    submitting: { bg: 'var(--accent)', content: <Spinner /> },
    in_queue:   { bg: '#f59e0b', content: '⏳' },
    in_progress:{ bg: 'var(--accent)', content: <Spinner /> },
    completed:  { bg: '#10b981', content: '✓' },
    failed:     { bg: '#ef4444', content: '✗' },
  }[status];
  return (
    <div style={{
      width: 22, height: 22, borderRadius: '50%', flexShrink: 0,
      background: cfg.bg, color: '#fff', fontSize: 10, fontWeight: 700,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>{cfg.content}</div>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function AutoMode() {
  const { tx } = useTranslation();
  // Step 1 — settings
  const [country, setCountry] = useState('US');
  const [templateType, setTemplateType] = useState('Product in Hand');
  const [duration, setDuration] = useState(30);
  const [showOverlays, setShowOverlays] = useState(true);
  const [videoModel, setVideoModel] = useState('grok-imagine-video');
  const [selectedResolution, setSelectedResolution] = useState('480p');
  const [imageModel, setImageModel] = useState('gpt-image-2');
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9'>('9:16');

  // Step 2 — product
  const [products, setProducts] = useState<Product[]>([]);
  const [productsLoading, setProductsLoading] = useState(true);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);

  // Step 3 — avatar
  const [avatarTab, setAvatarTab] = useState<'library' | 'generate' | 'upload'>('library');
  const [savedAvatars, setSavedAvatars] = useState<Avatar[]>([]);
  const [savedLoading, setSavedLoading] = useState(true);
  const [selectedAvatar, setSelectedAvatar] = useState<Avatar | null>(null);
  const [generatedAvatars, setGeneratedAvatars] = useState<GeneratedAvatar[]>([]);
  const [generatingAvatars, setGeneratingAvatars] = useState(false);
  const [selectedGenAvatar, setSelectedGenAvatar] = useState<GeneratedAvatar | null>(null);
  const [genSaveLabel, setGenSaveLabel] = useState('');
  const [genSaveCountry, setGenSaveCountry] = useState('US');
  const [savingGenAvatar, setSavingGenAvatar] = useState(false);
  const [uploadPreview, setUploadPreview] = useState<string | null>(null);
  const [uploadLabel, setUploadLabel] = useState('');
  const [uploadCountry, setUploadCountry] = useState('US');
  const [uploadDesc, setUploadDesc] = useState('');
  const [savingUpload, setSavingUpload] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [avatarError, setAvatarError] = useState('');

  // Step 4 — generation
  const [multiSceneResult, setMultiSceneResult] = useState<MultiSceneResult | null>(null);
  const [sceneProgress, setSceneProgress] = useState<SceneProgress[]>([]);
  const [finalVideoBase64, setFinalVideoBase64] = useState<string | null>(null);
  const [genError, setGenError] = useState('');
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [compositingImage, setCompositingImage] = useState(false);
  const [compositeStatus, setCompositeStatus] = useState<'idle' | 'compositing' | 'done' | 'failed' | 'skipped'>('idle');
  const [generatingClips, setGeneratingClips] = useState(false);
  const [mergingVideo, setMergingVideo] = useState(false);

  // ── Data loading ──────────────────────────────────────────────────────────
  useEffect(() => {
    fetch('/api/shopify/products')
      .then(r => r.json())
      .then(d => setProducts(d.products ?? []))
      .catch(() => setProducts([]))
      .finally(() => setProductsLoading(false));
  }, []);

  useEffect(() => { loadAvatars(); }, []);

  function loadAvatars() {
    setSavedLoading(true);
    fetch('/api/ugc-avatars')
      .then(r => r.json())
      .then(d => setSavedAvatars(d.avatars ?? []))
      .catch(() => setSavedAvatars([]))
      .finally(() => setSavedLoading(false));
  }

  // ── Active avatar ─────────────────────────────────────────────────────────
  const activeAvatar = (() => {
    if (avatarTab === 'library' && selectedAvatar)
      return { description: selectedAvatar.description, imageUrl: selectedAvatar.image_url };
    if (avatarTab === 'generate' && selectedGenAvatar?.imageUrl)
      return { description: selectedGenAvatar.description, imageUrl: selectedGenAvatar.imageUrl };
    if (avatarTab === 'upload' && uploadPreview)
      return { description: uploadDesc || uploadLabel || tx('Uploaded avatar'), imageUrl: uploadPreview };
    return null;
  })();

  const canGenerate = !!selectedProduct && !!activeAvatar;
  const isRunning = generatingPlan || generatingClips || mergingVideo;

  // ── Avatar handlers ───────────────────────────────────────────────────────
  async function handleGenerateAvatars() {
    setGeneratingAvatars(true);
    setAvatarError('');
    setGeneratedAvatars([]);
    setSelectedGenAvatar(null);
    try {
      const res = await fetch('/api/ad-videos/generate-avatars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ country, templateType, imageModel }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? tx('Avatar generation failed'));
      setGeneratedAvatars(data.avatars ?? []);
    } catch (e: unknown) {
      setAvatarError(e instanceof Error ? e.message : tx('Failed to generate avatars'));
    } finally {
      setGeneratingAvatars(false);
    }
  }

  async function handleSaveGenAvatar() {
    if (!selectedGenAvatar?.imageUrl || !genSaveLabel.trim()) return;
    setSavingGenAvatar(true);
    setAvatarError('');
    try {
      const res = await fetch('/api/ugc-avatars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: genSaveLabel.trim(), country: genSaveCountry,
          description: selectedGenAvatar.description, imageUrl: selectedGenAvatar.imageUrl,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? tx('Save failed'));
      const saved: Avatar = { id: data.id, label: data.label, country: data.country, description: data.description, image_url: data.imageUrl, created_at: new Date().toISOString() };
      setSavedAvatars(prev => [saved, ...prev]);
      setSelectedAvatar(saved);
      setGenSaveLabel('');
      setAvatarTab('library');
    } catch (e: unknown) {
      setAvatarError(e instanceof Error ? e.message : tx('Save failed'));
    } finally {
      setSavingGenAvatar(false);
    }
  }

  async function handleFilePick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const b64 = await fileToBase64(file);
    setUploadPreview(b64);
    if (!uploadLabel) setUploadLabel(file.name.replace(/\.[^.]+$/, '').replace(/[-_]/g, ' '));
  }

  async function handleSaveUpload() {
    if (!uploadPreview || !uploadLabel.trim()) return;
    setSavingUpload(true);
    setAvatarError('');
    try {
      const res = await fetch('/api/ugc-avatars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label: uploadLabel.trim(), country: uploadCountry,
          description: uploadDesc.trim() || uploadLabel.trim(), imageUrl: uploadPreview,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? tx('Save failed'));
      const saved: Avatar = { id: data.id, label: data.label, country: data.country, description: data.description, image_url: data.imageUrl, created_at: new Date().toISOString() };
      setSavedAvatars(prev => [saved, ...prev]);
      setSelectedAvatar(saved);
      setUploadPreview(null); setUploadLabel(''); setUploadDesc('');
      if (fileInputRef.current) fileInputRef.current.value = '';
      setAvatarTab('library');
    } catch (e: unknown) {
      setAvatarError(e instanceof Error ? e.message : tx('Save failed'));
    } finally {
      setSavingUpload(false);
    }
  }

  async function handleDeleteAvatar(id: number) {
    if (!confirm(tx('Delete this avatar?'))) return;
    await fetch(`/api/ugc-avatars/${id}`, { method: 'DELETE' });
    setSavedAvatars(prev => prev.filter(a => a.id !== id));
    if (selectedAvatar?.id === id) setSelectedAvatar(null);
  }

  // ── Generation pipeline ───────────────────────────────────────────────────
  async function runPipeline() {
    if (!selectedProduct || !activeAvatar) return;

    setMultiSceneResult(null);
    setSceneProgress([]);
    setFinalVideoBase64(null);
    setGenError('');
    setCompositeStatus('idle');

    // ── 1: Get scene plan from Claude ────────────────────────────────────────
    setGeneratingPlan(true);
    let plan: MultiSceneResult;
    try {
      const res = await fetch('/api/ad-videos/auto-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          country, templateType,
          productTitle: selectedProduct.title,
          productDescription: stripHtml(selectedProduct.bodyHtml),
          avatarDescription: activeAvatar.description,
          videoDuration: duration,
          aspectRatio,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? tx('Plan generation failed'));
      plan = data as MultiSceneResult;
      setMultiSceneResult(plan);
      setSceneProgress(plan.scenes.map(() => ({ status: 'idle' as const })));
    } catch (e: unknown) {
      setGenError(e instanceof Error ? e.message : tx('Scene plan generation failed'));
      setGeneratingPlan(false);
      return;
    } finally {
      setGeneratingPlan(false);
    }

    // ── 1.5: Create avatar+product composite image ───────────────────────────
    // Composites the selected avatar with the product image so ALL clips
    // use a reference frame that actually shows the product. Falls back
    // to avatar-only if the product has no image or the API call fails.
    let compositeImageUrl = activeAvatar.imageUrl;

    if (selectedProduct.image) {
      setCompositingImage(true);
      setCompositeStatus('compositing');
      try {
        const compositeRes = await fetch('/api/ad-videos/composite-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            avatarImageUrl: activeAvatar.imageUrl,
            productImageUrl: selectedProduct.image,
            avatarDescription: activeAvatar.description,
            productTitle: selectedProduct.title,
            templateType,
            aspectRatio,
          }),
        });
        const compositeData = await compositeRes.json();
        if (compositeRes.ok && compositeData.imageUrl) {
          compositeImageUrl = compositeData.imageUrl;
          setCompositeStatus('done');
        } else {
          setCompositeStatus('failed');
        }
      } catch {
        setCompositeStatus('failed');
      } finally {
        setCompositingImage(false);
      }
    } else {
      setCompositeStatus('skipped');
    }

    // ── 2: Submit all scene clips in parallel ────────────────────────────────
    setGeneratingClips(true);

    type Sub = {
      requestId: string; statusUrl?: string; responseUrl?: string;
      model?: string; videoModel?: string; resolution?: string; durationSec?: number;
      provider?: string;
    };

    const submissions: (Sub | null)[] = await Promise.all(
      plan.scenes.map(async (scene, i) => {
        setSceneProgress(prev => { const n = [...prev]; n[i] = { status: 'submitting' }; return n; });
        try {
          const res = await fetch('/api/ad-videos/generate-sora', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              videoPrompt: scene.visualPrompt,
              duration: scene.duration,
              generateAudio: modelHasAudio(videoModel),
              compositeImageUrl,
              videoModel,
              aspectRatio,
              resolution: selectedResolution,
            }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error ?? tx('Submit failed'));
          const sub: Sub = {
            requestId: data.requestId,
            statusUrl: data.statusUrl,
            responseUrl: data.responseUrl,
            model: data.model,
            videoModel: data.videoModel,
            resolution: data.resolution,
            durationSec: scene.duration,
            provider: data.provider,
          };
          setSceneProgress(prev => { const n = [...prev]; n[i] = { status: 'in_queue', ...sub }; return n; });
          return sub;
        } catch (e: unknown) {
          setSceneProgress(prev => { const n = [...prev]; n[i] = { status: 'failed', error: e instanceof Error ? e.message : tx('Submit failed') }; return n; });
          return null;
        }
      })
    );

    // ── 3: Poll all scenes in parallel until complete ────────────────────────
    const videoUrls: (string | null)[] = new Array(plan.scenes.length).fill(null);
    const pending = new Set(submissions.map((s, i) => s ? i : -1).filter(i => i >= 0));
    const deadline = Date.now() + 15 * 60 * 1000;

    while (pending.size > 0 && Date.now() < deadline) {
      await new Promise(r => setTimeout(r, 6000));
      await Promise.all([...pending].map(async (i) => {
        const sub = submissions[i];
        if (!sub) { pending.delete(i); return; }
        try {
          const params = new URLSearchParams({ requestId: sub.requestId });
          if (sub.statusUrl) params.set('statusUrl', sub.statusUrl);
          if (sub.responseUrl) params.set('responseUrl', sub.responseUrl);
          if (sub.model) params.set('model', sub.model);
          if (sub.videoModel) params.set('videoModel', sub.videoModel);
          if (sub.resolution) params.set('resolution', sub.resolution);
          if (sub.durationSec) params.set('durationSec', String(sub.durationSec));
          if (sub.provider) params.set('provider', sub.provider);
          const res = await fetch(`/api/ad-videos/generate-sora?${params}`);
          const data = await res.json() as { status: string; videoUrl?: string; error?: string };
          if (data.status === 'COMPLETED' && data.videoUrl) {
            videoUrls[i] = data.videoUrl;
            pending.delete(i);
            setSceneProgress(prev => { const n = [...prev]; n[i] = { ...n[i], status: 'completed', videoUrl: data.videoUrl }; return n; });
          } else if (data.status === 'FAILED') {
            pending.delete(i);
            setSceneProgress(prev => { const n = [...prev]; n[i] = { ...n[i], status: 'failed', error: data.error ?? 'Failed' }; return n; });
          } else {
            setSceneProgress(prev => { const n = [...prev]; n[i] = { ...n[i], status: 'in_progress' }; return n; });
          }
        } catch { /* network glitch — retry next cycle */ }
      }));
    }

    setGeneratingClips(false);

    // ── 4: Stitch clips ──────────────────────────────────────────────────────
    const completedUrls = videoUrls.filter(Boolean) as string[];
    if (completedUrls.length === 0) {
      setGenError(tx('All scene clips failed to generate. Check fal.ai API key and balance.'));
      return;
    }

    setMergingVideo(true);
    try {
      const res = await fetch('/api/ad-videos/merge-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoUrls: completedUrls,
          overlays: showOverlays
            ? { hook: plan.hookOverlayText, cta: plan.ctaOverlayText }
            : null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? tx('Merge failed'));
      setFinalVideoBase64(data.videoBase64);
    } catch (e: unknown) {
      setGenError(e instanceof Error ? e.message : tx('Video merge failed'));
    } finally {
      setMergingVideo(false);
    }
  }

  function reset() {
    setMultiSceneResult(null);
    setSceneProgress([]);
    setFinalVideoBase64(null);
    setGenError('');
    setCompositeStatus('idle');
    setCompositingImage(false);
  }

  // ─── Render ───────────────────────────────────────────────────────────────
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>

      {/* Step 1 — Target Market */}
      <Card>
        <SectionTitle step={1} title={tx("Target Market & Format")} />
        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}><StaticText text={"Country"} /></label>
            <select value={country} onChange={e => setCountry(e.target.value)}
              style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', fontSize: 13 }}>
              {COUNTRIES.map(c => <option key={c.code} value={c.code}>{tx(c.label)}</option>)}
            </select>
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}><StaticText text={"UGC Template"} /></label>
            <select value={templateType} onChange={e => setTemplateType(e.target.value)}
              style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', fontSize: 13 }}>
              {TEMPLATE_TYPES.map(t => <option key={t.key} value={t.key}>{tx(t.key)}</option>)}
            </select>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
              {tx(TEMPLATE_TYPES.find(t => t.key === templateType)?.desc ?? '')}
            </div>
          </div>
          <div>
            <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}><StaticText text={"Total Duration"} /></label>
            <div style={{ display: 'flex', gap: 8 }}>
              {DURATIONS.map(d => (
                <button key={d.val} onClick={() => setDuration(d.val)}
                  style={{
                    flex: 1, padding: '8px 4px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer',
                    border: `1.5px solid ${duration === d.val ? 'var(--accent)' : 'var(--border)'}`,
                    background: duration === d.val ? 'var(--accent)' : 'transparent',
                    color: duration === d.val ? '#fff' : 'var(--text)',
                  }}>
                  {d.label}
                  <div style={{ fontSize: 10, fontWeight: 400, opacity: 0.8 }}>{tx(d.hint)}</div>
                </button>
              ))}
            </div>
          </div>
        </div>

        {/* Aspect ratio */}
        <div style={{ marginTop: 14 }}>
          <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}><StaticText text={"Aspect Ratio"} /></label>
          <div style={{ display: 'flex', gap: 8 }}>
            {([
              { ar: '9:16' as const, label: '9:16 Vertical', hint: 'TikTok · Reels · Shorts' },
              { ar: '16:9' as const, label: '16:9 Horizontal', hint: 'YouTube · Ads · Website' },
            ]).map(({ ar, label, hint }) => (
              <button key={ar} onClick={() => setAspectRatio(ar)} style={{
                flex: 1, padding: '8px 12px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer',
                border: `1.5px solid ${aspectRatio === ar ? 'var(--accent)' : 'var(--border)'}`,
                background: aspectRatio === ar ? 'var(--accent)' : 'transparent',
                color: aspectRatio === ar ? '#fff' : 'var(--text)',
                textAlign: 'center',
              }}>
                {tx(label)}
                <div style={{ fontSize: 10, fontWeight: 400, opacity: 0.8 }}>{tx(hint)}</div>
              </button>
            ))}
          </div>
        </div>

        {/* Text overlay toggle */}
        <div style={{ marginTop: 14, padding: '10px 14px', borderRadius: 8, border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12 }}>
          <div>
            <div style={{ fontSize: 13, fontWeight: 600 }}><StaticText text={"Text overlays"} /></div>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>

              <StaticText text={"Hook caption on first scene + CTA on last scene (ffmpeg-burned)"} />
            </div>
          </div>
          <button
            onClick={() => setShowOverlays(v => !v)}
            style={{
              width: 46, height: 26, borderRadius: 13, border: 'none', cursor: 'pointer', flexShrink: 0,
              background: showOverlays ? 'var(--accent)' : 'var(--border)', position: 'relative', transition: 'background 0.2s',
            }}>
            <span style={{
              position: 'absolute', top: 3, left: showOverlays ? 23 : 3,
              width: 20, height: 20, borderRadius: '50%', background: '#fff',
              transition: 'left 0.2s', display: 'block',
            }} />
          </button>
        </div>

        {/* Video model selector */}
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}><StaticText text={"Video Generation Model"} /></div>
          <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
            {VIDEO_MODELS.map(m => {
              const active = videoModel === m.id;
              return (
                <button
                  key={m.id}
                  onClick={() => !m.disabled && setVideoModel(m.id)}
                  disabled={m.disabled}
                  title={tx(m.note)}
                  style={{
                    flexShrink: 0,
                    width: 148,
                    padding: '10px 12px',
                    borderRadius: 10,
                    border: `1.5px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                    background: active ? 'rgba(99,102,241,0.07)' : 'var(--surface)',
                    cursor: m.disabled ? 'not-allowed' : 'pointer',
                    opacity: m.disabled ? 0.45 : 1,
                    textAlign: 'left',
                    transition: 'border-color 0.15s, background 0.15s',
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 700, color: active ? 'var(--accent)' : 'var(--text)', marginBottom: 4 }}>
                    {m.label}
                  </div>
                  <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 5 }}>
                    <span style={{ fontSize: 9, fontWeight: 700, padding: '2px 5px', borderRadius: 4, background: 'rgba(99,102,241,0.12)', color: 'var(--accent)' }}>
                      {m.provider}
                    </span>
                    <span style={{ fontSize: 9, fontWeight: 700, padding: '2px 5px', borderRadius: 4, background: `${m.badgeColor}22`, color: m.badgeColor }}>
                      {tx(m.badge)}
                    </span>
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{tx(m.quality)}</span>
                    <span style={{ fontSize: 10, fontWeight: 700, color: m.costColor }}>{m.cost}</span>
                  </div>
                </button>
              );
            })}
          </div>
          {(() => {
            const sel = VIDEO_MODELS.find(m => m.id === videoModel);
            return sel ? (
              <div style={{ marginTop: 6, fontSize: 11, color: 'var(--text-muted)' }}>
                {tx(sel.note)}
                {sel.badge === 'No audio' && (
                  <span style={{ color: '#f59e0b' }}>  <StaticText text={"— add ElevenLabs audio in post or use Seedance for built-in voice."} /></span>
                )}
              </div>
            ) : null;
          })()}
          {(() => {
            const sel = VIDEO_MODELS.find(m => m.id === videoModel);
            if (!sel?.resolutions) return null;
            return (
              <div style={{ marginTop: 8, display: 'flex', gap: 6, alignItems: 'center' }}>
                <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}><StaticText text={"Resolution:"} /></span>
                {sel.resolutions.map(r => (
                  <button
                    key={r.value}
                    onClick={() => setSelectedResolution(r.value)}
                    style={{
                      padding: '4px 12px',
                      borderRadius: 6,
                      border: `1.5px solid ${selectedResolution === r.value ? 'var(--accent)' : 'var(--border)'}`,
                      background: selectedResolution === r.value ? 'rgba(99,102,241,0.07)' : 'transparent',
                      cursor: 'pointer',
                      fontSize: 11,
                      fontWeight: 600,
                      color: selectedResolution === r.value ? 'var(--accent)' : 'var(--text)',
                    }}
                  >
                    {r.label} — ${r.costPerSec}/s
                  </button>
                ))}
              </div>
            );
          })()}
        </div>

        {/* Image model selector */}
        <div style={{ marginTop: 14 }}>
          <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}><StaticText text={"Image Generation Model"} /></div>
          <div style={{ display: 'flex', gap: 8 }}>
            {IMAGE_MODELS.map(m => {
              const active = imageModel === m.id;
              return (
                <button
                  key={m.id}
                  onClick={() => setImageModel(m.id)}
                  title={tx(m.note)}
                  style={{
                    flexShrink: 0,
                    padding: '8px 12px',
                    borderRadius: 10,
                    border: `1.5px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                    background: active ? 'rgba(99,102,241,0.07)' : 'var(--surface)',
                    cursor: 'pointer',
                    textAlign: 'left',
                    transition: 'border-color 0.15s, background 0.15s',
                    minWidth: 140,
                  }}
                >
                  <div style={{ fontSize: 12, fontWeight: 700, color: active ? 'var(--accent)' : 'var(--text)', marginBottom: 3 }}>
                    {m.label}
                  </div>
                  <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                    <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{m.provider}</span>
                    <span style={{ fontSize: 10, fontWeight: 700, color: m.costColor }}>{m.cost}</span>
                  </div>
                </button>
              );
            })}
          </div>
          <div style={{ marginTop: 6, fontSize: 11, color: 'var(--text-muted)' }}>
            {tx(IMAGE_MODELS.find(m => m.id === imageModel)?.note ?? '')}
            {imageModel === 'imagen-4-ultra' && <span style={{ color: '#f59e0b' }}>  <StaticText text={"— requires Replicate API key in Settings."} /></span>}
          </div>
        </div>
      </Card>

      {/* Step 2 — Product */}
      <Card>
        <SectionTitle step={2} title={tx("Select Product")} />
        {productsLoading ? (
          <div style={{ color: 'var(--text-muted)', fontSize: 13 }}><StaticText text={"Loading products…"} /></div>
        ) : products.length === 0 ? (
          <div style={{ color: 'var(--text-muted)', fontSize: 13 }}><StaticText text={"No products. Connect a Shopify store first."} /></div>
        ) : (
          <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(130px, 1fr))', gap: 10 }}>
            {products.map(p => (
              <button key={p.shopifyId} onClick={() => setSelectedProduct(p)}
                style={{
                  padding: 10, borderRadius: 10, cursor: 'pointer', textAlign: 'left',
                  border: `1.5px solid ${selectedProduct?.shopifyId === p.shopifyId ? 'var(--accent)' : 'var(--border)'}`,
                  background: selectedProduct?.shopifyId === p.shopifyId ? 'rgba(99,102,241,0.06)' : 'var(--surface)',
                }}>
                {p.image && <img src={p.image} alt={p.title} style={{ width: '100%', aspectRatio: '1/1', objectFit: 'cover', borderRadius: 6, marginBottom: 6 }} />}
                <div style={{ fontSize: 11, fontWeight: 600, lineHeight: 1.3, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{p.title}</div>
                <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 3 }}>{p.storeName}</div>
              </button>
            ))}
          </div>
        )}
        {selectedProduct && (
          <div style={{ marginTop: 12, padding: 10, background: 'rgba(16,185,129,0.06)', borderRadius: 8, border: '1px solid #10b98133', fontSize: 12, color: '#10b981' }}>
            ✓ <strong>{selectedProduct.title}</strong>
          </div>
        )}
      </Card>

      {/* Step 3 — Avatar */}
      <Card>
        <SectionTitle step={3} title={tx("Avatar (Character)")} />

        <div style={{ display: 'flex', gap: 8, marginBottom: 16 }}>
          <TabBtn active={avatarTab === 'library'} onClick={() => setAvatarTab('library')}><StaticText text={"📚 Library"} /></TabBtn>
          <TabBtn active={avatarTab === 'generate'} onClick={() => setAvatarTab('generate')}><StaticText text={"✨ Generate AI"} /></TabBtn>
          <TabBtn active={avatarTab === 'upload'} onClick={() => setAvatarTab('upload')}><StaticText text={"📁 Upload"} /></TabBtn>
        </div>

        {avatarError && (
          <div style={{ marginBottom: 12, padding: '8px 12px', background: 'rgba(239,68,68,0.08)', borderRadius: 8, border: '1px solid #ef4444', fontSize: 12, color: '#ef4444' }}>
            {avatarError}
          </div>
        )}

        {/* Library tab */}
        {avatarTab === 'library' && (
          savedLoading ? (
            <div style={{ color: 'var(--text-muted)', fontSize: 13 }}><StaticText text={"Loading…"} /></div>
          ) : savedAvatars.length === 0 ? (
            <div style={{ fontSize: 13, color: 'var(--text-muted)' }}><StaticText text={"No avatars yet — generate or upload one first."} /></div>
          ) : (
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 10 }}>
              {savedAvatars.map(av => (
                <AvatarCard key={av.id} imageUrl={av.image_url} label={av.label} sublabel={av.country}
                  selected={selectedAvatar?.id === av.id}
                  onSelect={() => setSelectedAvatar(selectedAvatar?.id === av.id ? null : av)}
                  onDelete={() => handleDeleteAvatar(av.id)} />
              ))}
            </div>
          )
        )}

        {/* Generate tab */}
        {avatarTab === 'generate' && (
          <>
            <div style={{ marginBottom: 12 }}>
              <Btn onClick={handleGenerateAvatars} loading={generatingAvatars}>

                <StaticText text={"Generate 4 Avatars for"} /> {tx(COUNTRIES.find(c => c.code === country)?.label ?? country)}
              </Btn>
            </div>
            {generatedAvatars.length > 0 && (
              <>
                <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 10, marginBottom: 14 }}>
                  {generatedAvatars.map(av => (
                    av.error ? (
                      <div key={av.index} style={{ padding: 10, borderRadius: 10, border: '1px solid #ef4444', fontSize: 11, color: '#ef4444' }}><StaticText text={"Failed:"} /> {av.error}</div>
                    ) : av.imageUrl ? (
                      <AvatarCard key={av.index} imageUrl={av.imageUrl} label={`Avatar ${av.index + 1}`} sublabel={av.description.slice(0, 40) + '…'}
                        selected={selectedGenAvatar?.index === av.index}
                        onSelect={() => setSelectedGenAvatar(selectedGenAvatar?.index === av.index ? null : av)} />
                    ) : null
                  ))}
                </div>
                {selectedGenAvatar?.imageUrl && (
                  <div style={{ padding: 14, background: 'var(--bg)', borderRadius: 10, border: '1px solid var(--border)' }}>
                    <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 10 }}><StaticText text={"Save to library"} /></div>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', alignItems: 'flex-end' }}>
                      <div style={{ flex: 1, minWidth: 160 }}>
                        <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4 }}><StaticText text={"Label"} /></label>
                        <input value={genSaveLabel} onChange={e => setGenSaveLabel(e.target.value)} placeholder={tx("e.g. US girl 26yo brunette")}
                          style={{ width: '100%', padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 12, boxSizing: 'border-box', background: 'var(--bg)' }} />
                      </div>
                      <div>
                        <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4 }}><StaticText text={"Country"} /></label>
                        <select value={genSaveCountry} onChange={e => setGenSaveCountry(e.target.value)}
                          style={{ padding: '7px 10px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 12, background: 'var(--bg)' }}>
                          {COUNTRIES.map(c => <option key={c.code} value={c.code}>{tx(c.label)}</option>)}
                        </select>
                      </div>
                      <Btn onClick={handleSaveGenAvatar} loading={savingGenAvatar} disabled={!genSaveLabel.trim()} variant="secondary"><StaticText text={"Save to Library"} /></Btn>
                    </div>
                  </div>
                )}
              </>
            )}
          </>
        )}

        {/* Upload tab */}
        {avatarTab === 'upload' && (
          <div style={{ display: 'grid', gridTemplateColumns: '120px 1fr', gap: 16, alignItems: 'start' }}>
            <div>
              <input ref={fileInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleFilePick} />
              <div onClick={() => fileInputRef.current?.click()}
                style={{
                  width: '100%', aspectRatio: '1/1', borderRadius: 10,
                  border: `2px dashed ${uploadPreview ? 'var(--accent)' : 'var(--border)'}`,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  cursor: 'pointer', overflow: 'hidden', background: 'var(--bg)',
                }}>
                {uploadPreview ? (
                  <img src={uploadPreview} alt={tx("Preview")} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                ) : (
                  <div style={{ textAlign: 'center', color: 'var(--text-muted)', fontSize: 11 }}>
                    <div style={{ fontSize: 22, marginBottom: 4 }}>📁</div>

                    <StaticText text={"Click to pick"} /><br /><StaticText text={"image"} />
                  </div>
                )}
              </div>
              {uploadPreview && (
                <button onClick={() => { setUploadPreview(null); if (fileInputRef.current) fileInputRef.current.value = ''; }}
                  style={{ marginTop: 6, fontSize: 11, color: 'var(--text-muted)', background: 'none', border: 'none', cursor: 'pointer', width: '100%', textAlign: 'center' }}>

                  <StaticText text={"Clear"} />
                </button>
              )}
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <div>
                <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4 }}><StaticText text={"Label *"} /></label>
                <input value={uploadLabel} onChange={e => setUploadLabel(e.target.value)} placeholder={tx("e.g. Turkish girl 25yo")}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 13, boxSizing: 'border-box', background: 'var(--bg)' }} />
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4 }}><StaticText text={"Country"} /></label>
                <select value={uploadCountry} onChange={e => setUploadCountry(e.target.value)}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 12, background: 'var(--bg)' }}>
                  {COUNTRIES.map(c => <option key={c.code} value={c.code}>{tx(c.label)}</option>)}
                </select>
              </div>
              <div>
                <label style={{ fontSize: 11, fontWeight: 600, display: 'block', marginBottom: 4 }}>

                  <StaticText text={"Description"} /> <span style={{ fontWeight: 400, color: 'var(--text-muted)' }}><StaticText text={"(optional — helps Seedance prompt)"} /></span>
                </label>
                <textarea value={uploadDesc} onChange={e => setUploadDesc(e.target.value)} rows={2}
                  placeholder={tx("e.g. Young Turkish woman, dark hair, casual style")}
                  style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', fontSize: 12, resize: 'vertical', boxSizing: 'border-box', background: 'var(--bg)' }} />
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <Btn onClick={handleSaveUpload} loading={savingUpload} disabled={!uploadPreview || !uploadLabel.trim()}><StaticText text={"Save to Library"} /></Btn>
                {uploadPreview && <Btn onClick={() => setAvatarTab('library')} variant="secondary"><StaticText text={"Use Without Saving"} /></Btn>}
              </div>
            </div>
          </div>
        )}

        {activeAvatar && (
          <div style={{ marginTop: 16, padding: '8px 12px', background: 'rgba(16,185,129,0.06)', borderRadius: 8, border: '1px solid #10b98133', display: 'flex', gap: 10, alignItems: 'center' }}>
            <img src={activeAvatar.imageUrl} alt={tx("Active avatar")} style={{ width: 36, height: 36, borderRadius: 6, objectFit: 'cover' }} />
            <div>
              <div style={{ fontSize: 12, color: '#10b981', fontWeight: 600 }}><StaticText text={"✓ Avatar ready"} /></div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{activeAvatar.description.slice(0, 80)}{activeAvatar.description.length > 80 ? '…' : ''}</div>
            </div>
          </div>
        )}
      </Card>

      {/* Step 4 — Generate */}
      <Card>
        <SectionTitle step={4} title={tx("Generate Ad Video")} />

        {!canGenerate && (
          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}><StaticText text={"Select a product and an avatar above to continue."} /></div>
        )}

        {canGenerate && !isRunning && !multiSceneResult && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
            <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.6 }}>

              <StaticText text={"Claude will plan"} /> <strong>{duration}s</strong>  <StaticText text={"of multi-scene UGC content for"} /> <strong>{selectedProduct?.title}</strong>.{' '}
              <strong>{VIDEO_MODELS.find(m => m.id === videoModel)?.label ?? videoModel}</strong>  <StaticText text={"generates each clip"} />
              {tx(modelHasAudio(videoModel) ? ' with built-in audio (voice synced to your avatar)' : ' (no built-in audio — add voiceover in post)')}.{' '}
              {tx(showOverlays ? 'Text overlays: ON.' : 'Text overlays: OFF.')}
            </div>
            {/* Cost estimate */}
            {(() => {
              const hasProductImage = !!selectedProduct?.image;
              const est = estimateVideoCost(videoModel, duration, hasProductImage);
              return (
                <div style={{ padding: '10px 14px', borderRadius: 8, background: 'var(--bg)', border: '1px solid var(--border)', fontSize: 12 }}>
                  <div style={{ fontWeight: 700, marginBottom: 6 }}><StaticText text={"Estimated cost"} /></div>
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 3, color: 'var(--text-muted)' }}>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span><StaticText text={"Video clips ("} />{duration}s · {VIDEO_MODELS.find(m => m.id === videoModel)?.label})</span>
                      <span style={{ fontWeight: 600, color: 'var(--text)' }}>${est.clips.toFixed(2)}</span>
                    </div>
                    {hasProductImage && (
                      <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                        <span><StaticText text={"Product reference composite (GPT Image)"} /></span>
                        <span style={{ fontWeight: 600, color: 'var(--text)' }}>${COMPOSITE_IMAGE_COST.toFixed(2)}</span>
                      </div>
                    )}
                    <div style={{ display: 'flex', justifyContent: 'space-between', borderTop: '1px solid var(--border)', paddingTop: 4, marginTop: 2 }}>
                      <span style={{ fontWeight: 700, color: 'var(--text)' }}><StaticText text={"Total"} /></span>
                      <span style={{ fontWeight: 700, color: est.total > 2 ? '#ef4444' : '#10b981' }}>${est.total.toFixed(2)}</span>
                    </div>
                  </div>
                </div>
              );
            })()}
            <Btn onClick={runPipeline}><StaticText text={"🚀 Generate Video"} /></Btn>
          </div>
        )}

        {/* Pipeline progress */}
        {(isRunning || (multiSceneResult && !finalVideoBase64)) && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
            {/* Phase 1 — Plan */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <div style={{
                width: 22, height: 22, borderRadius: '50%', flexShrink: 0, color: '#fff', fontSize: 10, fontWeight: 700,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: multiSceneResult ? '#10b981' : generatingPlan ? 'var(--accent)' : 'var(--border)',
              }}>
                {multiSceneResult ? '✓' : generatingPlan ? <Spinner /> : ''}
              </div>
              <span style={{ color: multiSceneResult ? 'var(--text)' : generatingPlan ? 'var(--accent)' : 'var(--text-muted)' }}>

                <StaticText text={"AI Scene Plan (Claude)"} />
                {multiSceneResult && <span style={{ fontSize: 11, color: 'var(--text-muted)', marginLeft: 6 }}>
                  {multiSceneResult.scenes.length}  <StaticText text={"scenes ·"} /> {multiSceneResult.totalDuration}s
                </span>}
              </span>
            </div>

            {/* Phase 1.5 — Composite (only shown when product has an image) */}
            {selectedProduct?.image && compositeStatus !== 'idle' && (
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <div style={{
                  width: 22, height: 22, borderRadius: '50%', flexShrink: 0, color: '#fff', fontSize: 10, fontWeight: 700,
                  display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: compositeStatus === 'done' ? '#10b981'
                    : compositeStatus === 'compositing' ? 'var(--accent)'
                    : compositeStatus === 'failed' ? '#ef4444'
                    : '#6b7280',
                }}>
                  {compositeStatus === 'done' ? '✓' : compositeStatus === 'compositing' ? <Spinner /> : compositeStatus === 'failed' ? '!' : '–'}
                </div>
                <span style={{ color: compositeStatus === 'done' ? 'var(--text)' : compositeStatus === 'compositing' ? 'var(--accent)' : compositeStatus === 'failed' ? '#f59e0b' : 'var(--text-muted)' }}>
                  {compositeStatus === 'compositing' && tx('Creating product reference image (GPT Image)…')}
                  {compositeStatus === 'done' && tx('Product reference composite ready')}
                  {compositeStatus === 'failed' && tx('Composite failed — using avatar only (product may not appear)')}
                  {compositeStatus === 'skipped' && tx('Using avatar image directly (no product image)')}
                </span>
              </div>
            )}

            {/* Phase 2 — Clips */}
            <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13 }}>
              <div style={{
                width: 22, height: 22, borderRadius: '50%', flexShrink: 0, color: '#fff', fontSize: 10, fontWeight: 700,
                display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 1,
                background: (!generatingClips && sceneProgress.length > 0 && sceneProgress.every(s => s.status === 'completed' || s.status === 'failed'))
                  ? '#10b981' : generatingClips ? 'var(--accent)' : 'var(--border)',
              }}>
                {(!generatingClips && sceneProgress.length > 0 && sceneProgress.every(s => s.status === 'completed' || s.status === 'failed'))
                  ? '✓' : generatingClips ? <Spinner /> : ''}
              </div>
              <div style={{ flex: 1 }}>
                <span style={{ color: generatingClips ? 'var(--accent)' : 'var(--text-muted)' }}>

                  <StaticText text={"Video Clips ("} />{VIDEO_MODELS.find(m => m.id === videoModel)?.label ?? videoModel} · {tx(duration >= 30 ? '~2–5 min' : '~1–3 min')}  <StaticText text={"per clip)"} />
                </span>
                {sceneProgress.length > 0 && (
                  <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 5 }}>
                    {sceneProgress.map((sp, i) => {
                      const scene = multiSceneResult?.scenes[i];
                      const col = SCENE_TYPE_COLORS[scene?.type ?? ''] ?? 'var(--accent)';
                      return (
                        <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                          <SceneStatusDot status={sp.status} />
                          <span style={{ color: col, fontWeight: 600, minWidth: 16 }}>{i + 1}</span>
                          <span style={{ color: 'var(--text-muted)' }}>
                            {scene?.label ?? `Scene ${i + 1}`}
                            {scene && <span style={{ fontSize: 10, marginLeft: 4 }}>({scene.duration}s)</span>}
                          </span>
                          {sp.status === 'in_queue' && <span style={{ fontSize: 10, color: '#f59e0b' }}><StaticText text={"queued"} /></span>}
                          {sp.status === 'in_progress' && <span style={{ fontSize: 10, color: 'var(--accent)' }}><StaticText text={"generating…"} /></span>}
                          {sp.status === 'completed' && <span style={{ fontSize: 10, color: '#10b981' }}><StaticText text={"done"} /></span>}
                          {sp.status === 'failed' && <span style={{ fontSize: 10, color: '#ef4444' }}><StaticText text={"failed"} />{sp.error ? `: ${sp.error.slice(0, 40)}` : ''}</span>}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            </div>

            {/* Phase 3 — Merge */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
              <div style={{
                width: 22, height: 22, borderRadius: '50%', flexShrink: 0, color: '#fff', fontSize: 10, fontWeight: 700,
                display: 'flex', alignItems: 'center', justifyContent: 'center',
                background: finalVideoBase64 ? '#10b981' : mergingVideo ? 'var(--accent)' : 'var(--border)',
              }}>
                {finalVideoBase64 ? '✓' : mergingVideo ? <Spinner /> : ''}
              </div>
              <span style={{ color: finalVideoBase64 ? 'var(--text)' : mergingVideo ? 'var(--accent)' : 'var(--text-muted)' }}>

                <StaticText text={"Stitch & Overlays (ffmpeg)"} />
              </span>
            </div>
          </div>
        )}

        {/* Scene plan preview (shown after plan is ready, before clips start) */}
        {multiSceneResult && sceneProgress.length === 0 && (
          <div style={{ marginTop: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, color: 'var(--text-muted)', marginBottom: 10 }}><StaticText text={"Scene Plan"} /></div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {multiSceneResult.scenes.map((s, i) => (
                <div key={i} style={{ display: 'flex', gap: 10, padding: '8px 12px', borderRadius: 8, background: 'var(--bg)', border: '1px solid var(--border)', fontSize: 12 }}>
                  <span style={{ color: SCENE_TYPE_COLORS[s.type] ?? 'var(--accent)', fontWeight: 700, fontSize: 10, textTransform: 'uppercase', minWidth: 50 }}>
                    {s.label}
                  </span>
                  <span style={{ color: 'var(--text-muted)', minWidth: 24 }}>{s.duration}s</span>
                  <span style={{ fontStyle: 'italic', color: 'var(--text)' }}>"{s.spokenLine}"</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {/* Individual completed clips — always visible once clips finish, even if merge fails */}
        {sceneProgress.some(s => s.status === 'completed' && s.videoUrl) && (
          <div style={{ marginTop: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8, color: 'var(--text-muted)' }}>

              <StaticText text={"Individual Clips"} /> {!finalVideoBase64 && !mergingVideo ? tx('(download if merge failed)') : ''}
            </div>
            <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
              {sceneProgress.map((sp, i) => {
                if (!sp.videoUrl) return null;
                const scene = multiSceneResult?.scenes[i];
                const col = SCENE_TYPE_COLORS[scene?.type ?? ''] ?? 'var(--accent)';
                return (
                  <div key={i} style={{ display: 'flex', flexDirection: 'column', gap: 6, alignItems: 'center' }}>
                    <video src={sp.videoUrl} controls muted
                      style={{ height: 180, borderRadius: 8, border: `2px solid ${col}`, display: 'block' }} />
                    <div style={{ fontSize: 10, fontWeight: 600, color: col }}>
                      {scene?.label ?? `Scene ${i + 1}`} · {scene?.duration}s
                    </div>
                    <a href={sp.videoUrl} download={`clip-${i + 1}-${scene?.type ?? 'scene'}.mp4`} target="_blank" rel="noreferrer">
                      <Btn variant="secondary" style={{ fontSize: 11, padding: '4px 10px' }}><StaticText text={"⬇ Download"} /></Btn>
                    </a>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {genError && (
          <div style={{ marginTop: 12, padding: 10, background: 'rgba(239,68,68,0.08)', borderRadius: 8, border: '1px solid #ef4444', fontSize: 12, color: '#ef4444', wordBreak: 'break-word' }}>
            {genError}
            <button onClick={reset} style={{ marginLeft: 12, background: 'none', border: 'none', color: '#ef4444', cursor: 'pointer', textDecoration: 'underline', fontSize: 12 }}>

              <StaticText text={"Try Again"} />
            </button>
          </div>
        )}
      </Card>

      {/* Final Video */}
      {finalVideoBase64 && (
        <Card style={{ border: '2px solid #10b981' }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#10b981', marginBottom: 14 }}><StaticText text={"✓ Ad Video Ready"} /></div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>
            {multiSceneResult?.scenes.length}  <StaticText text={"scenes ·"} /> {multiSceneResult?.totalDuration}s · {VIDEO_MODELS.find(m => m.id === videoModel)?.label ?? videoModel}
            {showOverlays ? tx(' · Text overlays on') : ''}
          </div>
          <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <video src={finalVideoBase64} controls
              style={{ maxHeight: 480, borderRadius: 10, border: '1px solid var(--border)', display: 'block' }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <a href={finalVideoBase64}
                download={`ugc-${selectedProduct?.title?.replace(/[^a-z0-9]/gi, '-').slice(0, 30) ?? 'ad'}-${Date.now()}.mp4`}>
                <Btn><StaticText text={"⬇ Download .mp4"} /></Btn>
              </a>
              <Btn onClick={() => { reset(); }} variant="secondary"><StaticText text={"New Variation"} /></Btn>
            </div>
          </div>
        </Card>
      )}
    </div>
  );
}
