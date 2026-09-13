'use client';
import { useState, useCallback, useEffect, useRef } from 'react';
import { useTranslation } from '@/lib/i18n';
import { estimateSmartCost } from '@/lib/pipeline/smart-video-plan';
import StockLibrary from '@/components/smart-video/StockLibrary';
import type { LibraryVideo } from '@/lib/pipeline/smart-video-library';
import TopBar from '@/components/TopBar';

interface VoiceOption {
  id: string;
  name: string;
  gender: 'male' | 'female' | 'unknown';
  accent: string;
  description: string;
  previewUrl?: string;
  languageEvidence?: string;
}

// ── Types ────────────────────────────────────────────────────────────────────

interface SceneV2 {
  id: string;
  type: 'stock' | 'avatar';
  label: string;
  duration: number;
  description: string;
  visualDescription: string;
  narration: string;
  transition: string;
  stockQueries?: string[];
  imagePrompt?: string;
  videoPrompt?: string;
  libraryAssetId?: string;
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
  avatar: { emoji: '🧑', label: 'Avatar', cost: '~$0.0165/sn' },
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
  const [ttsProvider, setTtsProvider] = useState('elevenlabs');
  const [ttsModel, setTtsModel] = useState<'eleven_v3' | 'eleven_multilingual_v2'>('eleven_v3');
  const [enhanceVoice, setEnhanceVoice] = useState(true);
  const [subtitles, setSubtitles] = useState(false);
  const [useLibrary, setUseLibrary] = useState(true);
  const [libraryVideos, setLibraryVideos] = useState<LibraryVideo[]>([]);
  const [voiceError, setVoiceError] = useState('');
  const [libraryError, setLibraryError] = useState('');
  const [voiceGender, setVoiceGender] = useState<'male' | 'female'>('male');

  // Voice state
  const [selectedVoice, setSelectedVoice] = useState('');
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [previewingVoice, setPreviewingVoice] = useState('');
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  // Avatar state
  interface AvatarItem {
    url: string;
    publicId: string;
    name: string;
    heygen?: { status: string; groupId?: string | null; avatarId?: string | null; lookId?: string | null; error?: string | null } | null;
  }
  const [avatars, setAvatars] = useState<AvatarItem[]>([]);
  const [selectedAvatar, setSelectedAvatar] = useState('');
  const [avatarLoading, setAvatarLoading] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [registeringAvatar, setRegisteringAvatar] = useState('');
  const avatarInputRef = useRef<HTMLInputElement>(null);

  // Pipeline state
  const [step, setStep] = useState<Step>('input');
  const [loading, setLoading] = useState(false);
  const [estimate, storeEstimate] = useState<EstimateResponse | null>(null);
  const setEstimate = useCallback((value: EstimateResponse | null) => {
    if (!value) { storeEstimate(null); return; }
    storeEstimate({ ...value, costEstimate: estimateSmartCost(value.scenePlan.scenes, value.ttsProvider) });
  }, []);
  const [jobStatus, setJobStatus] = useState<JobStatus | null>(null);
  const [error, setError] = useState('');

  const pollTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const pollGeneration = useRef(0);
  useEffect(() => () => { pollGeneration.current++; if (pollTimer.current) clearTimeout(pollTimer.current); }, []);

  // Load voices dynamically (fetches from ElevenLabs API + Google TTS native Turkish)
  useEffect(() => {
    let active = true;
    setSelectedVoice('');
    setVoices([]);
    fetch(`/api/preplarge/voice-preview?language=${language}&model=${ttsModel}`)
      .then(r => r.json())
      .then(d => {
        if (active) { setVoices(d.voices || []); setVoiceError(d.error || ''); }
      })
      .catch(() => { if (active) { setVoices([]); setVoiceError('Ses listesi alınamadı'); } });
    return () => { active = false; };
  }, [ttsProvider, language, ttsModel]);

  useEffect(() => {
    fetch('/api/preplarge/smart-video-library').then(async response => {
      const data = await response.json();
      if (!response.ok) throw new Error(data.error || 'Kütüphane yüklenemedi');
      setLibraryVideos(data.items || []);
    }).catch(e => setLibraryError(e.message));
  }, []);

  useEffect(() => () => { previewAudioRef.current?.pause(); }, []);

  const handleVoicePreview = useCallback(async (voiceId: string, previewUrl?: string) => {
    if (previewAudioRef.current) {
      previewAudioRef.current.pause();
      previewAudioRef.current = null;
    }
    if (previewingVoice === voiceId) {
      setPreviewingVoice('');
      return;
    }
    setPreviewingVoice(voiceId);
    const audio = new Audio(previewUrl || `/api/preplarge/voice-preview?voice_id=${encodeURIComponent(voiceId)}&language=${language}&model=${ttsModel}`);
    previewAudioRef.current = audio;
    audio.onended = () => setPreviewingVoice('');
    audio.onerror = () => { setPreviewingVoice(''); setVoiceError('Ses örneği oynatılamadı'); };
    audio.play().catch(() => setPreviewingVoice(''));
  }, [previewingVoice, language, ttsModel]);

  // Load saved avatars when avatar mode is toggled on
  useEffect(() => {
    if (!useAvatar) return;
    setAvatarLoading(true);
    fetch('/api/preplarge/avatars')
      .then(r => r.json())
      .then(d => {
        setAvatars(d.items || []);
        if (d.items?.length && !selectedAvatar) setSelectedAvatar(d.items[0].url);
      })
      .catch(() => {})
      .finally(() => setAvatarLoading(false));
  }, [useAvatar]);

  // Upload avatar photo
  const handleAvatarUpload = useCallback(async (file: File) => {
    setUploadingAvatar(true);
    try {
      const signRes = await fetch('/api/preplarge/avatars', { method: 'POST' });
      const signData = await signRes.json();
      if (!signRes.ok) throw new Error(signData.error || 'Sign failed');

      const fd = new FormData();
      fd.append('file', file);
      fd.append('api_key', signData.apiKey);
      fd.append('timestamp', String(signData.timestamp));
      fd.append('signature', signData.signature);
      fd.append('folder', signData.folder);

      const upRes = await fetch(`https://api.cloudinary.com/v1_1/${signData.cloudName}/image/upload`, {
        method: 'POST',
        body: fd,
      });
      const upData = await upRes.json();
      if (!upData.secure_url) throw new Error('Upload failed');

      const newAvatar = { url: upData.secure_url, publicId: upData.public_id, name: file.name };
      setAvatars(prev => [newAvatar, ...prev]);
      setSelectedAvatar(upData.secure_url);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setUploadingAvatar(false);
    }
  }, []);

  const handleDeleteAvatar = useCallback(async (publicId: string) => {
    try {
      await fetch(`/api/preplarge/avatars?publicId=${encodeURIComponent(publicId)}`, { method: 'DELETE' });
      setAvatars(prev => prev.filter(a => a.publicId !== publicId));
      if (avatars.find(a => a.publicId === publicId)?.url === selectedAvatar) {
        const remaining = avatars.filter(a => a.publicId !== publicId);
        setSelectedAvatar(remaining[0]?.url || '');
      }
    } catch {}
  }, [avatars, selectedAvatar]);

  const handleRegisterAvatar = useCallback(async (avatar: AvatarItem) => {
    setRegisteringAvatar(avatar.publicId);
    try {
      const res = await fetch('/api/preplarge/avatars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'register', publicId: avatar.publicId, imageUrl: avatar.url, name: avatar.name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Registration failed');

      setAvatars(prev => prev.map(a => a.publicId === avatar.publicId
        ? { ...a, heygen: { status: data.status, groupId: data.groupId, avatarId: data.avatarId, lookId: data.lookId } }
        : a
      ));

      if (data.status === 'processing') {
        pollRegistration(avatar.publicId);
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setRegisteringAvatar('');
    }
  }, []);

  const pollRegistration = useCallback(async (publicId: string) => {
    const poll = async () => {
      try {
        const res = await fetch('/api/preplarge/avatars', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ action: 'poll', publicId }),
        });
        const data = await res.json();

        setAvatars(prev => prev.map(a => a.publicId === publicId
          ? { ...a, heygen: { status: data.status, groupId: data.groupId, avatarId: data.avatarId, lookId: data.lookId, error: data.error } }
          : a
        ));

        if (data.status === 'processing' || data.status === 'pending') {
          setTimeout(poll, 5000);
        }
      } catch {
        setTimeout(poll, 8000);
      }
    };
    setTimeout(poll, 5000);
  }, []);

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
          avatarUrl: useAvatar ? selectedAvatar : undefined,
          ttsProvider,
          ttsModel, enhanceVoice: ttsProvider === 'elevenlabs' && ttsModel === 'eleven_v3' && enhanceVoice, subtitles, useLibrary,
          voiceGender,
          voiceId: selectedVoice || undefined,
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
  }, [prompt, format, duration, language, useAvatar, selectedAvatar, ttsProvider, voiceGender, selectedVoice, ttsModel, enhanceVoice, subtitles, useLibrary]);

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
          avatarUrl: useAvatar ? selectedAvatar : undefined,
          ttsProvider,
          ttsModel, enhanceVoice: ttsProvider === 'elevenlabs' && ttsModel === 'eleven_v3' && enhanceVoice, subtitles, useLibrary,
          voiceGender,
          voiceId: selectedVoice || undefined,
        }),
      });

      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Generation failed');

      setJobStatus({ id: data.id, status: data.status, progress: data.progress ?? 0, steps: data.steps ?? [] });
      setStep('generating');
      pollJob(data.id);
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [estimate, format, language, useAvatar, selectedAvatar, ttsProvider, voiceGender, selectedVoice, ttsModel, enhanceVoice, subtitles, useLibrary]);

  // ── Poll job ───────────────────────────────────────────────────────────────

  const pollJob = useCallback(async (jobId: string) => {
    if (pollTimer.current) clearTimeout(pollTimer.current);
    const generation = ++pollGeneration.current;
    let failures = 0;
    const started = Date.now();
    const poll = async () => {
      if (generation !== pollGeneration.current) return;
      try {
        const res = await fetch(`/api/preplarge/generate-smart-video?job_id=${jobId}`, { signal: AbortSignal.timeout(15000) });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || 'Durum alınamadı');
        if (generation !== pollGeneration.current) return;
        failures = 0;
        setJobStatus(data);

        if (data.status === 'completed' || data.status === 'completed_no_render') {
          setStep('preview');
          return;
        }
        if (data.status === 'failed') {
          setError(data.error || 'Generation failed');
          setStep('preview');
          return;
        }

        if (Date.now() - started > 15 * 60 * 1000) {
          setError('İşlem uzun sürüyor. Durumu tekrar kontrol edebilirsiniz.');
          return;
        }
        pollTimer.current = setTimeout(poll, 2000);
      } catch (error) {
        if (generation !== pollGeneration.current) return;
        failures++;
        if (failures >= 5) {
          setError(error instanceof Error ? error.message : 'Bağlantı hatası');
          return;
        }
        pollTimer.current = setTimeout(poll, 3000);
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

              {/* Voice Gender */}
              <div>
                <label style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 4, display: 'block' }}>Ses Cinsiyeti</label>
                <div style={{ display: 'flex', gap: 8 }}>
                  {([['female', 'Kadın'], ['male', 'Erkek']] as const).map(([g, label]) => (
                    <button
                      key={g}
                      onClick={() => { setVoiceGender(g); setSelectedVoice(''); }}
                      className={voiceGender === g ? 's-btn-primary' : 's-btn-ghost'}
                      style={{ flex: 1, fontSize: 12, padding: '8px 0' }}
                    >
                      {label}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {ttsProvider === 'elevenlabs' && <div style={{ marginTop: 16 }}>
              <label>Konuşma modeli <select value={ttsModel} onChange={e => setTtsModel(e.target.value as typeof ttsModel)}>
                <option value="eleven_v3">Eleven v3 — ifadeli anlatım</option>
                <option value="eleven_multilingual_v2">Multilingual v2 — dengeli anlatım</option>
              </select></label>
              {ttsModel === 'eleven_v3' && <label style={{ display: 'block', marginTop: 10 }}><input type="checkbox" checked={enhanceVoice} onChange={e => setEnhanceVoice(e.target.checked)} /> AI ile anlatımı iyileştir (Enhance)</label>}
              <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>Seçmeden önce örnekleri dinleyin. Dil doğrulaması veya dil etiketi bulunan hesap sesleri gösterilir. Doğal aksan için örneği dinleyerek karar verin.</p>
              {voiceError && <p role="alert" style={{ color: '#ff9500', fontSize: 12 }}>{voiceError}</p>}
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(210px, 1fr))', gap: 10, maxHeight: 320, overflowY: 'auto' }}>
                {voices.filter(v => !v.id.startsWith('google:') && (v.gender === voiceGender || v.gender === 'unknown')).map(v => <div key={v.id} style={{ padding: 12, border: `1px solid ${selectedVoice === v.id ? 'var(--accent)' : 'var(--border)'}`, borderRadius: 8 }}>
                  <strong>{v.name}</strong><div style={{ fontSize: 11, margin: '6px 0' }}>{v.accent} · {v.languageEvidence}</div>
                  <div style={{ display: 'flex', gap: 8 }}>
                    <button className="s-btn-ghost" onClick={() => handleVoicePreview(v.id, v.previewUrl)}>{previewingVoice === v.id ? 'Durdur' : v.previewUrl ? 'Örneği dinle' : 'Örnek üret (kredi kullanır)'}</button>
                    <button className={selectedVoice === v.id ? 's-btn-primary' : 's-btn-ghost'} onClick={() => setSelectedVoice(v.id)}>{selectedVoice === v.id ? 'Seçildi' : 'Seç'}</button>
                  </div>
                </div>)}
              </div>
              {!voices.some(v => !v.id.startsWith('google:') && (v.gender === voiceGender || v.gender === 'unknown')) && <p style={{ fontSize: 12 }}>Bu dil/cinsiyet için ses bulunamadı. ElevenLabs hesabınıza uygun bir ses ekleyin veya cinsiyet seçimini değiştirin.</p>}
            </div>}
            {ttsProvider === 'google-tts' && <select aria-label="Google sesi" value={selectedVoice} onChange={e => setSelectedVoice(e.target.value)}>
              <option value="">Varsayılan ses</option>
              {voices.filter(v => v.id.startsWith('google:') && v.gender === voiceGender).map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
            </select>}
            <div style={{ marginTop: 20 }}>
              <label><input type="checkbox" checked={subtitles} onChange={e => setSubtitles(e.target.checked)} /> Profesyonel altyazı ekle</label>
              {subtitles && <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>Beyaz, okunaklı altyazılar videoya eklenir. Metin, sahne seslendirmesinden aynen alınır; üretmeden önce yazımı ve özel isimleri kontrol edin. Ses hizalaması ElevenLabs kredisi kullanır.</p>}
            </div>
            <div style={{ marginTop: 20 }}>
              <label><input type="checkbox" checked={useLibrary} onChange={e => setUseLibrary(e.target.checked)} /> Önce kendi video kütüphanemi kullan</label>
              {libraryError && <p role="alert">{libraryError}</p>}
              {useLibrary && <StockLibrary items={libraryVideos} onChange={setLibraryVideos} />}
            </div>

            {/* Avatar toggle */}
            <div style={{ marginTop: 16, display: 'flex', alignItems: 'center', gap: 12, padding: 12, borderRadius: 8, background: 'var(--bg-alt)' }}>
              <label style={{ display: 'flex', alignItems: 'center', gap: 8, cursor: 'pointer', flex: 1 }}>
                <input
                  type="checkbox"
                  checked={useAvatar}
                  onChange={e => {
                    const on = e.target.checked;
                    setUseAvatar(on);
                    if (on) { setVoiceGender('female'); setTtsProvider('elevenlabs'); }
                  }}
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

            {/* Avatar picker (shown when avatar mode is on) */}
            {useAvatar && (
              <div style={{ marginTop: 12, padding: 16, borderRadius: 8, background: 'var(--bg-alt)', border: '1px solid var(--border)' }}>
                <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                  <span style={{ fontSize: 13, fontWeight: 600 }}>Avatar Seç</span>
                  <button
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={uploadingAvatar}
                    className="s-btn-ghost"
                    style={{ fontSize: 11, padding: '4px 12px' }}
                  >
                    {uploadingAvatar ? 'Yükleniyor...' : '+ Yeni Yükle'}
                  </button>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    style={{ display: 'none' }}
                    onChange={e => {
                      const f = e.target.files?.[0];
                      if (f) handleAvatarUpload(f);
                      e.target.value = '';
                    }}
                  />
                </div>

                {avatarLoading ? (
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'center', padding: 16 }}>Yükleniyor...</div>
                ) : avatars.length === 0 ? (
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'center', padding: 16 }}>
                    Henüz avatar yok. Fotoğraf yükleyin.
                  </div>
                ) : (
                  <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                    {avatars.map(a => {
                      const isSelected = selectedAvatar === a.url;
                      const hStatus = a.heygen?.status;
                      const isRegistered = hStatus === 'completed';
                      const isRegistering = hStatus === 'processing' || hStatus === 'pending';

                      return (
                        <div key={a.publicId} style={{ display: 'flex', flexDirection: 'column', alignItems: 'center', gap: 4 }}>
                          <div
                            onClick={() => setSelectedAvatar(a.url)}
                            style={{
                              position: 'relative', cursor: 'pointer', borderRadius: 8, overflow: 'hidden',
                              border: isSelected ? '2px solid var(--accent)' : '2px solid transparent',
                              width: 72, height: 72,
                            }}
                          >
                            <img src={a.url} alt={a.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                            {isSelected && (
                              <div style={{
                                position: 'absolute', top: 2, right: 2, width: 18, height: 18, borderRadius: '50%',
                                background: 'var(--accent)', color: '#fff', fontSize: 11, display: 'flex',
                                alignItems: 'center', justifyContent: 'center',
                              }}>✓</div>
                            )}
                            {isRegistered && (
                              <div style={{
                                position: 'absolute', top: 2, left: 2, width: 18, height: 18, borderRadius: '50%',
                                background: '#34c759', color: '#fff', fontSize: 9, display: 'flex',
                                alignItems: 'center', justifyContent: 'center',
                              }} title="HeyGen Avatar III registered">III</div>
                            )}
                            {isRegistering && (
                              <div style={{
                                position: 'absolute', top: 2, left: 2, width: 18, height: 18, borderRadius: '50%',
                                background: '#ff9500', color: '#fff', fontSize: 9, display: 'flex',
                                alignItems: 'center', justifyContent: 'center',
                              }} title="HeyGen processing...">⏳</div>
                            )}
                            <button
                              onClick={e => { e.stopPropagation(); handleDeleteAvatar(a.publicId); }}
                              style={{
                                position: 'absolute', bottom: 2, right: 2, width: 18, height: 18, borderRadius: '50%',
                                background: 'rgba(0,0,0,0.6)', color: '#fff', fontSize: 10, border: 'none',
                                cursor: 'pointer', display: 'flex', alignItems: 'center', justifyContent: 'center',
                              }}
                            >✕</button>
                          </div>

                          {/* Register button */}
                          {!isRegistered && !isRegistering && (
                            <button
                              onClick={e => { e.stopPropagation(); handleRegisterAvatar(a); }}
                              disabled={registeringAvatar === a.publicId}
                              className="s-btn-ghost"
                              style={{ fontSize: 9, padding: '2px 6px', whiteSpace: 'nowrap' }}
                            >
                              {registeringAvatar === a.publicId ? '...' : 'HeyGen Kayıt'}
                            </button>
                          )}
                          {isRegistering && (
                            <span style={{ fontSize: 9, color: '#ff9500' }}>İşleniyor...</span>
                          )}
                          {isRegistered && (
                            <span style={{ fontSize: 9, color: '#34c759' }}>Avatar III ✓</span>
                          )}
                          {hStatus === 'failed' && (
                            <button
                              onClick={e => { e.stopPropagation(); handleRegisterAvatar(a); }}
                              className="s-btn-ghost"
                              style={{ fontSize: 9, padding: '2px 6px', color: '#ff3b30' }}
                              title={a.heygen?.error || 'Failed'}
                            >
                              Tekrar Dene
                            </button>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}

                {!selectedAvatar && useAvatar && avatars.length > 0 && (
                  <div style={{ fontSize: 11, color: '#ff9500', marginTop: 8 }}>Lütfen bir avatar seçin.</div>
                )}

                {/* Info about Avatar III registration */}
                {useAvatar && avatars.length > 0 && (
                  <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8, padding: '8px 12px', borderRadius: 6, background: 'var(--bg)' }}>
                    💡 <strong>HeyGen Kayıt</strong>: Fotoğrafı bir kez HeyGen&apos;e kaydedin, Avatar III ile daha iyi dudak senkronu ve doğal hareket elde edin. Kayıt 1-3 dakika sürer.
                    {avatars.some(a => !a.heygen || a.heygen.status !== 'completed') && ' Kaydedilmemiş fotoğraflar yedek olarak "Talking Photo" modunda çalışır.'}
                  </div>
                )}
              </div>
            )}

            {/* Generate button */}
            <button
              onClick={handleEstimate}
              disabled={loading || !prompt.trim() || (useAvatar && !selectedAvatar) || (ttsProvider === 'elevenlabs' && !selectedVoice)}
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

              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 12 }}>
                {[
                  { label: 'Stok Medya', value: estimate.costEstimate.stockCost, items: estimate.costEstimate.breakdown.stock },
                  { label: 'TTS Seslendirme', value: estimate.costEstimate.ttsCost, items: estimate.costEstimate.breakdown.narrationChars },
                  { label: 'Avatar', value: estimate.costEstimate.avatarCost, items: estimate.costEstimate.breakdown.avatar },
                ].map(item => (
                  <div key={item.label} style={{ padding: 12, borderRadius: 8, background: 'var(--bg-alt)', textAlign: 'center' }}>
                    <div style={{ fontSize: 18, fontWeight: 700 }}>${item.value.toFixed(3)}</div>
                    <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 4 }}>{item.label}</div>
                    <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>({item.items} adet)</div>
                  </div>
                ))}
              </div>
            </div>

            <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>Süre ve maliyet tahminidir. Enhance ve altyazı hizalama kullanımı bu temel tahmine dahil değildir. Son süre, üretilen seslendirmeye göre belirlenir. Stok video ve avatar desteklenir.</p>

            {/* Scene plan editor */}
            <div className="s-card" style={{ padding: 20, marginBottom: 16 }}>
              <h3 style={{ fontSize: 14, fontWeight: 700, marginBottom: 12 }}>
                Sahne Planı ({estimate.scenePlan.scenes.length} sahne, {estimate.scenePlan.totalDuration}sn)
              </h3>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 0 }}>
                {estimate.scenePlan.scenes.map((scene, i) => {
                  const typeInfo = SCENE_TYPE_LABELS[scene.type] || SCENE_TYPE_LABELS.stock;
                  return (
                    <div key={scene.id || i}>
                    <div
                      style={{
                        padding: 12, borderRadius: 8, background: 'var(--bg-alt)',
                        border: '1px solid var(--border)',
                      }}
                    >
                      {/* Row 1: Type toggle + label + reorder + delete */}
                      <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: 6 }}>
                        <span style={{ fontSize: 16 }}>{typeInfo.emoji}</span>

                        {/* Type toggle: stock ↔ avatar */}
                        {useAvatar && (
                          <button
                            onClick={() => {
                              const newScenes = [...estimate.scenePlan.scenes];
                              newScenes[i] = {
                                ...newScenes[i],
                                type: scene.type === 'avatar' ? 'stock' : 'avatar',
                              };
                              setEstimate({
                                ...estimate,
                                scenePlan: { ...estimate.scenePlan, scenes: newScenes },
                              });
                            }}
                            className="s-btn-ghost"
                            style={{ fontSize: 10, padding: '2px 8px' }}
                          >
                            {scene.type === 'avatar' ? '→ Stok' : '→ Avatar'}
                          </button>
                        )}

                        <span style={{
                          fontSize: 10, padding: '2px 8px', borderRadius: 12,
                          background: scene.type === 'stock'
                            ? 'rgba(52,199,89,0.12)' : 'rgba(255,149,0,0.12)',
                          color: scene.type === 'stock'
                            ? '#34c759' : '#ff9500',
                        }}>
                          {typeInfo.label}
                        </span>

                        <div style={{ flex: 1 }} />

                        {/* Reorder buttons */}
                        <button
                          disabled={i === 0}
                          onClick={() => {
                            const newScenes = [...estimate.scenePlan.scenes];
                            [newScenes[i - 1], newScenes[i]] = [newScenes[i], newScenes[i - 1]];
                            setEstimate({ ...estimate, scenePlan: { ...estimate.scenePlan, scenes: newScenes } });
                          }}
                          className="s-btn-ghost"
                          style={{ fontSize: 10, padding: '2px 6px', opacity: i === 0 ? 0.3 : 1 }}
                        >↑</button>
                        <button
                          disabled={i === estimate.scenePlan.scenes.length - 1}
                          onClick={() => {
                            const newScenes = [...estimate.scenePlan.scenes];
                            [newScenes[i], newScenes[i + 1]] = [newScenes[i + 1], newScenes[i]];
                            setEstimate({ ...estimate, scenePlan: { ...estimate.scenePlan, scenes: newScenes } });
                          }}
                          className="s-btn-ghost"
                          style={{ fontSize: 10, padding: '2px 6px', opacity: i === estimate.scenePlan.scenes.length - 1 ? 0.3 : 1 }}
                        >↓</button>

                        {/* Delete scene */}
                        {estimate.scenePlan.scenes.length > 1 && (
                          <button
                            onClick={() => {
                              const newScenes = estimate.scenePlan.scenes.filter((_, idx) => idx !== i);
                              const totalDuration = newScenes.reduce((s, sc) => s + sc.duration, 0);
                              setEstimate({ ...estimate, scenePlan: { ...estimate.scenePlan, scenes: newScenes, totalDuration } });
                            }}
                            className="s-btn-ghost"
                            style={{ fontSize: 10, padding: '2px 6px', color: '#ff3b30' }}
                          >✕</button>
                        )}

                        <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{scene.duration}sn</span>
                      </div>

                      {/* Row 2: Editable narration */}
                      <textarea
                        value={scene.narration}
                        onChange={e => {
                          const newScenes = [...estimate.scenePlan.scenes];
                          newScenes[i] = { ...newScenes[i], narration: e.target.value };
                          setEstimate({ ...estimate, scenePlan: { ...estimate.scenePlan, scenes: newScenes } });
                        }}
                        rows={2}
                        style={{
                          width: '100%', padding: 8, fontSize: 12, borderRadius: 6,
                          background: 'var(--bg)', border: '1px solid var(--border)',
                          color: 'var(--text)', resize: 'vertical',
                        }}
                      />
                      {useLibrary && libraryVideos.length > 0 && <label style={{ display: 'block', fontSize: 12, marginTop: 8 }}>
                        {scene.type === 'avatar' ? 'Avatar başarısız olursa kullanılacak video' : 'Bu sahnenin videosu'}
                        <select value={scene.libraryAssetId || ''} style={{ display: 'block', width: '100%', marginTop: 4 }} onChange={e => {
                          const scenes = [...estimate.scenePlan.scenes];
                          scenes[i] = { ...scene, libraryAssetId: e.target.value || undefined };
                          setEstimate({ ...estimate, scenePlan: { ...estimate.scenePlan, scenes } });
                        }}>
                          <option value="">Harici stok ara</option>
                          {libraryVideos.map(video => <option key={video.id} value={video.id}>{video.name}</option>)}
                        </select>
                        {scene.libraryAssetId && <video src={libraryVideos.find(v => v.id === scene.libraryAssetId)?.url} controls preload="none" style={{ maxHeight: 140, maxWidth: '100%', marginTop: 8 }} />}
                      </label>}
                      <label style={{ display: 'block', fontSize: 11, color: 'var(--text-muted)', marginTop: 8 }}>
                        Stok arama terimleri (İngilizce, virgülle ayırın)
                        <input
                          value={(scene.stockQueries || []).join(', ')}
                          onChange={e => {
                            const scenes = [...estimate.scenePlan.scenes];
                            scenes[i] = { ...scene, stockQueries: e.target.value.split(',').map(query => query.trim()) };
                            setEstimate({ ...estimate, scenePlan: { ...estimate.scenePlan, scenes } });
                          }}
                          style={{ display: 'block', width: '100%', padding: 8, marginTop: 4, background: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--border)', borderRadius: 6 }}
                        />
                      </label>
                    </div>

                    {/* Merge with next scene button */}
                    {i < estimate.scenePlan.scenes.length - 1 && (
                      <div style={{ display: 'flex', justifyContent: 'center', padding: '4px 0' }}>
                        <button
                          onClick={() => {
                            const newScenes = [...estimate.scenePlan.scenes];
                            const current = newScenes[i];
                            const next = newScenes[i + 1];
                            const merged: SceneV2 = {
                              ...current,
                              duration: current.duration + next.duration,
                              narration: [current.narration, next.narration].filter(Boolean).join(' '),
                              stockQueries: [...(current.stockQueries || []), ...(next.stockQueries || [])],
                              description: [current.description, next.description].filter(Boolean).join(' '),
                              visualDescription: current.visualDescription || next.visualDescription,
                            };
                            newScenes.splice(i, 2, merged);
                            const totalDuration = newScenes.reduce((s, sc) => s + sc.duration, 0);
                            setEstimate({ ...estimate, scenePlan: { ...estimate.scenePlan, scenes: newScenes, totalDuration } });
                          }}
                          className="s-btn-ghost"
                          style={{ fontSize: 10, padding: '2px 12px', color: 'var(--text-muted)' }}
                          title="Bu sahneyi bir sonrakiyle birleştir"
                        >
                          ⊕ Birleştir
                        </button>
                      </div>
                    )}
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

            {error && <button className="s-btn-ghost" onClick={() => { setError(''); pollJob(jobStatus.id); }}>Durumu tekrar kontrol et</button>}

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
              {(jobStatus.steps || []).map((s, i) => (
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
              {jobStatus.status === 'failed' ? `Hata: ${jobStatus.error}` : `%${jobStatus.progress ?? 0} tamamlandı`}
            </div>
          </div>
        )}

        {/* ── Step: Preview ───────────────────────────────────────────── */}
        {step === 'preview' && jobStatus && (
          <div className="s-card" style={{ padding: 24, textAlign: 'center' }}>
            {jobStatus.videoUrl ? (
              <>
                <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}>Video Hazır!</h3>
                {jobStatus.steps.filter(s => s.step === 'generate_avatar' && s.detail?.includes('stok kullanıldı')).map((s, i) => (
                  <p key={i} style={{ fontSize: 12, color: 'var(--text-muted)' }}>{s.detail}</p>
                ))}
                <video
                  src={jobStatus.videoUrl}
                  controls
                  style={{ maxWidth: '100%', maxHeight: 500, borderRadius: 12 }}
                />
                <div style={{ display: 'flex', gap: 12, justifyContent: 'center', marginTop: 20 }}>
                  <button
                    onClick={async () => {
                      try {
                        const res = await fetch(jobStatus.videoUrl!);
                        const blob = await res.blob();
                        const url = URL.createObjectURL(blob);
                        const a = document.createElement('a');
                        a.href = url;
                        a.download = `smart-video-${Date.now()}.mp4`;
                        document.body.appendChild(a);
                        a.click();
                        document.body.removeChild(a);
                        URL.revokeObjectURL(url);
                      } catch { window.open(jobStatus.videoUrl!, '_blank'); }
                    }}
                    className="s-btn-ghost"
                    style={{ padding: '12px 24px' }}
                  >
                    Videoyu İndir
                  </button>
                  <button
                    onClick={() => { setStep('input'); setEstimate(null); setJobStatus(null); }}
                    className="s-btn-primary"
                    style={{ padding: '12px 24px' }}
                  >
                    + Yeni Video
                  </button>
                </div>
              </>
            ) : (
              <>
                <h3 style={{ fontSize: 16, fontWeight: 700, marginBottom: 16, color: '#ff3b30' }}>Video Oluşturulamadı</h3>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', padding: '16px 0' }}>
                  {jobStatus.error || 'Sahneler işlenirken bir hata oluştu. Tekrar deneyin.'}
                </div>
                {(jobStatus.steps || []).some(s => s.status === 'failed') && (
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 16 }}>
                    {(jobStatus.steps || []).filter(s => s.status === 'failed').map((s, i) => (
                      <div key={i}>{formatStepName(s.step)}: {s.detail}</div>
                    ))}
                  </div>
                )}
                <button
                  onClick={() => { setStep('estimate'); setJobStatus(null); setError(''); }}
                  className="s-btn-primary"
                  style={{ padding: '12px 32px' }}
                >
                  Tekrar Dene
                </button>
              </>
            )}
          </div>
        )}
      </div>
    </>
  );
}

function formatStepName(step: string): string {
  const names: Record<string, string> = {
    resolve_assets: 'Stok medya aranıyor',
    generate_tts: 'Seslendirme ve zamanlama hazırlanıyor',
    enhance_voice: 'Doğal anlatım hazırlanıyor',
    generate_avatar: 'Avatar videoları oluşturuluyor',
    render: 'Video oluşturuluyor',
    compose: 'Video birleştiriliyor',
    upload: 'Yükleniyor',
  };
  return names[step] || step;
}
