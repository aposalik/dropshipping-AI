'use client';
import { useState, useRef } from 'react';
import { StaticText, useTranslation } from '@/lib/i18n';
import { VIDEO_MODELS, modelHasAudio } from './videoModels';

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

interface ReferenceAnalysis {
  hookStyle: string;
  sceneCount: number;
  avgSceneDuration: number;
  pacing: string;
  emotionalArc: string;
  ctaStyle: string;
  visualStyle: string;
  creatorType: string;
  keyInsights: string[];
  structureGuide: string;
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
}

// ─── Helpers ──────────────────────────────────────────────────────────────────

function stripHtml(html: string | null) {
  if (!html) return '';
  return html.replace(/<[^>]+>/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 600);
}

// Extract frames from a video file using a canvas element
async function extractFrames(file: File, numFrames = 7): Promise<string[]> {
  return new Promise((resolve, reject) => {
    const video = document.createElement('video');
    const url = URL.createObjectURL(file);
    video.src = url;
    video.preload = 'metadata';
    video.muted = true;

    video.onloadedmetadata = () => {
      const duration = video.duration;
      // Skip first 0.5s and last 0.5s to avoid black frames
      const start = Math.min(0.5, duration * 0.05);
      const end = Math.max(start + 0.1, duration - 0.5);
      const span = end - start;
      const timestamps = Array.from({ length: numFrames }, (_, i) =>
        start + (i / (numFrames - 1)) * span
      );

      const W = 640;
      const H = Math.round(640 * (video.videoHeight / Math.max(1, video.videoWidth)));
      const canvas = document.createElement('canvas');
      canvas.width = W;
      canvas.height = H;
      const ctx = canvas.getContext('2d')!;

      const frames: string[] = [];
      let idx = 0;

      video.onseeked = () => {
        ctx.drawImage(video, 0, 0, W, H);
        frames.push(canvas.toDataURL('image/jpeg', 0.72));
        idx++;
        if (idx < timestamps.length) {
          video.currentTime = timestamps[idx];
        } else {
          URL.revokeObjectURL(url);
          resolve(frames);
        }
      };

      video.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not load video')); };
      video.currentTime = timestamps[0];
    };

    video.onerror = () => { URL.revokeObjectURL(url); reject(new Error('Could not read video metadata')); };
  });
}

// ─── Small UI atoms ───────────────────────────────────────────────────────────

function Spinner() {
  return (
    <span style={{
      display: 'inline-block', width: 14, height: 14,
      border: '2px solid currentColor', borderTopColor: 'transparent',
      borderRadius: '50%', animation: 'spin 0.7s linear infinite',
    }} />
  );
}

function Btn({
  onClick, disabled, loading, children, variant = 'primary', style,
}: {
  onClick?: () => void; disabled?: boolean; loading?: boolean;
  children: React.ReactNode; variant?: 'primary' | 'secondary';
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
        ...(variant === 'primary'
          ? { background: 'var(--accent)', color: '#fff' }
          : { background: 'var(--surface-2, #f3f4f6)', color: 'var(--text)', border: '1px solid var(--border)' }),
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

const SCENE_TYPE_COLORS: Record<string, string> = {
  hook: '#f59e0b', problem: '#ef4444', solution: '#8CB43D', proof: '#3b82f6', cta: '#10b981',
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

const COUNTRIES = [
  { code: 'US', label: '🇺🇸 United States' }, { code: 'TR', label: '🇹🇷 Turkey' },
  { code: 'DE', label: '🇩🇪 Germany' }, { code: 'GB', label: '🇬🇧 United Kingdom' },
  { code: 'FR', label: '🇫🇷 France' }, { code: 'ES', label: '🇪🇸 Spain' },
  { code: 'AU', label: '🇦🇺 Australia' }, { code: 'NL', label: '🇳🇱 Netherlands' },
  { code: 'AE', label: '🇦🇪 UAE' }, { code: 'SA', label: '🇸🇦 Saudi Arabia' },
  { code: 'BR', label: '🇧🇷 Brazil' }, { code: 'IT', label: '🇮🇹 Italy' },
  { code: 'PL', label: '🇵🇱 Poland' }, { code: 'CA', label: '🇨🇦 Canada' },
];

// ─── Main Component ───────────────────────────────────────────────────────────

export default function VideoReference({
  products, productsLoading, savedAvatars,
}: {
  products: Product[];
  productsLoading: boolean;
  savedAvatars: Avatar[];
}) {
  const { tx } = useTranslation();
  // Reference video analysis
  const [referenceFile, setReferenceFile] = useState<File | null>(null);
  const [referencePreview, setReferencePreview] = useState<string | null>(null);
  const [frames, setFrames] = useState<string[]>([]);
  const [extractingFrames, setExtractingFrames] = useState(false);
  const [analyzing, setAnalyzing] = useState(false);
  const [analysis, setAnalysis] = useState<ReferenceAnalysis | null>(null);
  const [analyzeError, setAnalyzeError] = useState('');
  const videoInputRef = useRef<HTMLInputElement>(null);

  // Generation setup
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);
  const [selectedAvatar, setSelectedAvatar] = useState<Avatar | null>(null);
  const [country, setCountry] = useState('US');
  const [showOverlays, setShowOverlays] = useState(true);
  const [targetDuration, setTargetDuration] = useState(30);
  const [videoModel, setVideoModel] = useState('seedance-2');

  // Generation pipeline
  const [multiSceneResult, setMultiSceneResult] = useState<MultiSceneResult | null>(null);
  const [sceneProgress, setSceneProgress] = useState<SceneProgress[]>([]);
  const [finalVideoBase64, setFinalVideoBase64] = useState<string | null>(null);
  const [genError, setGenError] = useState('');
  const [generatingPlan, setGeneratingPlan] = useState(false);
  const [generatingClips, setGeneratingClips] = useState(false);
  const [mergingVideo, setMergingVideo] = useState(false);

  const isRunning = generatingPlan || generatingClips || mergingVideo;

  // ── Handle video file pick ────────────────────────────────────────────────
  async function handleVideoPick(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    setReferenceFile(file);
    setReferencePreview(URL.createObjectURL(file));
    setFrames([]);
    setAnalysis(null);
    setAnalyzeError('');

    setExtractingFrames(true);
    try {
      const extracted = await extractFrames(file, 7);
      setFrames(extracted);
    } catch (e: unknown) {
      setAnalyzeError(e instanceof Error ? tx(e.message) : tx('Could not extract frames from video'));
    } finally {
      setExtractingFrames(false);
    }
  }

  // ── Analyze reference ─────────────────────────────────────────────────────
  async function analyzeReference() {
    if (!frames.length) return;
    setAnalyzing(true);
    setAnalyzeError('');
    setAnalysis(null);
    try {
      const res = await fetch('/api/ad-videos/analyze-reference', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ frames }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? tx('Analysis failed'));
      setAnalysis(data as ReferenceAnalysis);
    } catch (e: unknown) {
      setAnalyzeError(e instanceof Error ? e.message : tx('Analysis failed'));
    } finally {
      setAnalyzing(false);
    }
  }

  // ── Generate ad from reference template ───────────────────────────────────
  async function generateFromReference() {
    if (!selectedProduct || !selectedAvatar || !analysis) return;

    setMultiSceneResult(null);
    setSceneProgress([]);
    setFinalVideoBase64(null);
    setGenError('');

    // Step 1 — Scene plan (informed by reference structure)
    setGeneratingPlan(true);
    let plan: MultiSceneResult;
    try {
      const res = await fetch('/api/ad-videos/auto-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          country,
          templateType: 'Product in Hand',
          productTitle: selectedProduct.title,
          productDescription: stripHtml(selectedProduct.bodyHtml),
          avatarDescription: selectedAvatar.description,
          videoDuration: targetDuration,
          referenceStructure: analysis.structureGuide,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? tx('Plan failed'));
      plan = data as MultiSceneResult;
      setMultiSceneResult(plan);
      setSceneProgress(plan.scenes.map(() => ({ status: 'idle' as const })));
    } catch (e: unknown) {
      setGenError(e instanceof Error ? e.message : tx('Scene plan failed'));
      setGeneratingPlan(false);
      return;
    } finally {
      setGeneratingPlan(false);
    }

    // Step 2 — Submit clips in parallel
    setGeneratingClips(true);
    type Sub = { requestId: string; statusUrl?: string; responseUrl?: string; model?: string };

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
              compositeImageUrl: selectedAvatar.image_url,
              videoModel,
            }),
          });
          const data = await res.json();
          if (!res.ok) throw new Error(data.error ?? tx('Submit failed'));
          const sub: Sub = { requestId: data.requestId, statusUrl: data.statusUrl, responseUrl: data.responseUrl, model: data.model };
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
      setGenError(tx('All clips failed. Check fal.ai API key and balance.'));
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
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? tx('Merge failed'));
      setFinalVideoBase64(data.videoBase64);
    } catch (e: unknown) {
      setGenError(e instanceof Error ? e.message : tx('Merge failed'));
    } finally {
      setMergingVideo(false);
    }
  }

  // ─── Render ───────────────────────────────────────────────────────────────
  return (
    <div style={{ display: 'flex', flexDirection: 'column', gap: 20 }}>
      <style>{`@keyframes spin { to { transform: rotate(360deg); } }`}</style>

      {/* Step 1 — Upload reference video */}
      <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 20 }}>
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
          <div style={{ width: 26, height: 26, borderRadius: '50%', background: 'var(--accent)', color: '#fff', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>1</div>
          <div style={{ fontSize: 14, fontWeight: 600 }}><StaticText text={"Upload Reference UGC Video"} /></div>
        </div>

        <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 0, marginBottom: 16, lineHeight: 1.6 }}>

          <StaticText text={"Upload a viral UGC ad you want to replicate. Claude Vision will analyze its scene structure, hook style, pacing, and emotional arc — then generate a new ad for your product using the same formula."} />
        </p>

        <input ref={videoInputRef} type="file" accept="video/*" style={{ display: 'none' }} onChange={handleVideoPick} />

        {!referenceFile ? (
          <div
            onClick={() => videoInputRef.current?.click()}
            style={{
              border: '2px dashed var(--border)', borderRadius: 10, padding: '32px 20px',
              textAlign: 'center', cursor: 'pointer', color: 'var(--text-muted)', fontSize: 13,
            }}
            onMouseEnter={e => (e.currentTarget.style.borderColor = 'var(--accent)')}
            onMouseLeave={e => (e.currentTarget.style.borderColor = 'var(--border)')}
          >
            <div style={{ fontSize: 32, marginBottom: 8 }}>🎬</div>
            <div style={{ fontWeight: 600, marginBottom: 4 }}><StaticText text={"Click to upload reference video"} /></div>
            <div style={{ fontSize: 11 }}><StaticText text={"MP4, MOV, WebM · up to 200MB"} /></div>
          </div>
        ) : (
          <div style={{ display: 'flex', gap: 16, alignItems: 'flex-start' }}>
            {referencePreview && (
              <video src={referencePreview} controls muted style={{ maxHeight: 220, borderRadius: 10, border: '1px solid var(--border)', flexShrink: 0 }} />
            )}
            <div style={{ flex: 1 }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>{referenceFile.name}</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>
                {(referenceFile.size / 1024 / 1024).toFixed(1)}  <StaticText text={"MB"} />
              </div>
              {extractingFrames && (
                <div style={{ fontSize: 12, color: 'var(--text-muted)', display: 'flex', alignItems: 'center', gap: 6, marginBottom: 10 }}>
                  <Spinner />  <StaticText text={"Extracting frames…"} />
                </div>
              )}
              {frames.length > 0 && !extractingFrames && (
                <>
                  <div style={{ fontSize: 11, color: '#10b981', marginBottom: 10 }}>✓ {frames.length}  <StaticText text={"frames ready"} /></div>
                  <div style={{ display: 'flex', gap: 4, marginBottom: 14, flexWrap: 'wrap' }}>
                    {frames.map((f, i) => (
                      <img key={i} src={f} alt={`Frame ${i}`} style={{ width: 56, height: 40, objectFit: 'cover', borderRadius: 4, border: '1px solid var(--border)' }} />
                    ))}
                  </div>
                  {!analysis && (
                    <Btn onClick={analyzeReference} loading={analyzing} disabled={analyzing}>
                      {tx(analyzing ? 'Analyzing with Claude Vision…' : '🔍 Analyze Reference Video')}
                    </Btn>
                  )}
                </>
              )}
              <button onClick={() => { setReferenceFile(null); setReferencePreview(null); setFrames([]); setAnalysis(null); if (videoInputRef.current) videoInputRef.current.value = ''; }}
                style={{ marginTop: 8, fontSize: 11, color: 'var(--text-muted)', background: 'none', border: 'none', cursor: 'pointer', display: 'block' }}>

                <StaticText text={"Choose different video"} />
              </button>
            </div>
          </div>
        )}

        {analyzeError && (
          <div style={{ marginTop: 10, padding: '8px 12px', background: 'rgba(239,68,68,0.08)', borderRadius: 8, border: '1px solid #ef4444', fontSize: 12, color: '#ef4444' }}>
            {analyzeError}
          </div>
        )}
      </div>

      {/* Analysis results */}
      {analysis && (
        <div style={{ background: 'var(--surface)', border: '1px solid rgba(16,185,129,0.4)', borderRadius: 12, padding: 20 }}>
          <div style={{ fontSize: 13, fontWeight: 700, color: '#10b981', marginBottom: 16 }}><StaticText text={"✓ Reference Ad Analyzed"} /></div>
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: '10px 24px', marginBottom: 16 }}>
            {[
              ['Hook Style', analysis.hookStyle],
              ['Pacing', analysis.pacing],
              ['Emotional Arc', analysis.emotionalArc],
              ['CTA Style', analysis.ctaStyle],
              ['Visual Style', analysis.visualStyle],
              ['Creator Type', analysis.creatorType],
            ].map(([label, value]) => (
              <div key={label}>
                <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 3 }}>{tx(label)}</div>
                <div style={{ fontSize: 12, lineHeight: 1.5 }}>{value}</div>
              </div>
            ))}
          </div>
          <div style={{ marginBottom: 14 }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 6 }}><StaticText text={"Key Insights"} /></div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
              {analysis.keyInsights.map((insight, i) => (
                <div key={i} style={{ fontSize: 12, display: 'flex', gap: 8, lineHeight: 1.5 }}>
                  <span style={{ color: 'var(--accent)', flexShrink: 0 }}>→</span>
                  <span>{insight}</span>
                </div>
              ))}
            </div>
          </div>
          <div style={{ background: 'rgba(140,180,61,0.06)', borderRadius: 8, padding: '10px 12px', border: '1px solid rgba(140,180,61,0.2)' }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.07em', marginBottom: 4 }}><StaticText text={"Structure Guide (sent to Claude)"} /></div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>{analysis.structureGuide}</div>
          </div>
        </div>
      )}

      {/* Step 2 — Setup for generation */}
      {analysis && (
        <div style={{ background: 'var(--surface)', border: '1px solid var(--border)', borderRadius: 12, padding: 20 }}>
          <div style={{ display: 'flex', alignItems: 'center', gap: 10, marginBottom: 14 }}>
            <div style={{ width: 26, height: 26, borderRadius: '50%', background: 'var(--accent)', color: '#fff', fontSize: 12, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center' }}>2</div>
            <div style={{ fontSize: 14, fontWeight: 600 }}><StaticText text={"Generate Your Ad from This Template"} /></div>
          </div>

          {/* Country + duration */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 12, marginBottom: 16 }}>
            <div>
              <label style={{ fontSize: 12, fontWeight: 600, display: 'block', marginBottom: 6 }}><StaticText text={"Target Country"} /></label>
              <select value={country} onChange={e => setCountry(e.target.value)}
                style={{ width: '100%', padding: '8px 10px', borderRadius: 8, border: '1px solid var(--border)', background: 'var(--bg)', fontSize: 13 }}>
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
                      color: targetDuration === d ? '#fff' : 'var(--text)',
                    }}>{d}s</button>
                ))}
              </div>
            </div>
          </div>

          {/* Text overlay toggle */}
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
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}><StaticText text={"Video Generation Model"} /></div>
            <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
              {VIDEO_MODELS.map(m => {
                const active = videoModel === m.id;
                return (
                  <button key={m.id} onClick={() => !m.disabled && setVideoModel(m.id)}
                    disabled={m.disabled} title={tx(m.note)}
                    style={{
                      flexShrink: 0, width: 140, padding: '10px 12px', borderRadius: 10, textAlign: 'left',
                      border: `1.5px solid ${active ? 'var(--accent)' : 'var(--border)'}`,
                      background: active ? 'rgba(99,102,241,0.07)' : 'var(--surface)',
                      cursor: m.disabled ? 'not-allowed' : 'pointer',
                      opacity: m.disabled ? 0.45 : 1, transition: 'border-color 0.15s',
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
            {(() => {
              const sel = VIDEO_MODELS.find(m => m.id === videoModel);
              return sel ? <div style={{ marginTop: 6, fontSize: 11, color: 'var(--text-muted)' }}>{tx(sel.note)}</div> : null;
            })()}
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

          {/* Avatar picker */}
          <div style={{ marginBottom: 20 }}>
            <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 8 }}><StaticText text={"Avatar"} /></div>
            {savedAvatars.length === 0 ? (
              <div style={{ fontSize: 13, color: 'var(--text-muted)' }}><StaticText text={"No saved avatars — go to Auto mode to create one."} /></div>
            ) : (
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(90px, 1fr))', gap: 8 }}>
                {savedAvatars.map(av => (
                  <button key={av.id} onClick={() => setSelectedAvatar(selectedAvatar?.id === av.id ? null : av)}
                    style={{ padding: 6, borderRadius: 10, cursor: 'pointer', textAlign: 'center',
                      border: `2px solid ${selectedAvatar?.id === av.id ? 'var(--accent)' : 'var(--border)'}`,
                      background: selectedAvatar?.id === av.id ? 'rgba(99,102,241,0.06)' : 'var(--surface)' }}>
                    <img src={av.image_url} alt={av.label} style={{ width: '100%', aspectRatio: '1/1', objectFit: 'cover', borderRadius: 6, marginBottom: 4 }} />
                    <div style={{ fontSize: 10, fontWeight: 600, lineHeight: 1.3 }}>{av.label}</div>
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Generate button */}
          {!isRunning && !finalVideoBase64 && (
            <Btn
              onClick={generateFromReference}
              disabled={!selectedProduct || !selectedAvatar || isRunning}
              loading={isRunning}
            >

              <StaticText text={"🚀 Generate Ad Using This Template"} />
            </Btn>
          )}

          {/* Pipeline progress */}
          {(isRunning || (multiSceneResult && !finalVideoBase64)) && (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6, marginTop: 16 }}>
              {[
                { label: 'AI Scene Plan (Claude + reference)', done: !!multiSceneResult, running: generatingPlan },
              ].map(s => (
                <div key={s.label} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                  <div style={{ width: 22, height: 22, borderRadius: '50%', flexShrink: 0, color: '#fff', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', background: s.done ? '#10b981' : s.running ? 'var(--accent)' : 'var(--border)' }}>
                    {s.done ? '✓' : s.running ? <Spinner /> : ''}
                  </div>
                  <span style={{ color: s.done ? 'var(--text)' : s.running ? 'var(--accent)' : 'var(--text-muted)' }}>{tx(s.label)}</span>
                </div>
              ))}

              {sceneProgress.length > 0 && (
                <div style={{ display: 'flex', alignItems: 'flex-start', gap: 8, fontSize: 13 }}>
                  <div style={{ width: 22, height: 22, borderRadius: '50%', flexShrink: 0, color: '#fff', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', marginTop: 1, background: (!generatingClips && sceneProgress.every(s => s.status === 'completed' || s.status === 'failed')) ? '#10b981' : generatingClips ? 'var(--accent)' : 'var(--border)' }}>
                    {(!generatingClips && sceneProgress.every(s => s.status === 'completed' || s.status === 'failed')) ? '✓' : generatingClips ? <Spinner /> : ''}
                  </div>
                  <div style={{ flex: 1 }}>
                    <span style={{ color: generatingClips ? 'var(--accent)' : 'var(--text-muted)', fontSize: 13 }}><StaticText text={"Video Clips (Seedance 2.0)"} /></span>
                    <div style={{ marginTop: 6, display: 'flex', flexDirection: 'column', gap: 4 }}>
                      {sceneProgress.map((sp, i) => {
                        const scene = multiSceneResult?.scenes[i];
                        return (
                          <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 12 }}>
                            <SceneStatusDot status={sp.status} />
                            <span style={{ color: SCENE_TYPE_COLORS[scene?.type ?? ''] ?? 'var(--accent)', fontWeight: 600, minWidth: 16 }}>{i + 1}</span>
                            <span style={{ color: 'var(--text-muted)' }}>{scene?.label ?? `Scene ${i + 1}`} ({scene?.duration}s)</span>
                            {sp.status === 'completed' && <span style={{ fontSize: 10, color: '#10b981' }}><StaticText text={"done"} /></span>}
                            {sp.status === 'failed' && <span style={{ fontSize: 10, color: '#ef4444' }}><StaticText text={"failed"} /></span>}
                            {sp.status === 'in_progress' && <span style={{ fontSize: 10, color: 'var(--accent)' }}><StaticText text={"generating…"} /></span>}
                          </div>
                        );
                      })}
                    </div>
                  </div>
                </div>
              )}

              <div style={{ display: 'flex', alignItems: 'center', gap: 8, fontSize: 13 }}>
                <div style={{ width: 22, height: 22, borderRadius: '50%', flexShrink: 0, color: '#fff', fontSize: 10, fontWeight: 700, display: 'flex', alignItems: 'center', justifyContent: 'center', background: finalVideoBase64 ? '#10b981' : mergingVideo ? 'var(--accent)' : 'var(--border)' }}>
                  {finalVideoBase64 ? '✓' : mergingVideo ? <Spinner /> : ''}
                </div>
                <span style={{ color: finalVideoBase64 ? 'var(--text)' : mergingVideo ? 'var(--accent)' : 'var(--text-muted)' }}><StaticText text={"Stitch & Overlays (ffmpeg)"} /></span>
              </div>
            </div>
          )}

          {genError && (
            <div style={{ marginTop: 12, padding: 10, background: 'rgba(239,68,68,0.08)', borderRadius: 8, border: '1px solid #ef4444', fontSize: 12, color: '#ef4444' }}>
              {genError}
            </div>
          )}
        </div>
      )}

      {/* Final video */}
      {finalVideoBase64 && (
        <div style={{ background: 'var(--surface)', border: '2px solid #10b981', borderRadius: 12, padding: 20 }}>
          <div style={{ fontSize: 14, fontWeight: 700, color: '#10b981', marginBottom: 14 }}><StaticText text={"✓ Ad Ready — Based on Reference Template"} /></div>
          <div style={{ display: 'flex', gap: 20, flexWrap: 'wrap', alignItems: 'flex-start' }}>
            <video src={finalVideoBase64} controls style={{ maxHeight: 480, borderRadius: 10, border: '1px solid var(--border)', display: 'block' }} />
            <div style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              <a href={finalVideoBase64} download={`ugc-reference-${Date.now()}.mp4`}>
                <Btn><StaticText text={"⬇ Download .mp4"} /></Btn>
              </a>
              <Btn onClick={() => { setFinalVideoBase64(null); setMultiSceneResult(null); setSceneProgress([]); }} variant="secondary">

                <StaticText text={"Generate Another Variation"} />
              </Btn>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
