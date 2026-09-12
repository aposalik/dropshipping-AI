'use client';
import { useState, useCallback } from 'react';
import { useTranslation } from '@/lib/i18n';
import TopBar from '@/components/TopBar';

// ── Types ────────────────────────────────────────────────────────────────────

interface SceneV2 {
  id: string;
  type: 'stock' | 'graphic' | 'image' | 'avatar' | 'video';
  label: string;
  duration: number;
  description: string;
  visualDescription: string;
  narration: string;
  transition: string;
  stockQueries?: string[];
  imagePrompt?: string;
  videoPrompt?: string;
  mediaUrl?: string;
  thumbnailUrl?: string;
}

interface CostEstimateV2 {
  stockCost: number;
  ttsCost: number;
  avatarCost: number;
  aiImageCost: number;
  totalCost: number;
  breakdown: Record<string, number>;
}

interface EstimateResponse {
  scenePlan: { scenes: SceneV2[]; totalDuration: number; musicSuggestion: string };
  costEstimate: CostEstimateV2;
  ttsProvider: string;
  language: string;
  format: string;
  useAvatar: boolean;
}

interface JobStatus {
  id: string;
  status: string;
  progress: number;
  steps: Array<{ step: string; status: string; detail?: string }>;
  videoUrl?: string;
  error?: string;
}

type VideoFormat = '9:16' | '16:9';
type Step = 'input' | 'estimate' | 'generating' | 'preview';

// ── Constants ────────────────────────────────────────────────────────────────

const SCENE_TYPE_LABELS: Record<string, { emoji: string; label: string; cost: string }> = {
  stock: { emoji: '🎬', label: 'Stok Video', cost: 'Ücretsiz' },
  graphic: { emoji: '📊', label: 'Grafik/Metin', cost: 'Ücretsiz' },
  image: { emoji: '🖼️', label: 'AI Görsel', cost: '~$0.003' },
  avatar: { emoji: '🧑', label: 'Avatar', cost: '~$0.0165/sn' },
  video: { emoji: '🎥', label: 'AI Video', cost: '~$0.08/sn' },
};

const TEMPLATES = [
  { key: 'warehouse', emoji: '🏭', label: 'Depo Tanıtım', prompt: 'PrepLarge deposunun profesyonel tanıtım videosu. Geniş depo alanı, düzenli raflar, hızlı operasyon süreci.' },
  { key: 'product', emoji: '📦', label: 'Ürün Hazırlama', prompt: 'Ürün hazırlama sürecini gösteren video. Kalite kontrolü, paketleme, etiketleme adım adım.' },
  { key: 'shipping', emoji: '🚚', label: 'Hızlı Kargo', prompt: 'PrepLarge hızlı kargo avantajı. ABD içi 2-5 günde teslimat, mutlu müşteri deneyimi.' },
  { key: 'custom', emoji: '✏️', label: 'Özel', prompt: '' },
];

// ── Page ─────────────────────────────────────────────────────────────────────

export default function SmartVideoPage() {
  const { tx } = useTranslation();

  // Input state
  const [prompt, setPrompt] = useState('');
  const [format, setFormat] = useState<VideoFormat>('9:16');
  const [duration, setDuration] = useState(30);
  const [language, setLanguage] = useState('tr');
  const [useAvatar, setUseAvatar] = useState(false);
  const [ttsProvider, setTtsProvider] = useState('google-tts');

  // Pipeline state
  const [step, setStep] = useState<Step>('input');
  const [loading, setLoading] = useState(false);
  const [estimate, setEstimate] = useState<EstimateResponse | null>(null);
  const [jobStatus, setJobStatus] = useState<JobStatus | null>(null);
  const [error, setError] = useState('');

  // ── Step 1: Get cost estimate ──────────────────────────────────────────────

  const handleEstimate = useCallback(async () => {
    if (!prompt.trim()) return;
    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/preplarge/generate-smart-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'estimate',
          prompt,
          format,
          duration,
          language,
          useAvatar,
          ttsProvider,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Estimation failed');

      setEstimate(data);
      setStep('estimate');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [prompt, format, duration, language, useAvatar, ttsProvider]);

  // ── Step 2: Start generation ───────────────────────────────────────────────

  const handleGenerate = useCallback(async () => {
    if (!estimate) return;
    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/preplarge/generate-smart-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate',
          scenes: estimate.scenePlan.scenes,
          format,
          language,
          useAvatar,
          ttsProvider,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Generation failed');

      setJobStatus({ id: data.jobId, status: data.status, progress: 0, steps: [] });
      setStep('generating');
      pollJob(data.jobId);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [estimate, format, language, useAvatar, ttsProvider]);

  // ── Poll job ───────────────────────────────────────────────────────────────

  const pollJob = useCallback(async (jobId: string) => {
    const poll = async () => {
      try {
        const res = await fetch(`/api/preplarge/generate-smart-video?job_id=${jobId}`);
        const data = await res.json();
        setJobStatus(data);

        if (data.status === 'completed') {
          setStep('preview');
          return;
        }
        if (data.status === 'failed') {
          setError(data.error || 'Generation failed');
          return;
        }

        setTimeout(poll, 2000);
      } catch {
        setTimeout(poll, 3000);
      }
    };
    poll();
  }, []);

  // ── Render ─────────────────────────────────────────────────────────────────

  return (
    <>
      <TopBar title="Smart Video Generator" subtitle="Stok öncelikli, düşük maliyetli video üretimi" />

      <div style={{ maxWidth: 900, margin: '0 auto', padding: '24px 16px' }}>

        {/* Mode toggle link */}
        <div style={{ marginBottom: 16, textAlign: 'right' }}>
          <a href="/preplarge/video-generator" style={{ fontSize: 12, color: 'var(--text-muted)' }}>
            ← Klasik Mod (AI Her Sahne)
          </a>
        </div>

        {error && (
          <div className="s-card" style={{ padding: 16, marginBottom: 16, background: 'rgba(255,59,48,0.08)', border: '1px solid rgba(255,59,48,0.3)' }}>
            <div style={{ color: '#ff3b30', fontSize: 13 }}>{error}</div>
          </div>
        )}

        {/* ── Step: Input ──────────────────────────────────────────────── */}
        {step === 'input' && (
          <div className="s-card" style={{ padding: 24 }}>
            <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}>Video Açıklaması</h3>

            {/* Quick templates */}
            <div style={{ display: 'flex', gap: 8, marginBottom: 16, flexWrap: 'wrap' }}>
              {TEMPLATES.map(t => (
                <button
                  key={t.key}
                  onClick={() => setPrompt(t.prompt)}
                  className="s-btn-ghost"
                  style={{ fontSize: 12, padding: '6px 12px' }}
                >
                  {t.emoji} {t.label}
                </button>
              ))}
            </div>

            <textarea
              value={prompt}
              onChange={e => setPrompt(e.target.value)}
              placeholder="Videonuzda ne anlatmak istediğinizi yazın..."
              rows={4}
              style={{
                width: '100%', padding: 12, fontSize: 14, borderRadius: 8,
                background: 'var(--bg-alt)', border: '1px solid var(--border)',
                color: 'var(--text)', resize: 'vertical',
              }}
            />

            {/* Settings grid */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr', gap: 16, marginTop: 16 }}>
              {/* Format */}
              <div>
                <label style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4, display: 'block' }}>Format</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  {(['9:16', '16:9'] as VideoFormat[]).map(f => (
                    <button
                      key={f}
                      onClick={() => setFormat(f)}
                      className={format === f ? 's-btn-primary' : 's-btn-ghost'}
                      style={{ flex: 1, fontSize: 12, padding: '8px 0' }}
                    >
                      {f === '9:16' ? '📱 Dikey' : '🖥️ Yatay'}
                    </button>
                  ))}
                </div>
              </div>

              {/* Duration */}
              <div>
                <label style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4, display: 'block' }}>
                  Süre: {duration} saniye
                </label>
                <input
                  type="range"
                  min={10}
                  max={60}
                  step={5}
                  value={duration}
                  onChange={e => setDuration(Number(e.target.value))}
                  style={{ width: '100%' }}
                />
              </div>

              {/* Language */}
              <div>
                <label style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4, display: 'block' }}>Dil</label>
                <select
                  value={language}
                  onChange={e => setLanguage(e.target.value)}
                  style={{
                    width: '100%', padding: 8, fontSize: 13, borderRadius: 6,
                    background: 'var(--bg-alt)', border: '1px solid var(--border)', color: 'var(--text)',
                  }}
                >
                  <option value="tr">🇹🇷 Türkçe</option>
                  <option value="en">🇺🇸 English</option>
                  <option value="de">🇩🇪 Deutsch</option>
                  <option value="fr">🇫🇷 Français</option>
                  <option value="es">🇪🇸 Español</option>
                  <option value="ar">🇸🇦 العربية</option>
                </select>
              </div>

              {/* TTS Provider */}
              <div>
                <label style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4, display: 'block' }}>Ses Sağlayıcı</label>
                <select
                  value={ttsProvider}
                  onChange={e => setTtsProvider(e.target.value)}
                  style={{
                    width: '100%', padding: 8, fontSize: 13, borderRadius: 6,
                    background: 'var(--bg-alt)', border: '1px solid var(--border)', color: 'var(--text)',
                  }}
                >
                  <option value="google-tts">Google TTS ($0.016/1K karakter)</option>
                  <option value="elevenlabs">ElevenLabs ($0.30/1K karakter)</option>
                </select>
              </div>
            </div>

            {/* Avatar toggle */}
            <div style={{ marginTop: 16, display: 'flex', alignItems: 'center', gap: 12, padding: 12, borderRadius: 8, background: 'var(--bg-alt)' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', flex: 1 }}>
                <input
                  type="checkbox"
                  checked={useAvatar}
                  onChange={e => setUseAvatar(e.target.checked)}
                  style={{ width: 18, height: 18 }}
                />
                <div>
                  <div style={{ fontSize: 13, fontWeight: 600 }}>🧑 Avatar Modu</div>
                  <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                    HeyGen Avatar III ile konuşan sunucu sahneleri (~$0.0165/sn)
                  </div>
                </div>
              </label>
              {useAvatar && (
                <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 12, background: 'rgba(140,180,61,0.12)', color: 'var(--accent)' }}>
                  ~$0.32/video
                </span>
              )}
              {!useAvatar && (
                <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 12, background: 'rgba(140,180,61,0.12)', color: 'var(--accent)' }}>
                  ~$0.03/video
                </span>
              )}
            </div>

            {/* Generate button */}
            <button
              onClick={handleEstimate}
              disabled={loading || !prompt.trim()}
              className="s-btn-primary"
              style={{ width: '100%', marginTop: 20, padding: '14px 0', fontSize: 15, fontWeight: 700 }}
            >
              {loading ? 'Analiz ediliyor...' : '⚡ Sahne Planla & Maliyet Hesapla'}
            </button>
          </div>
        )}

        {/* ── Step: Estimate ──────────────────────────────────────────── */}
        {step === 'estimate' && estimate && (
          <div>
            {/* Cost summary */}
            <div className="s-card" style={{ padding: 20, marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <h3 style={{ fontSize: 16, fontWeight: 700 }}>Maliyet Tahmini</h3>
                <div style={{ fontSize: 28, fontWeight: 800, color: 'var(--accent)' }}>
                  ${estimate.costEstimate.totalCost.toFixed(3)}
                </div>
              </div>

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(4, 1fr)', gap: 12 }}>
                {[
                  { label: 'Stok Medya', value: estimate.costEstimate.stockCost, items: estimate.costEstimate.breakdown.stock },
                  { label: 'TTS Seslendirme', value: estimate.costEstimate.ttsCost, items: estimate.costEstimate.breakdown.narrationChars },
                  { label: 'Avatar', value: estimate.costEstimate.avatarCost, items: estimate.costEstimate.breakdown.avatar },
                  { label: 'AI Görsel', value: estimate.costEstimate.aiImageCost, items: estimate.costEstimate.breakdown.image },
                ].map(item => (
                  <div key={item.label} style={{ padding: 12, borderRadius: 8, background: 'var(--bg-alt)', textAlign: 'center' }}>
                    <div style={{ fontSize: 18, fontWeight: 700 }}>${item.value.toFixed(3)}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{item.label}</div>
                    <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>({item.items} adet)</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Scene plan preview */}
            <div className="s-card" style={{ padding: 20, marginBottom: 16 }}>
              <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 12 }}>
                Sahne Planı ({estimate.scenePlan.scenes.length} sahne, {estimate.scenePlan.totalDuration}sn)
              </h3>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                {estimate.scenePlan.scenes.map((scene, i) => {
                  const typeInfo = SCENE_TYPE_LABELS[scene.type] || SCENE_TYPE_LABELS.stock;
                  return (
                    <div
                      key={scene.id || i}
                      style={{
                        display: 'flex', alignItems: 'center', gap: 12, padding: 12,
                        borderRadius: 8, background: 'var(--bg-alt)',
                      }}
                    >
                      <span style={{ fontSize: 20 }}>{typeInfo.emoji}</span>
                      <div style={{ flex: 1 }}>
                        <div style={{ fontSize: 13, fontWeight: 600 }}>{scene.label}</div>
                        <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{scene.narration}</div>
                      </div>
                      <div style={{ textAlign: 'right' }}>
                        <span style={{
                          fontSize: 10, padding: '2px 8px', borderRadius: 12,
                          background: scene.type === 'stock' || scene.type === 'graphic'
                            ? 'rgba(52,199,89,0.12)' : 'rgba(255,149,0,0.12)',
                          color: scene.type === 'stock' || scene.type === 'graphic'
                            ? '#34c759' : '#ff9500',
                        }}>
                          {typeInfo.label} • {typeInfo.cost}
                        </span>
                        <div style={{ fontSize: 10, color: 'var(--text-muted)', marginTop: 4 }}>
                          {scene.duration}sn • {scene.transition}
                        </div>
                      </div>
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Actions */}
            <div style={{ display: 'flex', gap: 12 }}>
              <button
                onClick={() => { setStep('input'); setEstimate(null); }}
                className="s-btn-ghost"
                style={{ flex: 1, padding: '12px 0' }}
              >
                ← Düzenle
              </button>
              <button
                onClick={handleGenerate}
                disabled={loading}
                className="s-btn-primary"
                style={{ flex: 2, padding: '12px 0', fontSize: 15, fontWeight: 700 }}
              >
                {loading ? 'Başlatılıyor...' : `⚡ Üret ($${estimate.costEstimate.totalCost.toFixed(3)})`}
              </button>
            </div>
          </div>
        )}

        {/* ── Step: Generating ────────────────────────────────────────── */}
        {step === 'generating' && jobStatus && (
          <div className="s-card" style={{ padding: 24 }}>
            <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}>Video Üretiliyor...</h3>

            {/* Progress bar */}
            <div style={{ height: 8, borderRadius: 4, background: 'var(--bg-alt)', marginBottom: 20, overflow: 'hidden' }}>
              <div
                style={{
                  height: '100%', borderRadius: 4,
                  background: 'var(--accent)',
                  width: `${jobStatus.progress}%`,
                  transition: 'width 0.5s ease',
                }}
              />
            </div>

            {/* Steps */}
            <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
              {jobStatus.steps.map((s, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 10, padding: 8 }}>
                  <span style={{ fontSize: 16 }}>
                    {s.status === 'done' ? '✅' : s.status === 'running' ? '⏳' : s.status === 'failed' ? '❌' : s.status === 'skipped' ? '⏭️' : '⬜'}
                  </span>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 13, fontWeight: 500 }}>{formatStepName(s.step)}</div>
                    {s.detail && <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>{s.detail}</div>}
                  </div>
                </div>
              ))}
            </div>

            <div style={{ textAlign: 'center', marginTop: 16, fontSize: 12, color: 'var(--text-muted)' }}>
              {jobStatus.status === 'failed' ? `Hata: ${jobStatus.error}` : `%${jobStatus.progress} tamamlandı`}
            </div>
          </div>
        )}

        {/* ── Step: Preview ───────────────────────────────────────────── */}
        {step === 'preview' && jobStatus && (
          <div className="s-card" style={{ padding: 24, textAlign: 'center' }}>
            <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}>✅ Video Hazır!</h3>

            {jobStatus.videoUrl ? (
              <video
                src={jobStatus.videoUrl}
                controls
                style={{ maxWidth: '100%', maxHeight: 500, borderRadius: 12 }}
              />
            ) : (
              <div style={{ fontSize: 13, color: 'var(--text-muted)', padding: 40 }}>
                Video proje verileri hazırlandı. Remotion render entegrasyonu tamamlandığında burada video görüntülenecek.
              </div>
            )}

            <button
              onClick={() => { setStep('input'); setEstimate(null); setJobStatus(null); }}
              className="s-btn-primary"
              style={{ marginTop: 20, padding: '12px 32px' }}
            >
              + Yeni Video
            </button>
          </div>
        )}
      </div>
    </>
  );
}

function formatStepName(step: string): string {
  const names: Record<string, string> = {
    resolve_assets: 'Stok medya aranıyor',
    generate_tts: 'Seslendirme üretiliyor',
    generate_avatar: 'Avatar videoları oluşturuluyor',
    compose: 'Video birleştiriliyor',
    upload: 'Yükleniyor',
  };
  return names[step] || step;
}
