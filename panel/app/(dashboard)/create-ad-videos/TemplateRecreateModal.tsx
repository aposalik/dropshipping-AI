'use client';
import { useState, useMemo, useRef } from 'react';
import { StaticText, useTranslation } from '@/lib/i18n';
import {
  IMAGE_MODELS, VIDEO_MODELS, IMAGE_MODEL_COST, MODEL_COST_PER_SEC,
} from './videoModels';
import { ModalShell } from './TemplateAddModal';
import { COUNTRIES, getCountry } from './countries';
import type { Template, Avatar } from './TemplatesMode';

// ─── Types ────────────────────────────────────────────────────────────────

interface PlannedScene {
  id: string;
  compositePrompt: string;
  videoPrompt: string;
  duration: number;
  compositeRefs: string[];
}

interface RecreatePlan {
  scenes: PlannedScene[];
  voBeats: Record<string, string>;
  aspectRatio: '9:16' | '16:9';
  stitch: { reencode?: boolean };
}

type SceneStatus = 'pending' | 'composite' | 'video' | 'done' | 'failed';

interface SceneRun {
  status: SceneStatus;
  compositeUrl?: string;
  videoUrl?: string;
  error?: string;
  requestId?: string;
  statusUrl?: string;
  responseUrl?: string;
  provider?: string;
  model?: string;
  videoModel?: string;
  resolution?: string;
}

// ─── Component ───────────────────────────────────────────────────────────

export default function TemplateRecreateModal({
  template,
  savedAvatars,
  onClose,
}: {
  template: Template;
  savedAvatars: Avatar[];
  onClose: () => void;
}) {
  const { tx } = useTranslation();

  // ── Inputs ─────────────────────────────────────────────────────────────
  const [productImageUrl, setProductImageUrl] = useState('');
  const [productLink, setProductLink] = useState('');
  const [productDescription, setProductDescription] = useState('');
  const [productInputMode, setProductInputMode] = useState<'upload' | 'link'>('upload');
  const [selectedAvatar, setSelectedAvatar] = useState<Avatar | null>(null);
  const [editNotes, setEditNotes] = useState('');
  // Defaults: GPT Image 2 for images, Grok Imagine 1.5 for video (per request).
  // A template's own saved default still wins when present.
  const [imageModel, setImageModel] = useState(template.default_image_model ?? 'gpt-image-2');
  const [videoModel, setVideoModel] = useState(template.default_video_model ?? 'grok-imagine-video');
  const [countryCode, setCountryCode] = useState('US');
  const [suggestions, setSuggestions] = useState<string[]>([]);
  const [suggesting, setSuggesting] = useState(false);
  const productUploadRef = useRef<HTMLInputElement>(null);
  const country = getCountry(countryCode);

  // ── Generation state ───────────────────────────────────────────────────
  const [plan, setPlan] = useState<RecreatePlan | null>(null);
  const [planning, setPlanning] = useState(false);
  const [sceneRuns, setSceneRuns] = useState<SceneRun[]>([]);
  const [finalVideoUrl, setFinalVideoUrl] = useState('');
  const [scraping, setScraping] = useState(false);
  const [uploading, setUploading] = useState(false);
  const [merging, setMerging] = useState(false);
  const [error, setError] = useState('');

  // ── Live cost estimate ─────────────────────────────────────────────────
  const costEstimate = useMemo(() => {
    const totalSec = plan
      ? plan.scenes.reduce((s, sc) => s + sc.duration, 0)
      : (template.duration_seconds ?? 16);
    const compositeCount = plan ? plan.scenes.length : 2;
    const videoPerSec = MODEL_COST_PER_SEC[videoModel] ?? 0.08;
    const imgCost = (IMAGE_MODEL_COST[imageModel] ?? 0.06) * compositeCount;
    const vidCost = videoPerSec * totalSec;
    return { imgCost, vidCost, total: imgCost + vidCost, totalSec, compositeCount };
  }, [plan, imageModel, videoModel, template.duration_seconds]);

  // ── Product image upload / scrape ──────────────────────────────────────
  const handleProductUpload = async (file: File) => {
    setUploading(true);
    setError('');
    try {
      // Same simple upload pattern used elsewhere in the panel
      const sigRes = await fetch('/api/ad-videos/templates/sign-upload', { method: 'POST' });
      if (!sigRes.ok) {
        // Fall back to generic viral2viral signature (both use same Cloudinary account)
        const alt = await fetch('/api/ad-videos/viral2viral/sign-upload', { method: 'POST' });
        const altSig = await alt.json();
        if (!alt.ok) throw new Error(altSig.error ?? 'No upload signature');
        await doUpload(file, altSig);
      } else {
        const sig = await sigRes.json();
        await doUpload(file, sig);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const doUpload = async (file: File, sig: any) => {
    const form = new FormData();
    form.append('file', file);
    form.append('api_key', sig.apiKey);
    form.append('timestamp', String(sig.timestamp));
    form.append('signature', sig.signature);
    form.append('folder', sig.folder);
    const res = await fetch(`https://api.cloudinary.com/v1_1/${sig.cloudName}/image/upload`, { method: 'POST', body: form });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error?.message ?? 'Cloudinary error');
    setProductImageUrl(data.secure_url);
  };

  const fetchSuggestions = async () => {
    if (!productDescription && !productLink) {
      setError(tx('Add a product description or link first, then get suggestions.'));
      return;
    }
    setSuggesting(true);
    setError('');
    try {
      const res = await fetch('/api/ad-videos/templates/suggest-edits', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateId: template.id,
          productDescription,
          productLink,
          country: country.code,
          voLanguage: country.voLanguage,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Suggestion failed');
      setSuggestions(data.suggestions ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Suggestion failed');
    } finally {
      setSuggesting(false);
    }
  };

  const scrapeProduct = async () => {
    if (!productLink) {
      setError(tx('Paste a product URL first.'));
      return;
    }
    setScraping(true);
    setError('');
    try {
      const res = await fetch('/api/ad-videos/analyze', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ productUrl: productLink }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Failed to fetch product');
      // The analyze endpoint returns a productData object with images + summary
      const pd = data.productData ?? data;
      const img = pd.images?.[0] ?? pd.imageUrl ?? pd.image ?? '';
      const title = pd.title ?? pd.productName ?? '';
      const desc = pd.description ?? pd.productSummary ?? '';
      if (img) setProductImageUrl(img);
      if (title || desc) {
        setProductDescription(`${title}${title && desc ? ' — ' : ''}${desc}`.slice(0, 500));
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Scrape failed');
    } finally {
      setScraping(false);
    }
  };

  // ── Generate flow ──────────────────────────────────────────────────────
  const start = async () => {
    setError('');
    setFinalVideoUrl('');
    if (!productImageUrl || !productDescription) {
      setError(tx('Add a product image (or link) and a description.'));
      return;
    }
    if (!selectedAvatar) {
      setError(tx('Pick an avatar from the library.'));
      return;
    }

    setPlanning(true);
    try {
      const planRes = await fetch('/api/ad-videos/templates/recreate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          templateId: template.id,
          productDescription,
          productImageUrl,
          avatarDescription: selectedAvatar.description,
          avatarImageUrl: selectedAvatar.image_url,
          editNotes,
          country: country.code,
          voLanguage: country.voLanguage,
          countryAccent: country.countryAccent,
        }),
      });
      const planData = await planRes.json();
      if (!planRes.ok) throw new Error(planData.error ?? 'Planning failed');

      const gotPlan: RecreatePlan = planData.plan;
      setPlan(gotPlan);
      setSceneRuns(gotPlan.scenes.map(() => ({ status: 'pending' })));
      setPlanning(false);

      // Sequential per-scene execution
      const compositesByScene: Record<string, string> = {};
      const videoUrls: string[] = [];

      for (let i = 0; i < gotPlan.scenes.length; i++) {
        const scene = gotPlan.scenes[i];
        setSceneRuns(prev => {
          const copy = [...prev];
          copy[i] = { ...copy[i], status: 'composite' };
          return copy;
        });

        // Resolve reference image URLs from `compositeRefs`
        const refUrls: string[] = [];
        for (const ref of scene.compositeRefs) {
          if (ref === 'avatar') refUrls.push(selectedAvatar.image_url);
          else if (ref === 'product') refUrls.push(productImageUrl);
          else if (ref.startsWith('scene:')) {
            const priorId = ref.slice('scene:'.length);
            const priorUrl = compositesByScene[priorId];
            if (priorUrl) refUrls.push(priorUrl);
          }
        }
        if (refUrls.length === 0) refUrls.push(selectedAvatar.image_url);

        const compRes = await fetch('/api/ad-videos/templates/generate-composite', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: scene.compositePrompt,
            imageUrls: refUrls,
            imageModel,
            aspectRatio: gotPlan.aspectRatio,
          }),
        });
        const compData = await compRes.json();
        if (!compRes.ok) {
          setSceneRuns(prev => {
            const copy = [...prev];
            copy[i] = { ...copy[i], status: 'failed', error: compData.error ?? 'Composite failed' };
            return copy;
          });
          throw new Error(`Scene ${i + 1} composite failed: ${compData.error ?? 'unknown'}`);
        }
        compositesByScene[scene.id] = compData.imageUrl;
        setSceneRuns(prev => {
          const copy = [...prev];
          copy[i] = { ...copy[i], compositeUrl: compData.imageUrl, status: 'video' };
          return copy;
        });

        // Submit video generation
        const vidSubmitRes = await fetch('/api/ad-videos/generate-sora', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            compositeImageUrl: compData.imageUrl,
            videoPrompt: scene.videoPrompt,
            duration: scene.duration,
            generateAudio: true,
            videoModel,
            aspectRatio: gotPlan.aspectRatio,
          }),
        });
        const submitData = await vidSubmitRes.json();
        if (!vidSubmitRes.ok) {
          setSceneRuns(prev => {
            const copy = [...prev];
            copy[i] = { ...copy[i], status: 'failed', error: submitData.error ?? 'Video submit failed' };
            return copy;
          });
          throw new Error(`Scene ${i + 1} video submit failed: ${submitData.error ?? 'unknown'}`);
        }

        // Poll
        const finalUrl = await pollForVideo({
          requestId: submitData.requestId,
          statusUrl: submitData.statusUrl,
          responseUrl: submitData.responseUrl,
          model: submitData.model,
          provider: submitData.provider ?? 'fal',
          videoModel: submitData.videoModel ?? videoModel,
          durationSec: scene.duration,
          resolution: submitData.resolution ?? '720p',
        });

        setSceneRuns(prev => {
          const copy = [...prev];
          copy[i] = { ...copy[i], videoUrl: finalUrl, status: 'done' };
          return copy;
        });
        videoUrls.push(finalUrl);
      }

      // Merge
      setMerging(true);
      const mergeRes = await fetch('/api/ad-videos/merge-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ videoUrls }),
      });
      const mergeData = await mergeRes.json();
      if (!mergeRes.ok) throw new Error(mergeData.error ?? 'Merge failed');
      // Prefer Cloudinary URL; fall back to base64 data URI if upload wasn't wired.
      setFinalVideoUrl(mergeData.videoUrl ?? mergeData.mergedVideoUrl ?? mergeData.videoBase64 ?? '');
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Generation failed');
    } finally {
      setPlanning(false);
      setMerging(false);
    }
  };

  const pollForVideo = async (params: {
    requestId: string;
    statusUrl?: string;
    responseUrl?: string;
    model: string;
    provider: string;
    videoModel: string;
    durationSec: number;
    resolution: string;
  }): Promise<string> => {
    const start = Date.now();
    const maxWait = 8 * 60 * 1000; // 8 minutes
    while (Date.now() - start < maxWait) {
      await new Promise(r => setTimeout(r, 5000));
      const qs = new URLSearchParams({
        requestId: params.requestId,
        provider: params.provider,
        model: params.model,
        videoModel: params.videoModel,
        durationSec: String(params.durationSec),
        resolution: params.resolution,
        ...(params.statusUrl ? { statusUrl: params.statusUrl } : {}),
        ...(params.responseUrl ? { responseUrl: params.responseUrl } : {}),
      });
      const res = await fetch(`/api/ad-videos/generate-sora?${qs}`);
      const data = await res.json();
      if (data.status === 'COMPLETED' && data.videoUrl) return data.videoUrl;
      if (data.status === 'FAILED') throw new Error(data.error ?? 'Video generation failed');
    }
    throw new Error('Video generation timed out');
  };

  const isGenerating = planning || sceneRuns.some(s => s.status === 'composite' || s.status === 'video') || merging;

  // ── Render ─────────────────────────────────────────────────────────────
  return (
    <ModalShell onClose={onClose} title={tx('Recreate Template')}>
      <div style={{ display: 'grid', gridTemplateColumns: '1fr 1.4fr', gap: 24 }}>
        {/* LEFT — template preview */}
        <div>
          <div style={{ position: 'sticky', top: 0 }}>
            <div style={{ aspectRatio: '9/16', borderRadius: 12, overflow: 'hidden', background: '#111', marginBottom: 10 }}>
              <video src={template.preview_video_url} muted loop autoPlay playsInline
                style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }} />
            </div>
            <div style={{ fontSize: 14, fontWeight: 700, marginBottom: 4 }}>{template.label}</div>
            <div style={{ fontSize: 12, color: 'var(--text-muted)', lineHeight: 1.6 }}>{template.description}</div>
            {template.duration_seconds && (
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8 }}>
                {template.duration_seconds}s · {template.default_video_model ?? '—'}
              </div>
            )}
          </div>
        </div>

        {/* RIGHT — form */}
        <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
          {/* Product */}
          <div>
            <Label required>{tx('Replace product')}</Label>
            <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
              <TabBtn active={productInputMode === 'upload'} onClick={() => setProductInputMode('upload')}>{tx('Upload image')}</TabBtn>
              <TabBtn active={productInputMode === 'link'} onClick={() => setProductInputMode('link')}>{tx('Paste product link')}</TabBtn>
            </div>
            {productInputMode === 'upload' && !productImageUrl && (
              <div
                onClick={() => productUploadRef.current?.click()}
                style={dropzoneStyle}
              >
                <div style={{ fontSize: 24, marginBottom: 6 }}>📦</div>
                <div style={{ fontSize: 12, fontWeight: 600 }}>{uploading ? tx('Uploading…') : tx('Upload product image')}</div>
                <input ref={productUploadRef} type="file" accept="image/*" style={{ display: 'none' }}
                  onChange={e => { const f = e.target.files?.[0]; if (f) handleProductUpload(f); }} />
              </div>
            )}
            {productInputMode === 'link' && !productImageUrl && (
              <div style={{ display: 'flex', gap: 6 }}>
                <input
                  type="url"
                  value={productLink}
                  onChange={e => setProductLink(e.target.value)}
                  placeholder="https://www.amazon.com/..."
                  style={{ ...inputStyle, flex: 1 }}
                />
                <button onClick={scrapeProduct} disabled={scraping}
                  style={{ padding: '9px 16px', borderRadius: 8, border: 'none', background: 'var(--accent)', color: '#fff', fontSize: 12, fontWeight: 600, cursor: scraping ? 'wait' : 'pointer' }}>
                  {scraping ? tx('Scraping…') : tx('Fetch')}
                </button>
              </div>
            )}
            {productImageUrl && (
              <div style={{ display: 'flex', gap: 10, alignItems: 'flex-start' }}>
                <img src={productImageUrl} alt="product"
                  style={{ width: 60, height: 60, objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border)' }} />
                <div style={{ flex: 1 }}>
                  <div style={{ fontSize: 11, color: 'var(--accent)', fontWeight: 600, marginBottom: 4 }}>✓ {tx('Ready')}</div>
                  <button onClick={() => setProductImageUrl('')}
                    style={{ padding: '4px 10px', borderRadius: 6, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', fontSize: 11, cursor: 'pointer' }}>
                    {tx('Change')}
                  </button>
                </div>
              </div>
            )}
            <textarea
              value={productDescription}
              onChange={e => setProductDescription(e.target.value)}
              placeholder={tx('Product description (auto-filled if you paste a link)')}
              rows={2}
              style={{ ...inputStyle, marginTop: 8, resize: 'vertical' }}
            />
          </div>

          {/* Avatar picker */}
          <div>
            <Label>{tx('Choose avatar')}</Label>
            {savedAvatars.length === 0 ? (
              <div style={{ padding: 12, background: 'var(--bg)', border: '1px dashed var(--border)', borderRadius: 8, fontSize: 12, color: 'var(--text-muted)' }}>
                {tx('No avatars yet. Add some in UGC Avatars first.')}
              </div>
            ) : (
              <div style={{ display: 'flex', gap: 8, overflowX: 'auto', paddingBottom: 4 }}>
                {savedAvatars.map(av => (
                  <div key={av.id}
                    onClick={() => setSelectedAvatar(av)}
                    style={{
                      cursor: 'pointer', flexShrink: 0, textAlign: 'center', maxWidth: 80,
                    }}>
                    <div style={{
                      width: 64, height: 64, borderRadius: 8, overflow: 'hidden',
                      border: `2px solid ${selectedAvatar?.id === av.id ? 'var(--accent)' : 'var(--border)'}`,
                      marginBottom: 4,
                    }}>
                      <img src={av.image_url} alt={av.label} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    </div>
                    <div style={{ fontSize: 10, color: 'var(--text-muted)', lineHeight: 1.2, textOverflow: 'ellipsis', overflow: 'hidden', whiteSpace: 'nowrap' }}>{av.label}</div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Describe your edit */}
          <div>
            <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
              <Label>{tx('Describe your edit')}</Label>
              <button
                onClick={fetchSuggestions}
                disabled={suggesting || (!productDescription && !productLink)}
                title={tx('Ask Claude for edit ideas based on the product and template')}
                style={{
                  padding: '4px 12px', borderRadius: 6,
                  border: '1px solid rgba(140,180,61,0.35)',
                  background: 'rgba(140,180,61,0.08)',
                  color: 'var(--accent)',
                  fontSize: 11, fontWeight: 600,
                  cursor: (suggesting || (!productDescription && !productLink)) ? 'not-allowed' : 'pointer',
                  opacity: (suggesting || (!productDescription && !productLink)) ? 0.5 : 1,
                }}
              >
                ✨ {suggesting ? tx('Thinking…') : tx('Suggest ideas')}
              </button>
            </div>
            <textarea
              value={editNotes}
              onChange={e => setEditNotes(e.target.value)}
              placeholder={tx("What do you want to change? (color, mood, extra beat, wardrobe change, etc.)")}
              rows={3}
              style={{ ...inputStyle, resize: 'vertical' }}
            />
            {suggestions.length > 0 && (
              <div style={{ marginTop: 8, display: 'flex', flexDirection: 'column', gap: 6 }}>
                {suggestions.map((s, i) => (
                  <button
                    key={i}
                    onClick={() => { setEditNotes(s); }}
                    style={{
                      textAlign: 'left',
                      padding: '8px 12px',
                      borderRadius: 8,
                      border: '1px solid var(--border)',
                      background: 'var(--bg)',
                      color: 'var(--text)',
                      fontSize: 12,
                      lineHeight: 1.5,
                      cursor: 'pointer',
                      transition: 'border-color 0.15s',
                    }}
                    onMouseEnter={e => (e.currentTarget.style.borderColor = 'var(--accent)')}
                    onMouseLeave={e => (e.currentTarget.style.borderColor = 'var(--border)')}
                    title={tx('Click to use this idea')}
                  >
                    <span style={{ color: 'var(--accent)', fontWeight: 700, marginRight: 6 }}>{i + 1}.</span>{s}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Country picker */}
          <div>
            <Label>{tx('Target country / language')}</Label>
            <select
              value={countryCode}
              onChange={e => setCountryCode(e.target.value)}
              style={inputStyle}
            >
              {COUNTRIES.map(c => (
                <option key={c.code} value={c.code}>
                  {c.flag} {c.label} — {c.voLanguage}
                </option>
              ))}
            </select>
            <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>
              {tx('Voice-over will be spoken in')} <strong>{country.voLanguage}</strong> ({country.countryAccent}).
            </div>
          </div>

          {/* Model selectors */}
          <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 10 }}>
            <div>
              <Label>{tx('Image model')}</Label>
              <select value={imageModel} onChange={e => setImageModel(e.target.value)} style={inputStyle}>
                {IMAGE_MODELS.map(m => <option key={m.id} value={m.id}>{m.label} — {m.cost}</option>)}
              </select>
            </div>
            <div>
              <Label>{tx('Video model')}</Label>
              <select value={videoModel} onChange={e => setVideoModel(e.target.value)} style={inputStyle}>
                {VIDEO_MODELS.filter(m => !m.disabled).map(m => (
                  <option key={m.id} value={m.id}>
                    {m.label} — {m.cost} {m.badge === 'Built-in audio' ? '🔊' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          {/* Cost estimate */}
          <div style={{
            padding: '12px 14px', borderRadius: 10,
            background: 'rgba(140,180,61,0.06)', border: '1px solid rgba(140,180,61,0.25)',
          }}>
            <div style={{ fontSize: 10, fontWeight: 700, color: 'var(--accent)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 6 }}>
              {tx('Estimated cost per generation')}
            </div>
            <div style={{ display: 'flex', gap: 20, fontSize: 12, color: 'var(--text-muted)' }}>
              <div>{tx('Composites')}: {costEstimate.compositeCount} × ${(IMAGE_MODEL_COST[imageModel] ?? 0.06).toFixed(2)} = <strong style={{ color: 'var(--text)' }}>${costEstimate.imgCost.toFixed(2)}</strong></div>
              <div>{tx('Video')}: {costEstimate.totalSec}s × ${(MODEL_COST_PER_SEC[videoModel] ?? 0.08).toFixed(3)}/s = <strong style={{ color: 'var(--text)' }}>${costEstimate.vidCost.toFixed(2)}</strong></div>
            </div>
            <div style={{ marginTop: 6, fontSize: 15, fontWeight: 700 }}>
              {tx('Total')}: ${costEstimate.total.toFixed(2)}
            </div>
          </div>

          {/* Errors + progress */}
          {error && (
            <div style={{ padding: '10px 14px', borderRadius: 8, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.3)', color: '#ef4444', fontSize: 12 }}>
              {error}
            </div>
          )}

          {sceneRuns.length > 0 && (
            <div style={{ padding: '12px 14px', borderRadius: 10, background: 'var(--bg)', border: '1px solid var(--border)' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.08em', marginBottom: 8 }}>
                {tx('Progress')}
              </div>
              {sceneRuns.map((run, i) => (
                <div key={i} style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', padding: '6px 0', fontSize: 12, borderTop: i > 0 ? '1px solid var(--border)' : 'none' }}>
                  <span>Scene {i + 1}</span>
                  <span style={{ color: statusColor(run.status), fontWeight: 600 }}>{statusLabel(run.status, tx)}</span>
                </div>
              ))}
              {merging && <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 8 }}>🔗 {tx('Merging clips…')}</div>}
            </div>
          )}

          {finalVideoUrl && (
            <div style={{ padding: 12, borderRadius: 12, background: 'rgba(16,185,129,0.08)', border: '1px solid rgba(16,185,129,0.3)' }}>
              <div style={{ fontSize: 11, fontWeight: 700, color: '#10b981', marginBottom: 8, textTransform: 'uppercase' }}>✓ {tx('Ready')}</div>
              <video src={finalVideoUrl} controls playsInline
                style={{ width: '100%', maxHeight: 380, borderRadius: 8, background: '#000' }} />
              <div style={{ marginTop: 8 }}>
                <a href={finalVideoUrl} download target="_blank" rel="noreferrer"
                  style={{ display: 'inline-block', padding: '8px 16px', borderRadius: 8, background: '#10b981', color: '#fff', fontSize: 12, fontWeight: 600, textDecoration: 'none' }}>
                  {tx('Download MP4')}
                </a>
              </div>
            </div>
          )}

          {/* Recreate button */}
          <button
            onClick={start}
            disabled={isGenerating}
            style={{
              padding: '14px 22px', borderRadius: 10, border: 'none',
              background: '#8CB43D', color: '#fff', fontWeight: 700, fontSize: 14,
              cursor: isGenerating ? 'wait' : 'pointer',
              opacity: isGenerating ? 0.7 : 1,
              display: 'flex', alignItems: 'center', justifyContent: 'center', gap: 8,
            }}
          >
            {isGenerating ? (
              <>{merging ? tx('Merging…') : planning ? tx('Planning…') : tx('Generating…')}</>
            ) : (
              <>{tx('Recreate')} ✦ ${costEstimate.total.toFixed(2)}</>
            )}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

// ─── Tiny locals ──────────────────────────────────────────────────────────

const inputStyle: React.CSSProperties = {
  width: '100%',
  padding: '9px 12px',
  borderRadius: 8,
  border: '1px solid var(--border)',
  background: 'var(--bg)',
  color: 'var(--text)',
  fontSize: 13,
  outline: 'none',
  boxSizing: 'border-box',
};

const dropzoneStyle: React.CSSProperties = {
  border: '2px dashed var(--border)',
  borderRadius: 10,
  padding: '20px 14px',
  textAlign: 'center',
  cursor: 'pointer',
  background: 'var(--bg)',
};

function Label({ children, required }: { children: React.ReactNode; required?: boolean }) {
  return (
    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6, display: 'flex', gap: 6, alignItems: 'center' }}>
      {children}
      {required && <span style={{ padding: '1px 6px', background: 'rgba(239,68,68,0.15)', color: '#ef4444', fontSize: 9, borderRadius: 20 }}>Required</span>}
    </div>
  );
}

function TabBtn({ active, onClick, children }: { active: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      style={{
        padding: '5px 12px',
        borderRadius: 6,
        border: '1px solid var(--border)',
        background: active ? 'var(--accent)' : 'transparent',
        color: active ? 'var(--accent-text)' : 'var(--text)',
        fontSize: 11,
        fontWeight: 600,
        cursor: 'pointer',
      }}
    >
      {children}
    </button>
  );
}

function statusColor(s: SceneStatus): string {
  switch (s) {
    case 'pending':   return 'var(--text-muted)';
    case 'composite': return '#f59e0b';
    case 'video':     return '#3b82f6';
    case 'done':      return '#10b981';
    case 'failed':    return '#ef4444';
  }
}

function statusLabel(s: SceneStatus, tx: (t: string) => string): string {
  switch (s) {
    case 'pending':   return tx('Pending');
    case 'composite': return `🎨 ${tx('Composite')}`;
    case 'video':     return `🎬 ${tx('Video')}`;
    case 'done':      return `✓ ${tx('Done')}`;
    case 'failed':    return `× ${tx('Failed')}`;
  }
}
