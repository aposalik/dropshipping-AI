'use client';
import { useState, useRef, useEffect } from 'react';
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
  description: string;
  imageUrl: string;
}

interface GeminiScene {
  number: number;
  type: string;
  duration: number;
  visualDescription: string;
  spokenContent: string;
}

interface GeminiAnalysis {
  hookStyle: string;
  totalDuration: number;
  pacing: string;
  emotionalArc: string;
  ctaStyle: string;
  visualStyle: string;
  creatorType: string;
  scenes: GeminiScene[];
  keyInsights: string[];
}

interface MultiSceneScene {
  label: string;
  type: string;
  duration: number;
  spokenLine: string;
  visualPrompt: string;
}

interface MultiSceneResult {
  scenes: MultiSceneScene[];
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
  videoModel?: string;
  resolution?: string;
  durationSec?: number;
}

interface CloudinaryVideo {
  publicId: string;
  secureUrl: string;
  createdAt: string;
  bytes: number;
  duration?: number;
}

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

function formatBytes(bytes: number) {
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

function cloudinaryThumbnail(secureUrl: string) {
  // Insert transformation before the filename segment
  return secureUrl.replace('/video/upload/', '/video/upload/w_120,h_90,c_fill,so_0/').replace(/\.[^.]+$/, '.jpg');
}

function Spinner() {
  return (
    <span style={{
      display: 'inline-block', width: 12, height: 12, border: '2px solid currentColor',
      borderTopColor: 'transparent', borderRadius: '50%',
      animation: 'spin 0.7s linear infinite', flexShrink: 0,
    }} />
  );
}

function Btn({
  children, onClick, disabled, loading, variant = 'primary',
}: {
  children: React.ReactNode;
  onClick?: () => void;
  disabled?: boolean;
  loading?: boolean;
  variant?: 'primary' | 'secondary';
}) {
  const style = variant === 'primary'
    ? { background: 'var(--accent)', color: '#fff', border: 'none' }
    : { background: 'transparent', color: 'var(--text-muted)', border: '1px solid var(--border)' };
  return (
    <button
      onClick={onClick}
      disabled={disabled || loading}
      style={{
        padding: '10px 22px', borderRadius: 8, fontSize: 13, fontWeight: 600,
        cursor: (disabled || loading) ? 'not-allowed' : 'pointer',
        opacity: (disabled || loading) ? 0.6 : 1,
        display: 'inline-flex', alignItems: 'center', gap: 8,
        ...style,
      }}
    >
      {loading && <Spinner />}
      {children}
    </button>
  );
}

function SceneStatusDot({ status }: { status: SceneProgress['status'] }) {
  const cfg = {
    idle:        { bg: 'var(--border)', content: '' },
    submitting:  { bg: 'var(--accent)', content: <Spinner /> },
    in_queue:    { bg: '#f59e0b', content: '⏳' },
    in_progress: { bg: 'var(--accent)', content: <Spinner /> },
    completed:   { bg: '#10b981', content: '✓' },
    failed:      { bg: '#ef4444', content: '✗' },
  }[status];
  return (
    <div style={{
      width: 22, height: 22, borderRadius: '50%', flexShrink: 0,
      background: cfg.bg, color: '#fff', fontSize: 10, fontWeight: 700,
      display: 'flex', alignItems: 'center', justifyContent: 'center',
    }}>{cfg.content}</div>
  );
}

const COUNTRIES = [
  { code: 'US', label: '🇺🇸 United States' }, { code: 'TR', label: '🇹🇷 Turkey' },
  { code: 'DE', label: '🇩🇪 Germany' }, { code: 'GB', label: '🇬🇧 United Kingdom' },
  { code: 'FR', label: '🇫🇷 France' }, { code: 'ES', label: '🇪🇸 Spain' },
  { code: 'AU', label: '🇦🇺 Australia' }, { code: 'NL', label: '🇳🇱 Netherlands' },
  { code: 'AE', label: '🇦🇪 UAE' }, { code: 'SA', label: '🇸🇦 Saudi Arabia' },
  { code: 'BR', label: '🇧🇷 Brazil' }, { code: 'IT', label: '🇮🇹 Italy' },
  { code: 'PL', label: '🇵🇱 Poland' }, { code: 'CA', label: '🇨🇦 Canada' },
];

const SCENE_TYPE_COLORS: Record<string, string> = {
  hook: '#f59e0b', problem: '#ef4444', solution: '#8CB43D',
  proof: '#3b82f6', cta: '#10b981', product: '#06b6d4', testimonial: '#8b5cf6',
};

// ─── Main Component ───────────────────────────────────────────────────────────

export default function Viral2ViralMode({
  products,
  productsLoading,
  savedAvatars,
}: {
  products: Product[];
  productsLoading: boolean;
  savedAvatars?: Avatar[]; // optional — component fetches from API internally
}) {
  const { tx } = useTranslation();
  // ── Step 1: Upload ──────────────────────────────────────────────────────
  const [uploadedUrl, setUploadedUrl] = useState<string | null>(null);
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [uploadError, setUploadError] = useState('');
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [fileName, setFileName] = useState('');
  const videoInputRef = useRef<HTMLInputElement>(null);

  // ── Step 2: Analyze ─────────────────────────────────────────────────────
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<GeminiAnalysis | null>(null);
  const [analysisJson, setAnalysisJson] = useState('');
  const [analyzeError, setAnalyzeError] = useState('');

  // ── Step 3: Settings ────────────────────────────────────────────────────
  const [country, setCountry] = useState('US');
  const [targetDuration, setTargetDuration] = useState(30);
  const [aspectRatio, setAspectRatio] = useState<'9:16' | '16:9'>('9:16');
  const [showOverlays, setShowOverlays] = useState(true);
  const [videoModel, setVideoModel] = useState('grok-imagine-video');
  const [imageModel, setImageModel] = useState('gpt-image-2');
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);

  // ── Avatar tab state ─────────────────────────────────────────────────────
  const [avatarTab, setAvatarTab] = useState<'library' | 'generate' | 'upload'>('library');
  const [libraryAvatars, setLibraryAvatars] = useState<Avatar[]>(savedAvatars ?? []);
  const [libraryLoading, setLibraryLoading] = useState(!savedAvatars?.length);
  const [selectedAvatar, setSelectedAvatar] = useState<Avatar | null>(null);
  const [generatedAvatars, setGeneratedAvatars] = useState<GeneratedAvatar[]>([]);
  const [generatingAvatars, setGeneratingAvatars] = useState(false);
  const [selectedGenAvatar, setSelectedGenAvatar] = useState<GeneratedAvatar | null>(null);
  const [genSaveLabel, setGenSaveLabel] = useState('');
  const [savingGenAvatar, setSavingGenAvatar] = useState(false);
  const [uploadPreview, setUploadPreview] = useState<string | null>(null);
  const [uploadLabel, setUploadLabel] = useState('');
  const [uploadDesc, setUploadDesc] = useState('');
  const [savingUpload, setSavingUpload] = useState(false);
  const [avatarError, setAvatarError] = useState('');
  const avatarFileInputRef = useRef<HTMLInputElement>(null);

  // ── Step 4: Generate Prompt ─────────────────────────────────────────────
  const [generatingPrompt, setGeneratingPrompt] = useState(false);
  const [multiSceneResult, setMultiSceneResult] = useState<MultiSceneResult | null>(null);
  const [promptJson, setPromptJson] = useState('');
  const [promptError, setPromptError] = useState('');
  const [promptEditMode, setPromptEditMode] = useState(false);

  // ── Step 5: Generate Video ──────────────────────────────────────────────
  const [compositeStatus, setCompositeStatus] = useState<'idle' | 'compositing' | 'done' | 'failed' | 'skipped'>('idle');
  const [compositeError, setCompositeError] = useState('');
  const [compositeImagePreview, setCompositeImagePreview] = useState<string | null>(null);
  const [sceneProgress, setSceneProgress] = useState<SceneProgress[]>([]);
  const [finalVideoBase64, setFinalVideoBase64] = useState<string | null>(null);
  const [genError, setGenError] = useState('');
  const [generatingClips, setGeneratingClips] = useState(false);
  const [mergingVideo, setMergingVideo] = useState(false);

  // ── Cloudinary Library ──────────────────────────────────────────────────
  const [showCloudLib, setShowCloudLib] = useState(false);
  const [cloudVideos, setCloudVideos] = useState<CloudinaryVideo[]>([]);
  const [cloudLoading, setCloudLoading] = useState(false);
  const [cloudError, setCloudError] = useState('');

  const isRunning = generatingClips || mergingVideo || compositeStatus === 'compositing';

  // Derived: active avatar from current tab
  const activeAvatar = (() => {
    if (avatarTab === 'library' && selectedAvatar)
      return { description: selectedAvatar.description, imageUrl: selectedAvatar.image_url };
    if (avatarTab === 'generate' && selectedGenAvatar?.imageUrl)
      return { description: selectedGenAvatar.description, imageUrl: selectedGenAvatar.imageUrl };
    if (avatarTab === 'upload' && uploadPreview)
      return { description: uploadDesc.trim() || uploadLabel || 'Uploaded avatar', imageUrl: uploadPreview };
    return null;
  })();

  // ── Avatar library fetch ─────────────────────────────────────────────────
  useEffect(() => { loadLibraryAvatars(); }, []);

  function loadLibraryAvatars() {
    setLibraryLoading(true);
    fetch('/api/ugc-avatars')
      .then(r => r.json())
      .then(d => setLibraryAvatars(d.avatars ?? []))
      .catch(() => setLibraryAvatars([]))
      .finally(() => setLibraryLoading(false));
  }

  // ── Avatar: Generate AI ──────────────────────────────────────────────────
  async function handleGenerateAvatars() {
    setGeneratingAvatars(true);
    setAvatarError('');
    setGeneratedAvatars([]);
    setSelectedGenAvatar(null);
    try {
      const res = await fetch('/api/ad-videos/generate-avatars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ country, templateType: 'UGC Testimonial', imageModel }),
      });
      const data = await res.json() as { avatars?: GeneratedAvatar[]; error?: string };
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
          label: genSaveLabel.trim(), country,
          description: selectedGenAvatar.description, imageUrl: selectedGenAvatar.imageUrl,
        }),
      });
      const data = await res.json() as { id: number; label: string; country: string; description: string; imageUrl: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? tx('Save failed'));
      const saved: Avatar = { id: data.id, label: data.label, country: data.country, description: data.description, image_url: data.imageUrl, created_at: new Date().toISOString() };
      setLibraryAvatars(prev => [saved, ...prev]);
      setSelectedAvatar(saved);
      setGenSaveLabel('');
      setAvatarTab('library');
    } catch (e: unknown) {
      setAvatarError(e instanceof Error ? e.message : tx('Save failed'));
    } finally {
      setSavingGenAvatar(false);
    }
  }

  // ── Avatar: Upload ───────────────────────────────────────────────────────
  async function handleAvatarFilePick(e: React.ChangeEvent<HTMLInputElement>) {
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
          label: uploadLabel.trim(), country,
          description: uploadDesc.trim() || uploadLabel.trim(), imageUrl: uploadPreview,
        }),
      });
      const data = await res.json() as { id: number; label: string; country: string; description: string; imageUrl: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? tx('Save failed'));
      const saved: Avatar = { id: data.id, label: data.label, country: data.country, description: data.description, image_url: data.imageUrl, created_at: new Date().toISOString() };
      setLibraryAvatars(prev => [saved, ...prev]);
      setSelectedAvatar(saved);
      setUploadPreview(null); setUploadLabel(''); setUploadDesc('');
      if (avatarFileInputRef.current) avatarFileInputRef.current.value = '';
      setAvatarTab('library');
    } catch (e: unknown) {
      setAvatarError(e instanceof Error ? e.message : tx('Save failed'));
    } finally {
      setSavingUpload(false);
    }
  }

  function handleDeleteAvatar(id: number) {
    if (!confirm(tx('Delete this avatar?'))) return;
    fetch(`/api/ugc-avatars/${id}`, { method: 'DELETE' });
    setLibraryAvatars(prev => prev.filter(a => a.id !== id));
    if (selectedAvatar?.id === id) setSelectedAvatar(null);
  }

  // ── Upload video to Cloudinary ────────────────────────────────────────
  async function handleVideoPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setUploadedUrl(null);
    setAnalysis(null);
    setAnalysisJson('');
    setMultiSceneResult(null);
    setPromptJson('');
    setUploadError('');
    setAnalyzeError('');
    setPreviewUrl(URL.createObjectURL(file));
    setFileName(file.name);
    setUploading(true);
    setUploadProgress(0);

    try {
      const signRes = await fetch('/api/ad-videos/viral2viral/sign-upload', { method: 'POST' });
      const signData = await signRes.json() as { timestamp: number; signature: string; apiKey: string; cloudName: string; folder: string; error?: string };
      if (!signRes.ok || signData.error) throw new Error(signData.error ?? tx('Failed to get upload signature'));

      const { timestamp, signature, apiKey, cloudName, folder } = signData;

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhr.open('POST', `https://api.cloudinary.com/v1_1/${cloudName}/video/upload`);

        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
        };

        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) {
            const res = JSON.parse(xhr.responseText);
            setUploadedUrl(res.secure_url);
            resolve();
          } else {
            reject(new Error(`Cloudinary upload failed (${xhr.status}): ${xhr.responseText}`));
          }
        };
        xhr.onerror = () => reject(new Error(tx('Network error during upload')));

        const formData = new FormData();
        formData.append('file', file);
        formData.append('timestamp', String(timestamp));
        formData.append('api_key', apiKey);
        formData.append('signature', signature);
        formData.append('folder', folder);
        formData.append('resource_type', 'video');
        xhr.send(formData);
      });
    } catch (e: unknown) {
      setUploadError(e instanceof Error ? e.message : tx('Upload failed'));
    } finally {
      setUploading(false);
    }
  }

  // ── Analyze with Gemini ───────────────────────────────────────────────
  async function analyzeVideo() {
    if (!uploadedUrl) return;
    setAnalyzing(true);
    setAnalyzeError('');
    setAnalysis(null);
    setAnalysisJson('');
    try {
      const res = await fetch('/api/ad-videos/viral2viral/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cloudinaryUrl: uploadedUrl }),
      });
      const data = await res.json() as GeminiAnalysis & { error?: string };
      if (!res.ok) throw new Error(data.error ?? tx('Analysis failed'));
      setAnalysis(data);
      setAnalysisJson(JSON.stringify(data, null, 2));
    } catch (e: unknown) {
      setAnalyzeError(e instanceof Error ? e.message : tx('Analysis failed'));
    } finally {
      setAnalyzing(false);
    }
  }

  // ── Generate prompt with Claude ───────────────────────────────────────
  async function generatePrompt() {
    if (!selectedProduct || !activeAvatar) return;

    let effectiveAnalysis: GeminiAnalysis;
    try {
      effectiveAnalysis = JSON.parse(analysisJson) as GeminiAnalysis;
    } catch {
      setPromptError(tx('Scene breakdown JSON is invalid — fix the JSON before generating'));
      return;
    }

    setGeneratingPrompt(true);
    setPromptError('');
    setMultiSceneResult(null);
    setPromptJson('');
    setFinalVideoBase64(null);
    setSceneProgress([]);
    setGenError('');

    try {
      const res = await fetch('/api/ad-videos/viral2viral/generate-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sceneBreakdown: effectiveAnalysis,
          productTitle: selectedProduct.title,
          productDescription: stripHtml(selectedProduct.bodyHtml),
          productPrice: selectedProduct.price,
          productImageUrl: selectedProduct.image ?? undefined,
          avatarDescription: activeAvatar.description,
          country,
          targetDuration,
          aspectRatio,
        }),
      });
      const data = await res.json() as MultiSceneResult & { error?: string };
      if (!res.ok) throw new Error(data.error ?? tx('Prompt generation failed'));
      setMultiSceneResult(data);
      setPromptJson(JSON.stringify(data, null, 2));
    } catch (e: unknown) {
      setPromptError(e instanceof Error ? e.message : tx('Prompt generation failed'));
    } finally {
      setGeneratingPrompt(false);
    }
  }

  // ── Run video generation pipeline ─────────────────────────────────────
  async function generateVideo() {
    if (!selectedProduct || !activeAvatar || !multiSceneResult) return;

    let plan: MultiSceneResult;
    try {
      plan = JSON.parse(promptJson) as MultiSceneResult;
    } catch {
      setGenError(tx('Scene plan JSON is invalid — fix it before generating'));
      return;
    }

    setFinalVideoBase64(null);
    setSceneProgress(plan.scenes.map(() => ({ status: 'idle' as const })));
    setGenError('');
    setCompositeError('');
    setCompositeImagePreview(null);

    // Step 1 — Composite image (avatar + product)
    setCompositeStatus('compositing');
    let compositeImageUrl = activeAvatar.imageUrl;
    if (selectedProduct.image) {
      try {
        const compRes = await fetch('/api/ad-videos/composite-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            avatarImageUrl: activeAvatar.imageUrl,
            productImageUrl: selectedProduct.image,
            templateType: 'Product in Hand',
            aspectRatio,
          }),
        });
        const compData = await compRes.json() as { compositeImageUrl?: string; error?: string };
        if (compData.compositeImageUrl) {
          compositeImageUrl = compData.compositeImageUrl;
          setCompositeImagePreview(compData.compositeImageUrl);
          setCompositeStatus('done');
        } else {
          const msg = compData.error ?? 'No composite URL returned';
          setCompositeError(msg);
          setCompositeStatus('failed');
          // Continue with avatar-only fallback
        }
      } catch (e: unknown) {
        const msg = e instanceof Error ? e.message : tx('Composite failed');
        setCompositeError(msg);
        setCompositeStatus('failed');
      }
    } else {
      setCompositeStatus('skipped');
    }

    // Step 2 — Submit clips in parallel
    setGeneratingClips(true);
    type Sub = { requestId: string; statusUrl?: string; responseUrl?: string; model?: string; videoModel: string; resolution: string; durationSec: number; provider?: string };
    const modelSpec = VIDEO_MODELS.find(m => m.id === videoModel);
    const resolution = (modelSpec as { defaultResolution?: string })?.defaultResolution ?? '480p';

    const submissions: (Sub | null)[] = await Promise.all(
      plan.scenes.map(async (scene, i) => {
        setSceneProgress(prev => { const n = [...prev]; n[i] = { status: 'submitting' }; return n; });

        // Combine visual prompt + spoken line so the AI renderer includes voiceover direction
        const spokenLine = scene.spokenLine?.trim();
        const videoPrompt = spokenLine
          ? `${scene.visualPrompt}\n\nCreator speaks naturally on camera: "${spokenLine}"`
          : scene.visualPrompt;

        try {
          const res = await fetch('/api/ad-videos/generate-sora', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              videoPrompt,
              duration: scene.duration,
              generateAudio: modelHasAudio(videoModel),
              compositeImageUrl,
              videoModel,
              aspectRatio,
            }),
          });
          const data = await res.json() as { requestId: string; statusUrl?: string; responseUrl?: string; model?: string; provider?: string; error?: string };
          if (!res.ok) throw new Error(data.error ?? tx('Submit failed'));
          const sub: Sub = {
            requestId: data.requestId,
            statusUrl: data.statusUrl,
            responseUrl: data.responseUrl,
            model: data.model,
            videoModel,
            resolution,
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

    // Step 3 — Poll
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
          params.set('videoModel', sub.videoModel);
          params.set('resolution', sub.resolution);
          params.set('durationSec', String(sub.durationSec));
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
        } catch { /* retry next cycle */ }
      }));
    }
    setGeneratingClips(false);

    // Step 4 — Merge
    const completedUrls = videoUrls.filter(Boolean) as string[];
    if (!completedUrls.length) {
      setGenError(tx('All clips failed. Check your fal.ai API key and balance.'));
      return;
    }

    setMergingVideo(true);
    try {
      const res = await fetch('/api/ad-videos/merge-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoUrls: completedUrls,
          overlays: showOverlays ? { hook: plan.hookOverlayText, cta: plan.ctaOverlayText } : null,
        }),
      });
      const data = await res.json() as { videoBase64?: string; error?: string };
      if (!res.ok) throw new Error(data.error ?? tx('Merge failed'));
      setFinalVideoBase64(data.videoBase64 ?? null);
    } catch (e: unknown) {
      setGenError(e instanceof Error ? e.message : tx('Merge failed'));
    } finally {
      setMergingVideo(false);
    }
  }

  // ── Cloudinary library ────────────────────────────────────────────────
  async function loadCloudVideos() {
    setCloudLoading(true);
    setCloudError('');
    try {
      const res = await fetch('/api/ad-videos/viral2viral/cloudinary-videos');
      const data = await res.json() as { videos?: CloudinaryVideo[]; error?: string };
      if (!res.ok) throw new Error(data.error ?? tx('Failed to load library'));
      setCloudVideos(data.videos ?? []);
    } catch (e: unknown) {
      setCloudError(e instanceof Error ? e.message : tx('Failed to load library'));
    } finally {
      setCloudLoading(false);
    }
  }

  async function deleteCloudVideo(publicId: string) {
    if (!confirm(tx('Delete this video from Cloudinary?'))) return;
    try {
      await fetch(`/api/ad-videos/viral2viral/cloudinary-videos?publicId=${encodeURIComponent(publicId)}`, { method: 'DELETE' });
      setCloudVideos(prev => prev.filter(v => v.publicId !== publicId));
    } catch { /* ignore */ }
  }

  function useCloudVideo(video: CloudinaryVideo) {
    setUploadedUrl(video.secureUrl);
    setPreviewUrl(video.secureUrl);
    setFileName(video.publicId.split('/').pop() ?? video.publicId);
    setAnalysis(null);
    setAnalysisJson('');
    setMultiSceneResult(null);
    setPromptJson('');
    setFinalVideoBase64(null);
    setSceneProgress([]);
    setGenError('');
    setCompositeStatus('idle');
    setCompositeError('');
    setCompositeImagePreview(null);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function reset() {
    setUploadedUrl(null);
    setPreviewUrl(null);
    setFileName('');
    setUploadError('');
    setAnalysis(null);
    setAnalysisJson('');
    setAnalyzeError('');
    setMultiSceneResult(null);
    setPromptJson('');
    setPromptError('');
    setFinalVideoBase64(null);
    setSceneProgress([]);
    setGenError('');
    setCompositeStatus('idle');
    setCompositeError('');
    setCompositeImagePreview(null);
    if (videoInputRef.current) videoInputRef.current.value = '';
  }

  // ── Cost estimate ─────────────────────────────────────────────────────
  const costEstimate = multiSceneResult
    ? estimateVideoCost(videoModel, multiSceneResult.totalDuration, !!selectedProduct?.image)
    : null;

  // ── Render ────────────────────────────────────────────────────────────
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>

      {/* ── STEP 1: Upload ─────────────────────────────────────────────── */}
      <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <div style={{ width: 26, height: 26, borderRadius: '50%', background: uploadedUrl ? '#10b981' : 'var(--accent)', color: '#fff', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
            {uploadedUrl ? '✓' : '1'}
          </div>
          <div style={{ fontSize: 14, fontWeight: 600 }}><StaticText text={"Upload Reference Video to Cloudinary"} /></div>
        </div>

        <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '0 0 16px', lineHeight: 1.6 }}>

          <StaticText text={"Upload a viral UGC ad to Cloudinary. Gemini 2.5 Flash will analyze its full structure — scenes, pacing, hooks, and emotional arc — then Claude will recreate it for your product."} />
        </p>

        <input ref={videoInputRef} type="file" accept="video/*" style={{ display: 'none' }} onChange={handleVideoPick} />

        {!previewUrl ? (
          <div
            onClick={() => !uploading && videoInputRef.current?.click()}
            style={{
              border: '2px dashed var(--border)', borderRadius: 10, padding: '32px 20px',
              textAlign: 'center', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 13,
            }}
            onMouseEnter={e => (e.currentTarget.style.borderColor = 'var(--accent)')}
            onMouseLeave={e => (e.currentTarget.style.borderColor = 'var(--border)')}
          >
            <div style={{ fontSize: 32, marginBottom: 8 }}>🎬</div>
            <div style={{ fontWeight: 600, marginBottom: 4 }}><StaticText text={"Click to upload reference video"} /></div>
            <div style={{ fontSize: 11 }}><StaticText text={"MP4, MOV, WebM · uploads directly to Cloudinary"} /></div>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start', flexWrap: 'wrap' }}>
            <video src={previewUrl} controls muted style={{ maxHeight: 220, borderRadius: 10, border: '1px solid var(--border)', flexShrink: 0, maxWidth: 180 }} />
            <div style={{ flex: 1, minWidth: 200 }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>{fileName}</div>

              {uploading && (
                <div style={{ marginBottom: 12 }}>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 6, display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Spinner />  <StaticText text={"Uploading to Cloudinary…"} /> {uploadProgress}%
                  </div>
                  <div style={{ height: 4, background: 'var(--border)', borderRadius: 4, overflow: 'hidden' }}>
                    <div style={{ height: '100%', background: 'var(--accent)', width: `${uploadProgress}%`, transition: 'width 0.3s', borderRadius: 4 }} />
                  </div>
                </div>
              )}

              {uploadedUrl && (
                <div style={{ marginBottom: 12 }}>
                  <div style={{ fontSize: 11, color: '#10b981', fontWeight: 700, marginBottom: 4 }}><StaticText text={"✓ Uploaded to Cloudinary"} /></div>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', wordBreak: 'break-all', lineHeight: 1.4 }}>{uploadedUrl}</div>
                </div>
              )}

              {uploadError && (
                <div style={{ padding: '8px 12px', background: 'rgba(239,68,68,0.08)', borderRadius: 8, border: '1px solid #ef4444', fontSize: 12, color: '#ef4444', marginBottom: 10 }}>
                  {uploadError}
                  {uploadError.includes('Cloudinary credentials') && (
                    <div style={{ marginTop: 4 }}><StaticText text={"→ Go to"} /> <strong><StaticText text={"Settings"} /></strong>  <StaticText text={"and add your Cloudinary credentials."} /></div>
                  )}
                </div>
              )}

              <button onClick={reset}
                style={{ fontSize: 11, color: 'var(--text-muted)', background: 'none', border: 'none', cursor: 'pointer', display: 'block', marginTop: 4 }}>

                <StaticText text={"Choose different video"} />
              </button>
            </div>
          </div>
        )}
      </div>

      {/* ── STEP 2: Analyze ────────────────────────────────────────────── */}
      {uploadedUrl && (
        <div style={{ background: 'var(--surface)', border: analysis ? '1px solid rgba(16,185,129,0.4)' : '1px solid var(--border)', borderRadius: 12, padding: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <div style={{ width: 26, height: 26, borderRadius: '50%', background: analysis ? '#10b981' : 'var(--accent)', color: '#fff', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
              {analysis ? '✓' : '2'}
            </div>
            <div style={{ fontSize: 14, fontWeight: 600 }}><StaticText text={"AI Video Analysis (Gemini 2.5 Flash)"} /></div>
          </div>

          {!analysis && !analyzing && (
            <>
              <p style={{ fontSize: 13, color: 'var(--text-muted)', margin: '0 0 16px', lineHeight: 1.6 }}>

                <StaticText text={"Gemini will analyze the full video — scenes, pacing, hooks, emotional arc, spoken content — and build a scene-by-scene breakdown that Claude will use as a template."} />
              </p>
              <Btn onClick={analyzeVideo} loading={analyzing}>

                <StaticText text={"🔍 Analyze with Gemini 2.5 Flash"} />
              </Btn>
            </>
          )}

          {analyzing && (
            <div style={{ fontSize: 13, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 8 }}>
              <Spinner />

              <StaticText text={"Downloading video → uploading to Google File API → analyzing with Gemini…"} />
              <br /><StaticText text={"This takes 30–90 seconds for a typical ad."} />
            </div>
          )}

          {analyzeError && (
            <div style={{ padding: '10px 14px', background: 'rgba(239,68,68,0.08)', borderRadius: 8, border: '1px solid #ef4444', fontSize: 12, color: '#ef4444', marginBottom: 12 }}>
              {analyzeError}
            </div>
          )}

          {analysis && (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '8px 24px', marginBottom: 14 }}>
                {[
                  ['Hook Style', analysis.hookStyle],
                  ['Pacing', analysis.pacing],
                  ['Emotional Arc', analysis.emotionalArc],
                  ['CTA Style', analysis.ctaStyle],
                  ['Visual Style', analysis.visualStyle],
                  ['Creator Type', analysis.creatorType],
                ].map(([label, value]) => (
                  <div key={label}>
                    <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 2 }}>{tx(label)}</div>
                    <div style={{ fontSize: 12, lineHeight: 1.5 }}>{value}</div>
                  </div>
                ))}
              </div>

              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 6 }}>

                  <StaticText text={"Scenes ("} />{analysis.scenes.length}  <StaticText text={"scenes ·"} /> {analysis.totalDuration}s)
                </div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                  {analysis.scenes.map((s, i) => (
                    <div key={i} style={{ fontSize: 12, display: 'flex', gap: 8, alignItems: 'flex-start' }}>
                      <span style={{ color: SCENE_TYPE_COLORS[s.type] ?? 'var(--accent)', fontWeight: 700, minWidth: 60, flexShrink: 0 }}>
                        {s.type} {s.duration}s
                      </span>
                      <span style={{ color: 'var(--text-muted)' }}>
                        {s.visualDescription}
                        {s.spokenContent && <em style={{ color: '#f59e0b' }}> — "{s.spokenContent}"</em>}
                      </span>
                    </div>
                  ))}
                </div>
              </div>

              <div style={{ marginBottom: 16 }}>
                <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 6 }}><StaticText text={"Key Insights"} /></div>
                <div style={{ display: 'flex', flexDirection: 'column', gap: 3 }}>
                  {analysis.keyInsights.map((insight, i) => (
                    <div key={i} style={{ fontSize: 12, display: 'flex', gap: 8 }}>
                      <span style={{ color: 'var(--accent)', flexShrink: 0 }}>→</span>
                      <span>{insight}</span>
                    </div>
                  ))}
                </div>
              </div>

              <details style={{ marginBottom: 8 }}>
                <summary style={{ fontSize: 11, color: 'var(--text-muted)', cursor: 'pointer', userSelect: 'none' }}>

                  <StaticText text={"Edit scene breakdown JSON (advanced)"} />
                </summary>
                <textarea
                  value={analysisJson}
                  onChange={e => setAnalysisJson(e.target.value)}
                  rows={12}
                  style={{ width: '100%', marginTop: 8, padding: '10px 12px', boxSizing: 'border-box', fontFamily: 'monospace', fontSize: 11, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', resize: 'vertical', outline: 'none' }}
                />
              </details>

              <div style={{ display: 'flex', gap: 10 }}>
                <Btn onClick={analyzeVideo} loading={analyzing} variant="secondary"><StaticText text={"Re-analyze"} /></Btn>
              </div>
            </>
          )}
        </div>
      )}

      {/* ── STEP 3: Settings ───────────────────────────────────────────── */}
      {analysis && (
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 16 }}>
            <div style={{ width: 26, height: 26, borderRadius: '50%', background: 'var(--accent)', color: '#fff', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>3</div>
            <div style={{ fontSize: 14, fontWeight: 600 }}><StaticText text={"Settings"} /></div>
          </div>

          {/* Country + Duration */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}><StaticText text={"Target Country"} /></label>
              <select value={country} onChange={e => setCountry(e.target.value)}
                style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 13 }}>
                {COUNTRIES.map(c => <option key={c.code} value={c.code}>{tx(c.label)}</option>)}
              </select>
            </div>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}><StaticText text={"Duration"} /></label>
              <div style={{ display: 'flex', gap: 8 }}>
                {[15, 30, 45].map(d => (
                  <button key={d} onClick={() => setTargetDuration(d)}
                    style={{ flex: 1, padding: '8px 4px', borderRadius: 8, fontSize: 12, fontWeight: 600, cursor: 'pointer',
                      border: `1.5px solid ${targetDuration === d ? 'var(--accent)' : 'var(--border)'}`,
                      background: targetDuration === d ? 'var(--accent)' : 'transparent',
                      color: targetDuration === d ? '#fff' : 'var(--text)' }}>
                    {d}s
                  </button>
                ))}
              </div>
            </div>
          </div>

          {/* Aspect ratio */}
          <div style={{ marginBottom: 16 }}>
            <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}><StaticText text={"Aspect Ratio"} /></label>
            <div style={{ display: 'flex', gap: 8 }}>
              {[
                { value: '9:16' as const, label: '9:16 Vertical', hint: 'TikTok · Reels · Shorts' },
                { value: '16:9' as const, label: '16:9 Horizontal', hint: 'YouTube · Website' },
              ].map(opt => (
                <button key={opt.value} onClick={() => setAspectRatio(opt.value)}
                  style={{ flex: 1, padding: '10px 12px', borderRadius: 8, cursor: 'pointer', textAlign: 'left',
                    border: `1.5px solid ${aspectRatio === opt.value ? 'var(--accent)' : 'var(--border)'}`,
                    background: aspectRatio === opt.value ? 'rgba(140,180,61,0.08)' : 'transparent' }}>
                  <div style={{ fontSize: 12, fontWeight: 700, color: aspectRatio === opt.value ? 'var(--accent)' : 'var(--text)' }}>{tx(opt.label)}</div>
                  <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 2 }}>{tx(opt.hint)}</div>
                </button>
              ))}
            </div>
          </div>

          {/* Text overlays toggle */}
          <div style={{ padding: '10px 14px', borderRadius: 8, border: '1px solid var(--border)', display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 16 }}>
            <div>
              <div style={{ fontSize: 13, fontWeight: 600 }}><StaticText text={"Text overlays"} /></div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}><StaticText text={"Hook caption + CTA burned into video"} /></div>
            </div>
            <button onClick={() => setShowOverlays(v => !v)}
              style={{ width: 46, height: 26, borderRadius: 13, border: 'none', cursor: 'pointer', flexShrink: 0,
                background: showOverlays ? 'var(--accent)' : 'var(--border)', position: 'relative', transition: 'background 0.2s' }}>
              <span style={{ position: 'absolute', top: 3, left: showOverlays ? 23 : 3, width: 20, height: 20,
                borderRadius: '50%', background: '#fff', transition: 'left 0.2s', display: 'block' }} />
            </button>
          </div>

          {/* Video model selector */}
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}><StaticText text={"Video Model"} /></div>
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
              {VIDEO_MODELS.map(m => {
                const active = videoModel === m.id;
                return (
                  <button key={m.id} onClick={() => !m.disabled && setVideoModel(m.id)}
                    disabled={m.disabled}
                    style={{
                      flexShrink: 0, width: 140, padding: '10px 12px', borderRadius: 10, textAlign: 'left',
                      border: `1.5px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                      background: active ? 'rgba(99,102,241,0.07)' : 'var(--surface)',
                      cursor: m.disabled ? 'not-allowed' : 'pointer', opacity: m.disabled ? 0.45 : 1,
                    }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: active ? 'var(--accent)' : 'var(--text)', marginBottom: 4 }}>{m.label}</div>
                    <div style={{ display: 'flex', gap: 4, flexWrap: 'wrap', marginBottom: 5 }}>
                      <span style={{ fontSize: 9, fontWeight: 700, padding: '2px 5px', borderRadius: 4, background: 'rgba(99,102,241,0.12)', color: 'var(--accent)' }}>{m.provider}</span>
                      <span style={{ fontSize: 9, fontWeight: 700, padding: '2px 5px', borderRadius: 4, background: `${m.badgeColor}22`, color: m.badgeColor }}>{tx(m.badge)}</span>
                    </div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{tx(m.quality)}</span>
                      <span style={{ fontSize: 10, fontWeight: 700, color: m.costColor }}>{m.cost}</span>
                    </div>
                  </button>
                );
              })}
            </div>
          </div>

          {/* Image model selector */}
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}><StaticText text={"Image Generation Model"} /></div>
            <div style={{ display: 'flex', gap: 8 }}>
              {IMAGE_MODELS.map(m => {
                const active = imageModel === m.id;
                return (
                  <button key={m.id} onClick={() => setImageModel(m.id)}
                    title={tx(m.note)}
                    style={{
                      flexShrink: 0, padding: '8px 12px', borderRadius: 10, textAlign: 'left',
                      border: `1.5px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                      background: active ? 'rgba(99,102,241,0.07)' : 'var(--surface)',
                      cursor: 'pointer', minWidth: 140,
                    }}>
                    <div style={{ fontSize: 12, fontWeight: 700, color: active ? 'var(--accent)' : 'var(--text)', marginBottom: 3 }}>{m.label}</div>
                    <div style={{ display: 'flex', justifyContent: 'space-between' }}>
                      <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{m.provider}</span>
                      <span style={{ fontSize: 10, fontWeight: 700, color: m.costColor }}>{m.cost}</span>
                    </div>
                  </button>
                );
              })}
            </div>
            <div style={{ marginTop: 5, fontSize: 11, color: 'var(--text-muted)' }}>
              {tx(IMAGE_MODELS.find(m => m.id === imageModel)?.note ?? '')}
              {imageModel === 'imagen-4-ultra' && <span style={{ color: '#f59e0b' }}>  <StaticText text={"— requires Replicate API key in Settings."} /></span>}
            </div>
          </div>

          {/* Product picker */}
          <div style={{ marginBottom: 16 }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}><StaticText text={"Product"} /></div>
            {productsLoading ? (
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}><StaticText text={"Loading products…"} /></div>
            ) : products.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}><StaticText text={"No products — connect a Shopify store first."} /></div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(110px, 1fr))', gap: 8 }}>
                {products.map(p => (
                  <button key={p.shopifyId} onClick={() => setSelectedProduct(p)}
                    style={{ padding: 8, borderRadius: 10, cursor: 'pointer', textAlign: 'left',
                      border: `1.5px solid ${selectedProduct?.shopifyId === p.shopifyId ? 'var(--accent)' : 'var(--border)'}`,
                      background: selectedProduct?.shopifyId === p.shopifyId ? 'rgba(99,102,241,0.06)' : 'var(--surface)' }}>
                    {p.image && <img src={p.image} alt={p.title} style={{ width: '100%', aspectRatio: '1/1', objectFit: 'cover', borderRadius: 6, marginBottom: 5 }} />}
                    <div style={{ fontSize: 10, fontWeight: 600, lineHeight: 1.3, overflow: 'hidden', display: '-webkit-box', WebkitLineClamp: 2, WebkitBoxOrient: 'vertical' }}>{p.title}</div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* ── Avatar picker (3 tabs) ─────────────────────────────────── */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}>

              <StaticText text={"Avatar"} />
              {activeAvatar && <span style={{ marginLeft: 8, fontSize: 10, color: '#10b981', fontWeight: 700 }}><StaticText text={"✓ Selected"} /></span>}
            </div>

            {/* Tab buttons */}
            <div style={{ display: 'flex', gap: 0, marginBottom: 12, border: '1px solid var(--border)', borderRadius: 8, overflow: 'hidden' }}>
              {(['library', 'generate', 'upload'] as const).map((tab, idx) => (
                <button key={tab} onClick={() => setAvatarTab(tab)}
                  style={{
                    flex: 1, padding: '8px 4px', fontSize: 11, fontWeight: 600, cursor: 'pointer',
                    border: 'none',
                    borderLeft: idx > 0 ? '1px solid var(--border)' : 'none',
                    background: avatarTab === tab ? 'var(--accent)' : 'transparent',
                    color: avatarTab === tab ? '#fff' : 'var(--text-muted)',
                  }}>
                  {tx(tab === 'library' ? '📚 Library' : tab === 'generate' ? '✨ Generate AI' : '⬆ Upload')}
                </button>
              ))}
            </div>

            {/* Library tab */}
            {avatarTab === 'library' && (
              <>
                {libraryLoading ? (
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6 }}>
                    <Spinner />  <StaticText text={"Loading avatars…"} />
                  </div>
                ) : libraryAvatars.length === 0 ? (
                  <div style={{ fontSize: 13, color: 'var(--text-muted)', padding: '16px 0' }}>

                    <StaticText text={"No saved avatars — use Generate AI tab to create one."} />
                  </div>
                ) : (
                  <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(90px, 1fr))', gap: 8 }}>
                    {libraryAvatars.map(av => (
                      <div key={av.id} style={{ position: 'relative' }}>
                        <button onClick={() => setSelectedAvatar(selectedAvatar?.id === av.id ? null : av)}
                          style={{ width: '100%', padding: 6, borderRadius: 10, cursor: 'pointer', textAlign: 'center',
                            border: `2px solid ${selectedAvatar?.id === av.id ? 'var(--accent)' : 'var(--border)'}`,
                            background: selectedAvatar?.id === av.id ? 'rgba(99,102,241,0.06)' : 'var(--surface)' }}>
                          <img src={av.image_url} alt={av.label} style={{ width: '100%', aspectRatio: '1/1', objectFit: 'cover', borderRadius: 6, marginBottom: 4 }} />
                          <div style={{ fontSize: 10, fontWeight: 600, lineHeight: 1.3 }}>{av.label}</div>
                        </button>
                        <button onClick={() => handleDeleteAvatar(av.id)}
                          style={{ position: 'absolute', top: 4, right: 4, width: 18, height: 18, borderRadius: '50%', background: 'rgba(239,68,68,0.85)', border: 'none', cursor: 'pointer', color: '#fff', fontSize: 10, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>
                          ×
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </>
            )}

            {/* Generate AI tab */}
            {avatarTab === 'generate' && (
              <div>
                <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 12px', lineHeight: 1.5 }}>

                  <StaticText text={"Generate 4 AI avatar options for"} /> {country}<StaticText text={". Claude picks the look,"} /> {imageModel === 'imagen-4-ultra' ? 'Imagen 4 Ultra' : 'GPT Image 2'}  <StaticText text={"renders them."} />
                </p>
                <Btn onClick={handleGenerateAvatars} loading={generatingAvatars} disabled={generatingAvatars}>

                  <StaticText text={"✨ Generate 4 Avatar Options"} />
                </Btn>

                {generatedAvatars.length > 0 && (
                  <div style={{ marginTop: 12 }}>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 8, fontWeight: 600, textTransform: 'uppercase', letterSpacing: '0.06em' }}><StaticText text={"Pick one"} /></div>
                    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 8, marginBottom: 12 }}>
                      {generatedAvatars.map((av, i) => (
                        <button key={i} onClick={() => setSelectedGenAvatar(av)}
                          style={{ padding: 6, borderRadius: 10, cursor: 'pointer', textAlign: 'center',
                            border: `2px solid ${selectedGenAvatar === av ? 'var(--accent)' : 'var(--border)'}`,
                            background: selectedGenAvatar === av ? 'rgba(99,102,241,0.06)' : 'var(--surface)' }}>
                          <img src={av.imageUrl} alt={tx("Generated avatar")} style={{ width: '100%', aspectRatio: '1/1', objectFit: 'cover', borderRadius: 6 }} />
                        </button>
                      ))}
                    </div>

                    {selectedGenAvatar && (
                      <div style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 8, padding: '10px 12px' }}>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)', marginBottom: 8 }}><StaticText text={"Save to library (optional but recommended)"} /></div>
                        <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
                          <input
                            placeholder={tx("Label (e.g. Sarah – US)")}
                            value={genSaveLabel}
                            onChange={e => setGenSaveLabel(e.target.value)}
                            style={{ flex: 1, padding: '7px 10px', borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 12, outline: 'none' }}
                          />
                          <Btn onClick={handleSaveGenAvatar} loading={savingGenAvatar} disabled={!genSaveLabel.trim()} variant="secondary">

                            <StaticText text={"Save"} />
                          </Btn>
                        </div>
                        <div style={{ marginTop: 8, fontSize: 11, color: '#10b981' }}>

                          <StaticText text={"✓ This avatar will be used — save it later if you want to reuse it"} />
                        </div>
                      </div>
                    )}
                  </div>
                )}
              </div>
            )}

            {/* Upload tab */}
            {avatarTab === 'upload' && (
              <div>
                <input ref={avatarFileInputRef} type="file" accept="image/*" style={{ display: 'none' }} onChange={handleAvatarFilePick} />

                {!uploadPreview ? (
                  <div
                    onClick={() => avatarFileInputRef.current?.click()}
                    style={{ border: '2px dashed var(--border)', borderRadius: 10, padding: '24px 16px', textAlign: 'center', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 13 }}
                    onMouseEnter={e => (e.currentTarget.style.borderColor = 'var(--accent)')}
                    onMouseLeave={e => (e.currentTarget.style.borderColor = 'var(--border)')}
                  >
                    <div style={{ fontSize: 28, marginBottom: 6 }}>🖼</div>
                    <div style={{ fontWeight: 600, marginBottom: 4 }}><StaticText text={"Click to upload avatar photo"} /></div>
                    <div style={{ fontSize: 11 }}><StaticText text={"PNG, JPG, WebP · square crop recommended"} /></div>
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start', flexWrap: 'wrap' }}>
                    <img src={uploadPreview} alt={tx("Avatar preview")} style={{ width: 80, height: 80, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border)', flexShrink: 0 }} />
                    <div style={{ flex: 1, minWidth: 160 }}>
                      <input
                        placeholder={tx("Label (e.g. My Avatar)")}
                        value={uploadLabel}
                        onChange={e => setUploadLabel(e.target.value)}
                        style={{ width: '100%', padding: '7px 10px', marginBottom: 6, borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 12, outline: 'none', boxSizing: 'border-box' }}
                      />
                      <input
                        placeholder={tx("Description (appearance, style…)")}
                        value={uploadDesc}
                        onChange={e => setUploadDesc(e.target.value)}
                        style={{ width: '100%', padding: '7px 10px', marginBottom: 8, borderRadius: 6, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', fontSize: 12, outline: 'none', boxSizing: 'border-box' }}
                      />
                      <div style={{ display: 'flex', gap: 8 }}>
                        <Btn onClick={handleSaveUpload} loading={savingUpload} disabled={!uploadLabel.trim()} variant="secondary">

                          <StaticText text={"Save & Use"} />
                        </Btn>
                        <button onClick={() => { setUploadPreview(null); setUploadLabel(''); setUploadDesc(''); if (avatarFileInputRef.current) avatarFileInputRef.current.value = ''; }}
                          style={{ fontSize: 11, color: 'var(--text-muted)', background: 'none', border: 'none', cursor: 'pointer' }}>

                          <StaticText text={"Remove"} />
                        </button>
                      </div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {avatarError && (
              <div style={{ marginTop: 10, padding: '8px 12px', background: 'rgba(239,68,68,0.08)', borderRadius: 8, border: '1px solid #ef4444', fontSize: 12, color: '#ef4444' }}>
                {avatarError}
              </div>
            )}
          </div>

          {/* Generate Prompt button */}
          <Btn
            onClick={generatePrompt}
            loading={generatingPrompt}
            disabled={!selectedProduct || !activeAvatar || generatingPrompt}
          >

            <StaticText text={"✨ Generate Scene Plan"} />
          </Btn>
          {(!selectedProduct || !activeAvatar) && (
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6 }}>
              {tx(!selectedProduct && !activeAvatar ? 'Select a product and avatar to continue.' :
               !selectedProduct ? 'Select a product to continue.' : 'Select an avatar to continue.')}
            </div>
          )}

          {promptError && (
            <div style={{ marginTop: 12, padding: '10px 14px', background: 'rgba(239,68,68,0.08)', borderRadius: 8, border: '1px solid #ef4444', fontSize: 12, color: '#ef4444' }}>
              {promptError}
            </div>
          )}
        </div>
      )}

      {/* ── STEP 4: Review Prompt ──────────────────────────────────────── */}
      {multiSceneResult && (
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 12, marginBottom: 14 }}>
            <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
              <div style={{ width: 26, height: 26, borderRadius: '50%', background: 'var(--accent)', color: '#fff', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>4</div>
              <div style={{ fontSize: 14, fontWeight: 600 }}><StaticText text={"Review Scene Plan"} /></div>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <button onClick={() => setPromptEditMode(v => !v)}
                style={{ padding: '5px 12px', borderRadius: 6, fontSize: 11, fontWeight: 600, cursor: 'pointer', border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)' }}>
                {promptEditMode ? 'Preview' : 'Edit JSON'}
              </button>
              <Btn onClick={generatePrompt} loading={generatingPrompt} variant="secondary"><StaticText text={"Regenerate"} /></Btn>
            </div>
          </div>

          {!promptEditMode ? (
            <>
              <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 8, marginBottom: 14 }}>
                <div style={{ background: 'rgba(245,158,11,0.08)', border: '1px solid rgba(245,158,11,0.2)', borderRadius: 8, padding: '10px 12px' }}>
                  <div style={{ fontSize: 10, fontWeight: 700, color: '#f59e0b', marginBottom: 3, textTransform: 'uppercase', letterSpacing: '0.07em' }}><StaticText text={"Hook Overlay"} /></div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{multiSceneResult.hookOverlayText || <em style={{ color: 'var(--text-muted)' }}><StaticText text={"none"} /></em>}</div>
                </div>
                <div style={{ background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.2)', borderRadius: 8, padding: '10px 12px' }}>
                  <div style={{ fontSize: 10, fontWeight: 700, color: '#10b981', marginBottom: 3, textTransform: 'uppercase', letterSpacing: '0.07em' }}><StaticText text={"CTA Overlay"} /></div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>{multiSceneResult.ctaOverlayText || <em style={{ color: 'var(--text-muted)' }}><StaticText text={"none"} /></em>}</div>
                </div>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {multiSceneResult.scenes.map((scene, i) => (
                  <div key={i} style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 10, padding: '12px 14px' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                      <span style={{ fontSize: 12, fontWeight: 700, color: SCENE_TYPE_COLORS[scene.type] ?? 'var(--accent)' }}>{scene.type}</span>
                      <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 20, background: 'var(--surface)', border: '1px solid var(--border)', color: 'var(--text-muted)' }}>{scene.duration}s</span>
                      <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}><StaticText text={"Scene"} /> {i + 1}: {scene.label}</span>
                    </div>
                    <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6, marginBottom: scene.spokenLine ? 6 : 0 }}>
                      {scene.visualPrompt.slice(0, 200)}{scene.visualPrompt.length > 200 ? '…' : ''}
                    </div>
                    {scene.spokenLine && (
                      <div style={{ fontSize: 11, color: '#f59e0b', fontStyle: 'italic', display: 'flex', gap: 4, alignItems: 'flex-start' }}>
                        <span>🎙</span>
                        <span>"{scene.spokenLine}"</span>
                      </div>
                    )}
                  </div>
                ))}
              </div>
            </>
          ) : (
            <textarea
              value={promptJson}
              onChange={e => {
                setPromptJson(e.target.value);
                try { setMultiSceneResult(JSON.parse(e.target.value)); } catch { /* invalid JSON */ }
              }}
              rows={20}
              style={{ width: '100%', padding: '10px 12px', boxSizing: 'border-box', fontFamily: 'monospace', fontSize: 11, borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', color: 'var(--text)', resize: 'vertical', outline: 'none' }}
            />
          )}

          {/* Cost estimate */}
          {costEstimate && (
            <div style={{ marginTop: 16, padding: '12px 14px', borderRadius: 8, border: `1px solid ${costEstimate.total <= 2 ? 'rgba(16,185,129,0.3)' : 'rgba(239,68,68,0.3)'}`, background: costEstimate.total <= 2 ? 'rgba(16,185,129,0.06)' : 'rgba(239,68,68,0.06)' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: costEstimate.total <= 2 ? '#10b981' : '#ef4444', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 6 }}>

                <StaticText text={"Estimated Cost"} /> {tx(costEstimate.total <= 2 ? '— Under $2 ✓' : '— Over $2 budget')}
              </div>
              <div style={{ display: 'flex', gap: 20, fontSize: 12 }}>
                <span><StaticText text={"Video clips:"} /> <strong>${costEstimate.clips.toFixed(2)}</strong></span>
                <span><StaticText text={"Composite:"} /> <strong>${costEstimate.composite.toFixed(2)}</strong></span>
                <span style={{ fontWeight: 700, color: costEstimate.total <= 2 ? '#10b981' : '#ef4444' }}>

                  <StaticText text={"Total: $"} />{costEstimate.total.toFixed(2)}
                </span>
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
                {multiSceneResult.scenes.length}  <StaticText text={"scenes ·"} /> {multiSceneResult.totalDuration}s · {videoModel}
              </div>
            </div>
          )}

          {/* Generate Video button */}
          {!isRunning && !finalVideoBase64 && (
            <div style={{ marginTop: 16 }}>
              <Btn onClick={generateVideo} disabled={isRunning}>

                <StaticText text={"🚀 Generate Video"} />
              </Btn>
            </div>
          )}

          {/* Pipeline progress */}
          {(isRunning || sceneProgress.length > 0) && !finalVideoBase64 && (
            <div style={{ marginTop: 16, display: 'flex', flexDirection: 'column', gap: 8 }}>
              {/* Composite step */}
              <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13 }}>
                <div style={{ width: 22, height: 22, borderRadius: '50%', flexShrink: 0, color: '#fff', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 1,
                  background: compositeStatus === 'done' ? '#10b981' : compositeStatus === 'compositing' ? 'var(--accent)' : compositeStatus === 'failed' ? '#ef4444' : compositeStatus === 'skipped' ? '#f59e0b' : 'var(--border)' }}>
                  {compositeStatus === 'done' ? '✓' : compositeStatus === 'compositing' ? <Spinner /> : compositeStatus === 'failed' ? '✗' : compositeStatus === 'skipped' ? '⚠' : ''}
                </div>
                <div>
                  <span style={{ color: compositeStatus === 'done' ? 'var(--text)' : compositeStatus === 'compositing' ? 'var(--accent)' : compositeStatus === 'failed' ? '#ef4444' : 'var(--text-muted)' }}>
                    {tx(compositeStatus === 'compositing' ? 'Creating product reference image (GPT Image 2)…' :
                     compositeStatus === 'done' ? 'Product reference image ready' :
                     compositeStatus === 'failed' ? 'Composite failed — using avatar only' :
                     compositeStatus === 'skipped' ? 'No product image — using avatar only' :
                     'Product reference image')}
                  </span>
                  {compositeStatus === 'failed' && compositeError && (
                    <div style={{ fontSize: 11, color: '#ef4444', marginTop: 2 }}>{compositeError}</div>
                  )}
                  {compositeStatus === 'done' && compositeImagePreview && (
                    <img src={compositeImagePreview} alt="Composite" style={{ width: 60, height: 60, objectFit: 'cover', borderRadius: 6, marginTop: 4, border: '1px solid var(--border)' }} />
                  )}
                </div>
              </div>

              {/* Clips */}
              {sceneProgress.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13 }}>
                  <div style={{ width: 22, height: 22, borderRadius: '50%', flexShrink: 0, color: '#fff', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 1,
                    background: (!generatingClips && sceneProgress.every(s => s.status === 'completed' || s.status === 'failed')) ? '#10b981' : generatingClips ? 'var(--accent)' : 'var(--border)' }}>
                    {(!generatingClips && sceneProgress.every(s => s.status === 'completed' || s.status === 'failed')) ? '✓' : generatingClips ? <Spinner /> : ''}
                  </div>
                  <div style={{ flex: 1 }}>
                    <span style={{ color: generatingClips ? 'var(--accent)' : 'var(--text-muted)' }}>

                      <StaticText text={"Video clips ("} />{VIDEO_MODELS.find(m => m.id === videoModel)?.label ?? videoModel})
                    </span>
                    <div style={{ marginTop: 4, display: 'flex', flexDirection: 'column', gap: 3 }}>
                      {sceneProgress.map((sp, i) => {
                        const scene = multiSceneResult?.scenes[i];
                        return (
                          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                            <SceneStatusDot status={sp.status} />
                            <span style={{ color: SCENE_TYPE_COLORS[scene?.type ?? ''] ?? 'var(--accent)', fontWeight: 600, minWidth: 16 }}>{i + 1}</span>
                            <span style={{ color: 'var(--text-muted)' }}>{scene?.label ?? `Scene ${i + 1}`} ({scene?.duration}s)</span>
                            {sp.status === 'completed' && <span style={{ fontSize: 10, color: '#10b981' }}><StaticText text={"done"} /></span>}
                            {sp.status === 'failed' && <span style={{ fontSize: 10, color: '#ef4444' }}>{sp.error ?? 'failed'}</span>}
                            {sp.status === 'in_progress' && <span style={{ fontSize: 10, color: 'var(--accent)' }}><StaticText text={"generating…"} /></span>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              {/* Merge */}
              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <div style={{ width: 22, height: 22, borderRadius: '50%', flexShrink: 0, color: '#fff', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center',
                  background: finalVideoBase64 ? '#10b981' : mergingVideo ? 'var(--accent)' : 'var(--border)' }}>
                  {finalVideoBase64 ? '✓' : mergingVideo ? <Spinner /> : ''}
                </div>
                <span style={{ color: finalVideoBase64 ? 'var(--text)' : mergingVideo ? 'var(--accent)' : 'var(--text-muted)' }}><StaticText text={"Stitch & overlays (ffmpeg)"} /></span>
              </div>
            </div>
          )}

          {/* Individual clips */}
          {sceneProgress.some(s => s.status === 'completed' && s.videoUrl) && (
            <div style={{ marginTop: 16, padding: '12px 14px', background: 'rgba(140,180,61,0.05)', borderRadius: 10, border: '1px solid rgba(140,180,61,0.2)' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 10 }}>

                <StaticText text={"Individual Clips"} />
              </div>
              <div style={{ display: 'flex', gap: 12, flexWrap: 'wrap' }}>
                {sceneProgress.map((sp, i) =>
                  sp.status === 'completed' && sp.videoUrl ? (
                    <div key={i} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)', fontWeight: 700 }}><StaticText text={"Scene"} /> {i + 1}</div>
                      <video src={sp.videoUrl} controls muted style={{ height: 140, borderRadius: 8, border: '1px solid var(--border)' }} />
                    </div>
                  ) : null
                )}
              </div>
            </div>
          )}

          {genError && (
            <div style={{ marginTop: 12, padding: '10px 14px', background: 'rgba(239,68,68,0.08)', borderRadius: 8, border: '1px solid #ef4444', fontSize: 12, color: '#ef4444' }}>
              {genError}
            </div>
          )}
        </div>
      )}

      {/* ── Final Video ─────────────────────────────────────────────────── */}
      {finalVideoBase64 && (
        <div style={{ background: 'var(--surface)', border: '2px solid #10b981', borderRadius: 12, padding: 20 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#10b981', marginBottom: 14 }}>

            <StaticText text={"✓ Video Ready — Viral2Viral Clone"} />
          </div>
          <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <video src={finalVideoBase64} controls style={{ maxHeight: 480, borderRadius: 10, border: '1px solid var(--border)', display: 'block' }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <a href={finalVideoBase64} download={`viral2viral-${Date.now()}.mp4`}>
                <Btn><StaticText text={"⬇ Download .mp4"} /></Btn>
              </a>
              <Btn onClick={() => { setFinalVideoBase64(null); setSceneProgress([]); setMultiSceneResult(null); setPromptJson(''); setCompositeStatus('idle'); setCompositeError(''); setCompositeImagePreview(null); }} variant="secondary">

                <StaticText text={"Generate Another Variation"} />
              </Btn>
              <Btn onClick={reset} variant="secondary"><StaticText text={"Start New"} /></Btn>
            </div>
          </div>
        </div>
      )}

      {/* ── Cloudinary Library ──────────────────────────────────────────── */}
      <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, overflow: 'hidden' }}>
        <button
          onClick={() => {
            const next = !showCloudLib;
            setShowCloudLib(next);
            if (next && cloudVideos.length === 0 && !cloudLoading) loadCloudVideos();
          }}
          style={{ width: '100%', padding: '14px 20px', display: 'flex', alignItems: 'center', justifyContent: 'space-between', background: 'none', border: 'none', cursor: 'pointer', textAlign: 'left' }}
        >
          <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
            <div style={{ fontSize: 14 }}>🎬</div>
            <div style={{ fontSize: 13, fontWeight: 600 }}><StaticText text={"Cloudinary Video Library"} /></div>
            {cloudVideos.length > 0 && (
              <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 10, background: 'rgba(99,102,241,0.12)', color: 'var(--accent)', fontWeight: 600 }}>
                {cloudVideos.length}  <StaticText text={"videos"} />
              </span>
            )}
          </div>
          <span style={{ fontSize: 11, color: 'var(--text-muted)', transform: showCloudLib ? 'rotate(180deg)' : 'none', transition: 'transform 0.2s' }}>▼</span>
        </button>

        {showCloudLib && (
          <div style={{ padding: '0 20px 20px' }}>
            <p style={{ fontSize: 12, color: 'var(--text-muted)', margin: '0 0 12px', lineHeight: 1.5 }}>

              <StaticText text={"Uploaded reference videos stored in your Cloudinary"} /> <code><StaticText text={"viral2viral/"} /></code>  <StaticText text={"folder. Click a video to use it as reference, or delete to free up storage."} />
            </p>

            <div style={{ display: 'flex', gap: 8, marginBottom: 12 }}>
              <Btn onClick={loadCloudVideos} loading={cloudLoading} variant="secondary">

                <StaticText text={"🔄 Refresh"} />
              </Btn>
            </div>

            {cloudError && (
              <div style={{ padding: '10px 14px', background: 'rgba(239,68,68,0.08)', borderRadius: 8, border: '1px solid #ef4444', fontSize: 12, color: '#ef4444', marginBottom: 12 }}>
                {cloudError}
              </div>
            )}

            {cloudLoading && (
              <div style={{ fontSize: 13, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 8 }}>
                <Spinner />  <StaticText text={"Loading library…"} />
              </div>
            )}

            {!cloudLoading && cloudVideos.length === 0 && !cloudError && (
              <div style={{ fontSize: 13, color: 'var(--text-muted)', padding: '12px 0' }}>

                <StaticText text={"No videos found in the viral2viral folder. Upload a reference video above."} />
              </div>
            )}

            {cloudVideos.length > 0 && (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(140px, 1fr))', gap: 10 }}>
                {cloudVideos.map(v => (
                  <div key={v.publicId} style={{ background: 'var(--bg)', border: '1px solid var(--border)', borderRadius: 10, overflow: 'hidden' }}>
                    <div style={{ position: 'relative', cursor: 'pointer' }} onClick={() => useCloudVideo(v)}>
                      <img
                        src={cloudinaryThumbnail(v.secureUrl)}
                        alt={v.publicId}
                        style={{ width: '100%', aspectRatio: '16/9', objectFit: 'cover', display: 'block' }}
                        onError={e => { (e.target as HTMLImageElement).style.display = 'none'; }}
                      />
                      <div style={{ position: 'absolute', top: '50%', left: '50%', transform: 'translate(-50%, -50%)', width: 28, height: 28, borderRadius: '50%', background: 'rgba(0,0,0,0.6)', color: '#fff', display: 'flex', alignItems: 'center', justifyContent: 'center', fontSize: 12 }}>
                        ▶
                      </div>
                    </div>
                    <div style={{ padding: '8px 10px' }}>
                      <div style={{ fontSize: 10, fontWeight: 600, lineHeight: 1.3, marginBottom: 2, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {v.publicId.split('/').pop()}
                      </div>
                      <div style={{ fontSize: 10, color: 'var(--text-muted)', marginBottom: 6 }}>
                        {formatBytes(v.bytes)}{v.duration ? ` · ${v.duration.toFixed(0)}s` : ''}
                      </div>
                      <div style={{ display: 'flex', gap: 4 }}>
                        <button onClick={() => useCloudVideo(v)}
                          style={{ flex: 1, padding: '4px 6px', fontSize: 10, fontWeight: 600, borderRadius: 5, border: '1px solid var(--accent)', background: 'transparent', color: 'var(--accent)', cursor: 'pointer' }}>

                          <StaticText text={"Use"} />
                        </button>
                        <button onClick={() => deleteCloudVideo(v.publicId)}
                          style={{ flex: 1, padding: '4px 6px', fontSize: 10, fontWeight: 600, borderRadius: 5, border: '1px solid #ef4444', background: 'transparent', color: '#ef4444', cursor: 'pointer' }}>

                          <StaticText text={"Delete"} />
                        </button>
                      </div>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
