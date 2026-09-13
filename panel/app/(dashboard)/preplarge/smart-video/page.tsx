'use client';
import React, { useState, useCallback, useEffect, useRef } from 'react';
import { useTranslation } from '@/lib/i18n';
import { estimateSmartCost } from '@/lib/pipeline/smart-video-plan';
import StockLibrary from '@/components/smart-video/StockLibrary';
import type { LibraryVideo } from '@/lib/pipeline/smart-video-library';
import TopBar from '@/components/TopBar';

// ── Types ────────────────────────────────────────────────────────────────────

interface VoiceOption {
  id: string;
  name: string;
  gender: 'male' | 'female' | 'unknown';
  accent: string;
  description: string;
  previewUrl?: string;
  languageEvidence?: string;
}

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

interface AvatarItem {
  url: string;
  publicId: string;
  name: string;
  heygen?: { status: string; groupId?: string | null; avatarId?: string | null; lookId?: string | null; error?: string | null } | null;
}

type VideoFormat = '9:16' | '16:9';
type Step = 'input' | 'estimate' | 'generating' | 'preview';

const TEMPLATES = [
  { key: 'warehouse', label: 'Depo Tanitim', prompt: 'PrepLarge deposunun profesyonel tanitim videosu. Genis depo alani, duzenli raflar, hizli operasyon sureci.' },
  { key: 'product', label: 'Urun Hazirlama', prompt: 'Urun hazirlama surecini gosteren video. Kalite kontrolu, paketleme, etiketleme adim adim.' },
  { key: 'shipping', label: 'Hizli Kargo', prompt: 'PrepLarge hizli kargo avantaji. ABD ici 2-5 gunde teslimat, mutlu musteri deneyimi.' },
];

const SV_SETTINGS_KEYS = ['sv_format', 'sv_duration', 'sv_language', 'sv_voiceGender', 'sv_ttsProvider', 'sv_ttsModel', 'sv_enhanceVoice', 'sv_subtitles', 'sv_useLibrary', 'sv_useAvatar', 'sv_selectedVoice'] as const;

const css = {
  page: { maxWidth: 720, margin: '0 auto', padding: '24px 16px' } as React.CSSProperties,
  card: { padding: 20, marginBottom: 16 } as React.CSSProperties,
  label: { fontSize: 12, color: 'var(--text-muted)', marginBottom: 4, display: 'block', fontWeight: 500 } as React.CSSProperties,
  select: { width: '100%', padding: '8px 10px', fontSize: 13, borderRadius: 6, background: 'var(--bg-alt)', border: '1px solid var(--border)', color: 'var(--text)' } as React.CSSProperties,
  input: { width: '100%', padding: '8px 10px', fontSize: 13, borderRadius: 6, background: 'var(--bg-alt)', border: '1px solid var(--border)', color: 'var(--text)' } as React.CSSProperties,
  row: { display: 'flex', gap: 12, alignItems: 'end' } as React.CSSProperties,
  hint: { fontSize: 11, color: 'var(--text-muted)', marginTop: 4 } as React.CSSProperties,
  divider: { border: 'none', borderTop: '1px solid var(--border)', margin: '16px 0' } as React.CSSProperties,
};

// ── Page ─────────────────────────────────────────────────────────────────────

export default function SmartVideoPage() {
  const { tx } = useTranslation();
  const [settingsLoaded, setSettingsLoaded] = useState(false);
  const [savingSettings, setSavingSettings] = useState(false);
  const [settingsSaved, setSettingsSaved] = useState(false);

  // Core settings
  const [prompt, setPrompt] = useState('');
  const [format, setFormat] = useState<VideoFormat>('9:16');
  const [duration, setDuration] = useState(30);
  const [language, setLanguage] = useState('tr');
  const [voiceGender, setVoiceGender] = useState<'male' | 'female'>('male');
  const [selectedVoice, setSelectedVoice] = useState('');
  const [voices, setVoices] = useState<VoiceOption[]>([]);
  const [voiceError, setVoiceError] = useState('');
  const [useAvatar, setUseAvatar] = useState(false);

  // Advanced (hidden by default)
  const [ttsProvider, setTtsProvider] = useState('elevenlabs');
  const [ttsModel, setTtsModel] = useState<'eleven_v3' | 'eleven_multilingual_v2'>('eleven_v3');
  const [enhanceVoice, setEnhanceVoice] = useState(true);
  const [subtitles, setSubtitles] = useState(false);
  const [useLibrary, setUseLibrary] = useState(true);
  const [libraryVideos, setLibraryVideos] = useState<LibraryVideo[]>([]);
  const [libraryError, setLibraryError] = useState('');

  // Avatar
  const [avatars, setAvatars] = useState<AvatarItem[]>([]);
  const [avatarError, setAvatarError] = useState('');
  const [selectedAvatar, setSelectedAvatar] = useState('');
  const [avatarLoading, setAvatarLoading] = useState(false);
  const [uploadingAvatar, setUploadingAvatar] = useState(false);
  const [avatarIdInput, setAvatarIdInput] = useState('');
  const [savingAvatarId, setSavingAvatarId] = useState(false);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  // Voice preview
  const [previewingVoice, setPreviewingVoice] = useState('');
  const previewAudioRef = useRef<HTMLAudioElement | null>(null);

  // Pipeline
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

  // ── Load saved settings on mount ──────────────────────────────────────────

  useEffect(() => {
    fetch('/api/settings')
      .then(r => r.json())
      .then(s => {
        if (s.sv_format) setFormat(s.sv_format as VideoFormat);
        if (s.sv_duration) setDuration(Number(s.sv_duration));
        if (s.sv_language) setLanguage(s.sv_language);
        if (s.sv_voiceGender) setVoiceGender(s.sv_voiceGender as 'male' | 'female');
        if (s.sv_ttsProvider) setTtsProvider(s.sv_ttsProvider);
        if (s.sv_ttsModel) setTtsModel(s.sv_ttsModel as 'eleven_v3' | 'eleven_multilingual_v2');
        if (s.sv_enhanceVoice !== undefined) setEnhanceVoice(s.sv_enhanceVoice === 'true');
        if (s.sv_subtitles !== undefined) setSubtitles(s.sv_subtitles === 'true');
        if (s.sv_useLibrary !== undefined) setUseLibrary(s.sv_useLibrary === 'true');
        if (s.sv_useAvatar !== undefined) setUseAvatar(s.sv_useAvatar === 'true');
        if (s.sv_selectedVoice) setSelectedVoice(s.sv_selectedVoice);
        setSettingsLoaded(true);
      })
      .catch(() => setSettingsLoaded(true));
  }, []);

  // ── Save settings ────────────────────────────────────────────────────────

  const handleSaveSettings = useCallback(async () => {
    setSavingSettings(true);
    setSettingsSaved(false);
    try {
      await fetch('/api/settings', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          sv_format: format,
          sv_duration: String(duration),
          sv_language: language,
          sv_voiceGender: voiceGender,
          sv_ttsProvider: ttsProvider,
          sv_ttsModel: ttsModel,
          sv_enhanceVoice: String(enhanceVoice),
          sv_subtitles: String(subtitles),
          sv_useLibrary: String(useLibrary),
          sv_useAvatar: String(useAvatar),
          sv_selectedVoice: selectedVoice,
        }),
      });
      setSettingsSaved(true);
      setTimeout(() => setSettingsSaved(false), 2000);
    } catch {}
    finally { setSavingSettings(false); }
  }, [format, duration, language, voiceGender, ttsProvider, ttsModel, enhanceVoice, subtitles, useLibrary, useAvatar, selectedVoice]);

  // ── Data loading ──────────────────────────────────────────────────────────

  useEffect(() => {
    if (!settingsLoaded) return;
    let active = true;
    setVoices([]);
    fetch(`/api/preplarge/voice-preview?language=${language}&model=${ttsModel}`)
      .then(r => r.json())
      .then(d => { if (active) { setVoices(d.voices || []); setVoiceError(d.error || ''); } })
      .catch(() => { if (active) { setVoices([]); setVoiceError('Ses listesi alinamadi'); } });
    return () => { active = false; };
  }, [settingsLoaded, ttsProvider, language, ttsModel]);

  useEffect(() => {
    fetch('/api/preplarge/smart-video-library').then(async r => {
      const d = await r.json();
      if (!r.ok) throw new Error(d.error || 'Kutuphane yuklenemedi');
      setLibraryVideos(d.items || []);
    }).catch(e => setLibraryError(e.message));
  }, []);

  useEffect(() => () => { previewAudioRef.current?.pause(); }, []);

  // Always load avatars on mount
  const avatarsFetched = useRef(false);
  useEffect(() => {
    if (!settingsLoaded || avatarsFetched.current) return;
    avatarsFetched.current = true;
    setAvatarLoading(true);
    setAvatarError('');
    fetch('/api/preplarge/avatars')
      .then(r => r.json())
      .then(d => {
        setAvatars(d.items || []);
        if (d.error) setAvatarError(d.error);
        if (d.items?.length && !selectedAvatar) setSelectedAvatar(d.items[0].url);
      })
      .catch(e => setAvatarError(e.message || 'Avatar listesi alinamadi'))
      .finally(() => setAvatarLoading(false));
  }, [settingsLoaded]);

  // ── Handlers ──────────────────────────────────────────────────────────────

  const handleVoicePreview = useCallback(async (voiceId: string, previewUrl?: string) => {
    if (previewAudioRef.current) { previewAudioRef.current.pause(); previewAudioRef.current = null; }
    if (previewingVoice === voiceId) { setPreviewingVoice(''); return; }
    setPreviewingVoice(voiceId);
    const audio = new Audio(previewUrl || `/api/preplarge/voice-preview?voice_id=${encodeURIComponent(voiceId)}&language=${language}&model=${ttsModel}`);
    previewAudioRef.current = audio;
    audio.onended = () => setPreviewingVoice('');
    audio.onerror = () => { setPreviewingVoice(''); setVoiceError('Ses ornegi oynatilamadi'); };
    audio.play().catch(() => setPreviewingVoice(''));
  }, [previewingVoice, language, ttsModel]);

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
      const upRes = await fetch(`https://api.cloudinary.com/v1_1/${signData.cloudName}/image/upload`, { method: 'POST', body: fd });
      const upData = await upRes.json();
      if (!upData.secure_url) throw new Error('Upload failed');
      const newAvatar: AvatarItem = { url: upData.secure_url, publicId: upData.public_id, name: file.name };
      setAvatars(prev => [newAvatar, ...prev]);
      setSelectedAvatar(upData.secure_url);
      setAvatarIdInput('');
    } catch (e: any) { setError(e.message); }
    finally { setUploadingAvatar(false); }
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

  const handleSaveAvatarId = useCallback(async (avatar: AvatarItem, avatarId: string) => {
    if (!avatarId.trim()) return;
    setSavingAvatarId(true);
    try {
      const res = await fetch('/api/preplarge/avatars', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action: 'save_avatar_id', publicId: avatar.publicId, imageUrl: avatar.url, avatarId: avatarId.trim(), name: avatar.name }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Save failed');
      setAvatars(prev => prev.map(a => a.publicId === avatar.publicId
        ? { ...a, heygen: { status: 'completed', avatarId: avatarId.trim() } }
        : a
      ));
      setAvatarIdInput('');
    } catch (e: any) { setError(e.message); }
    finally { setSavingAvatarId(false); }
  }, []);

  const handleEstimate = useCallback(async () => {
    if (!prompt.trim()) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/preplarge/generate-smart-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'estimate', prompt, format, duration, language, useAvatar,
          avatarUrl: useAvatar ? selectedAvatar : undefined,
          ttsProvider, ttsModel,
          enhanceVoice: ttsProvider === 'elevenlabs' && ttsModel === 'eleven_v3' && enhanceVoice,
          subtitles, useLibrary, voiceGender,
          voiceId: selectedVoice || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Estimation failed');
      setEstimate(data);
      setStep('estimate');
    } catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  }, [prompt, format, duration, language, useAvatar, selectedAvatar, ttsProvider, voiceGender, selectedVoice, ttsModel, enhanceVoice, subtitles, useLibrary]);

  const handleGenerate = useCallback(async () => {
    if (!estimate) return;
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/preplarge/generate-smart-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          action: 'generate', scenes: estimate.scenePlan.scenes, format, language, useAvatar,
          avatarUrl: useAvatar ? selectedAvatar : undefined,
          ttsProvider, ttsModel,
          enhanceVoice: ttsProvider === 'elevenlabs' && ttsModel === 'eleven_v3' && enhanceVoice,
          subtitles, useLibrary, voiceGender,
          voiceId: selectedVoice || undefined,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Generation failed');
      setJobStatus({ id: data.id, status: data.status, progress: data.progress ?? 0, steps: data.steps ?? [] });
      setStep('generating');
      pollJob(data.id);
    } catch (e: any) { setError(e.message); }
    finally { setLoading(false); }
  }, [estimate, format, language, useAvatar, selectedAvatar, ttsProvider, voiceGender, selectedVoice, ttsModel, enhanceVoice, subtitles, useLibrary]);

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
        if (!res.ok) throw new Error(data.error || 'Durum alinamadi');
        if (generation !== pollGeneration.current) return;
        failures = 0;
        setJobStatus(data);
        if (data.status === 'completed' || data.status === 'completed_no_render') { setStep('preview'); return; }
        if (data.status === 'failed') { setError(data.error || 'Generation failed'); setStep('preview'); return; }
        if (Date.now() - started > 15 * 60 * 1000) { setError('Islem uzun suruyor.'); return; }
        pollTimer.current = setTimeout(poll, 2000);
      } catch (err) {
        if (generation !== pollGeneration.current) return;
        if (++failures >= 5) { setError(err instanceof Error ? err.message : 'Baglanti hatasi'); return; }
        pollTimer.current = setTimeout(poll, 3000);
      }
    };
    poll();
  }, []);

  // ── Computed ──────────────────────────────────────────────────────────────

  const filteredVoices = voices.filter(v => v.gender === voiceGender || v.gender === 'unknown');
  const selectedAvatarItem = avatars.find(a => a.url === selectedAvatar);
  const avatarHasId = selectedAvatarItem?.heygen?.status === 'completed';
  const canGenerate = prompt.trim() && (!useAvatar || selectedAvatar) && (ttsProvider !== 'elevenlabs' || selectedVoice);

  if (!settingsLoaded) {
    return (
      <>
        <TopBar title="Smart Video" subtitle="AI video olusturucu" />
        <div style={{ maxWidth: 720, margin: '0 auto', padding: '60px 16px 24px', textAlign: 'center' }}>
          <div style={{ fontSize: 13, color: 'var(--text-muted)' }}>Ayarlar yukleniyor...</div>
        </div>
      </>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────

  return (
    <>
      <TopBar title="Smart Video" subtitle="AI video olusturucu" />

      <div style={css.page}>

        {error && (
          <div className="s-card" style={{ padding: 12, marginBottom: 16, background: 'rgba(255,59,48,0.06)', border: '1px solid rgba(255,59,48,0.2)' }}>
            <div style={{ color: '#ff3b30', fontSize: 13 }}>{error}</div>
          </div>
        )}

        {/* ════════════════════════ STEP: INPUT ════════════════════════ */}
        {step === 'input' && (
          <div className="s-card" style={css.card}>

            {/* Templates */}
            <div style={{ display: 'flex', gap: 6, marginBottom: 12, flexWrap: 'wrap' }}>
              {TEMPLATES.map(t => (
                <button key={t.key} onClick={() => setPrompt(t.prompt)} className="s-btn-ghost" style={{ fontSize: 12, padding: '5px 10px' }}>
                  {t.label}
                </button>
              ))}
            </div>

            {/* Prompt */}
            <textarea
              value={prompt}
              onChange={e => setPrompt(e.target.value)}
              placeholder="Videonuzda ne anlatmak istediginizi yazin..."
              rows={3}
              style={{ ...css.input, resize: 'vertical', fontSize: 14, padding: 12 }}
            />

            <hr style={css.divider} />

            {/* ── Row: Format + Duration + Language ── */}
            <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr', gap: 12 }}>
              <div>
                <label style={css.label}>Format</label>
                <div style={{ display: 'flex', gap: 4 }}>
                  {(['9:16', '16:9'] as VideoFormat[]).map(f => (
                    <button key={f} onClick={() => setFormat(f)} className={format === f ? 's-btn-primary' : 's-btn-ghost'}
                      style={{ flex: 1, fontSize: 11, padding: '6px 0' }}>
                      {f === '9:16' ? 'Dikey' : 'Yatay'}
                    </button>
                  ))}
                </div>
              </div>
              <div>
                <label style={css.label}>Sure: {duration}sn</label>
                <input type="range" min={10} max={60} step={5} value={duration} onChange={e => setDuration(Number(e.target.value))} style={{ width: '100%' }} />
              </div>
              <div>
                <label style={css.label}>Dil</label>
                <select value={language} onChange={e => setLanguage(e.target.value)} style={css.select}>
                  <option value="tr">Turkce</option>
                  <option value="en">English</option>
                  <option value="de">Deutsch</option>
                  <option value="fr">Francais</option>
                  <option value="es">Espanol</option>
                  <option value="ar">Arabic</option>
                </select>
              </div>
            </div>

            <hr style={css.divider} />

            {/* ── Voice selection (dropdown) ── */}
            <div>
              <label style={css.label}>Seslendirme</label>
              <div style={{ display: 'flex', gap: 6, marginBottom: 8 }}>
                {([['male', 'Erkek'], ['female', 'Kadin']] as const).map(([g, l]) => (
                  <button key={g} onClick={() => { setVoiceGender(g); setSelectedVoice(''); }}
                    className={voiceGender === g ? 's-btn-primary' : 's-btn-ghost'}
                    style={{ fontSize: 11, padding: '4px 12px' }}>
                    {l}
                  </button>
                ))}
              </div>
              <div style={css.row}>
                <select value={selectedVoice} onChange={e => setSelectedVoice(e.target.value)}
                  style={{ ...css.select, flex: 1 }}>
                  <option value="">Ses secin...</option>
                  {filteredVoices.map(v => (
                    <option key={v.id} value={v.id}>
                      {v.name} {v.description ? `(${v.description})` : ''} {v.accent ? `- ${v.accent}` : ''}
                    </option>
                  ))}
                </select>
                {selectedVoice && (
                  <button onClick={() => {
                    const v = voices.find(v => v.id === selectedVoice);
                    handleVoicePreview(selectedVoice, v?.previewUrl);
                  }} className="s-btn-ghost" style={{ fontSize: 11, padding: '6px 10px', whiteSpace: 'nowrap' }}>
                    {previewingVoice === selectedVoice ? 'Durdur' : 'Dinle'}
                  </button>
                )}
              </div>
              {voiceError && <div style={{ ...css.hint, color: '#ff9500' }}>{voiceError}</div>}
            </div>

            <hr style={css.divider} />

            {/* ── Avatar toggle ── */}
            <div style={{ display: 'flex', alignItems: 'center', gap: 10, padding: '10px 12px', borderRadius: 8, background: 'var(--bg-alt)' }}>
              <input type="checkbox" checked={useAvatar} onChange={e => {
                setUseAvatar(e.target.checked);
                if (e.target.checked) { setVoiceGender('female'); setTtsProvider('elevenlabs'); }
              }} style={{ width: 16, height: 16 }} />
              <div style={{ flex: 1 }}>
                <div style={{ fontSize: 13, fontWeight: 600 }}>Avatar Modu</div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>Konusan sunucu sahneleri (HeyGen)</div>
              </div>
              <span style={{ fontSize: 11, padding: '2px 8px', borderRadius: 12, background: 'var(--accent-light)', color: 'var(--accent)' }}>
                {useAvatar ? '~$0.32/video' : '~$0.03/video'}
              </span>
            </div>

            {/* Avatar picker — always visible so uploads persist across refreshes */}
            <div style={{ marginTop: 10, padding: 14, borderRadius: 8, border: '1px solid var(--border)' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 10 }}>
                <span style={{ fontSize: 13, fontWeight: 600 }}>Avatarlar</span>
                <button onClick={() => avatarInputRef.current?.click()} disabled={uploadingAvatar}
                  className="s-btn-ghost" style={{ fontSize: 11, padding: '4px 10px' }}>
                  {uploadingAvatar ? 'Yukleniyor...' : '+ Yukle'}
                </button>
                <input ref={avatarInputRef} type="file" accept="image/*" style={{ display: 'none' }}
                  onChange={e => { const f = e.target.files?.[0]; if (f) handleAvatarUpload(f); e.target.value = ''; }} />
              </div>

              {avatarError && (
                <div style={{ fontSize: 11, color: '#ff3b30', padding: '6px 0' }}>{avatarError}</div>
              )}

              {avatarLoading ? (
                <div style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'center', padding: 12 }}>Yukleniyor...</div>
              ) : avatars.length === 0 && !avatarError ? (
                <div style={{ fontSize: 12, color: 'var(--text-muted)', textAlign: 'center', padding: 12 }}>
                  Henuz avatar yok. Fotograf yukleyin.
                </div>
              ) : (
                <div style={{ display: 'flex', gap: 10, flexWrap: 'wrap' }}>
                  {avatars.map(a => {
                    const isSelected = selectedAvatar === a.url;
                    const hasId = a.heygen?.status === 'completed' && a.heygen?.avatarId;
                    return (
                      <div key={a.publicId}
                        onClick={() => { setSelectedAvatar(a.url); setAvatarIdInput(a.heygen?.avatarId || ''); }}
                        style={{
                          cursor: 'pointer', textAlign: 'center', padding: 6, borderRadius: 10,
                          border: isSelected ? '2px solid var(--accent)' : '2px solid var(--border)',
                          background: isSelected ? 'var(--accent-light)' : 'transparent',
                          transition: 'all 0.15s',
                        }}>
                        <div style={{ position: 'relative', width: 64, height: 64, borderRadius: 8, overflow: 'hidden' }}>
                          <img src={a.url} alt={a.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                          <button onClick={e => { e.stopPropagation(); handleDeleteAvatar(a.publicId); }}
                            style={{
                              position: 'absolute', bottom: 1, right: 1, width: 16, height: 16, borderRadius: '50%',
                              background: 'rgba(0,0,0,0.5)', color: '#fff', fontSize: 9, border: 'none', cursor: 'pointer',
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                            }}>x</button>
                        </div>
                        <div style={{
                          marginTop: 4, fontSize: 9, fontWeight: 600, padding: '2px 6px', borderRadius: 4,
                          background: hasId ? 'rgba(52,199,89,0.15)' : 'rgba(255,149,0,0.15)',
                          color: hasId ? '#34c759' : '#ff9500',
                        }}>
                          {hasId ? 'Avatar III' : 'ID Yok'}
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* HeyGen Avatar ID input for selected avatar */}
              {selectedAvatarItem && useAvatar && (
                <div style={{ marginTop: 12, padding: 10, borderRadius: 6, background: 'var(--bg-alt)' }}>
                  <label style={css.label}>
                    HeyGen Avatar ID
                    {avatarHasId && (
                      <span style={{ color: '#34c759', marginLeft: 6, fontWeight: 600 }}>
                        Kayitli: {selectedAvatarItem.heygen?.avatarId}
                      </span>
                    )}
                  </label>
                  <div style={css.row}>
                    <input
                      value={avatarIdInput}
                      onChange={e => setAvatarIdInput(e.target.value)}
                      placeholder={avatarHasId ? 'Yeni ID ile degistir...' : 'heygen.com\'dan aldiginiz Avatar ID'}
                      style={{ ...css.input, flex: 1, fontFamily: 'monospace', fontSize: 12 }}
                    />
                    <button onClick={() => handleSaveAvatarId(selectedAvatarItem, avatarIdInput)}
                      disabled={savingAvatarId || !avatarIdInput.trim()}
                      className="s-btn-primary"
                      style={{ fontSize: 11, padding: '6px 14px', whiteSpace: 'nowrap' }}>
                      {savingAvatarId ? '...' : 'Kaydet'}
                    </button>
                  </div>
                  <div style={css.hint}>
                    heygen.com &rarr; Photo Avatars &rarr; Create &rarr; ID&apos;yi kopyalayip buraya yapisirin.
                    {!avatarHasId && ' ID girilmezse Talking Photo modu kullanilir (daha dusuk kalite).'}
                  </div>
                </div>
              )}

              {!useAvatar && avatars.length > 0 && (
                <div style={{ ...css.hint, marginTop: 8 }}>
                  Avatar modunu acarak bu fotograflari videoda sunucu olarak kullanabilirsiniz.
                </div>
              )}
            </div>

            <hr style={css.divider} />

            {/* ── Advanced settings (collapsed) ── */}
            <details style={{ fontSize: 12 }}>
              <summary style={{ cursor: 'pointer', color: 'var(--text-muted)', fontSize: 12, userSelect: 'none' }}>
                Gelismis Ayarlar
              </summary>
              <div style={{ marginTop: 12, display: 'flex', flexDirection: 'column', gap: 10 }}>
                <div style={css.row}>
                  <div style={{ flex: 1 }}>
                    <label style={css.label}>TTS Saglayici</label>
                    <select value={ttsProvider} onChange={e => setTtsProvider(e.target.value)} style={css.select}>
                      <option value="elevenlabs">ElevenLabs</option>
                      <option value="google-tts">Google TTS</option>
                    </select>
                  </div>
                  {ttsProvider === 'elevenlabs' && (
                    <div style={{ flex: 1 }}>
                      <label style={css.label}>Model</label>
                      <select value={ttsModel} onChange={e => setTtsModel(e.target.value as typeof ttsModel)} style={css.select}>
                        <option value="eleven_v3">v3 (ifadeli)</option>
                        <option value="eleven_multilingual_v2">Multilingual v2</option>
                      </select>
                    </div>
                  )}
                </div>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <input type="checkbox" checked={enhanceVoice} onChange={e => setEnhanceVoice(e.target.checked)} />
                  AI ses iyilestirme
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <input type="checkbox" checked={subtitles} onChange={e => setSubtitles(e.target.checked)} />
                  Altyazi ekle
                </label>
                <label style={{ display: 'flex', alignItems: 'center', gap: 6, fontSize: 12 }}>
                  <input type="checkbox" checked={useLibrary} onChange={e => setUseLibrary(e.target.checked)} />
                  Kendi video kutuphanemi kullan
                </label>
                {useLibrary && (
                  <div style={{ marginTop: 4 }}>
                    {libraryError && <div style={{ ...css.hint, color: '#ff9500' }}>{libraryError}</div>}
                    <StockLibrary items={libraryVideos} onChange={setLibraryVideos} />
                  </div>
                )}

                {/* Save settings button */}
                <div style={{ marginTop: 6, display: 'flex', alignItems: 'center', gap: 10 }}>
                  <button onClick={handleSaveSettings} disabled={savingSettings}
                    className="s-btn-primary" style={{ fontSize: 12, padding: '6px 16px' }}>
                    {savingSettings ? 'Kaydediliyor...' : 'Ayarlari Kaydet'}
                  </button>
                  {settingsSaved && <span style={{ fontSize: 11, color: '#34c759' }}>Kaydedildi!</span>}
                  <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>
                    Tum secimler (format, dil, ses, avatar, TTS) kaydedilir
                  </span>
                </div>
              </div>
            </details>

            {/* Generate button */}
            <button onClick={handleEstimate} disabled={loading || !canGenerate}
              className="s-btn-primary"
              style={{ width: '100%', marginTop: 20, padding: '14px 0', fontSize: 15, fontWeight: 700 }}>
              {loading ? 'Analiz ediliyor...' : 'Sahne Planla'}
            </button>
          </div>
        )}

        {/* ════════════════════════ STEP: ESTIMATE ════════════════════════ */}
        {step === 'estimate' && estimate && (
          <div>
            {/* Cost summary */}
            <div className="s-card" style={css.card}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
                <span style={{ fontSize: 14, fontWeight: 700 }}>Maliyet Tahmini</span>
                <span style={{ fontSize: 24, fontWeight: 800, color: 'var(--accent)' }}>
                  ${estimate.costEstimate.totalCost.toFixed(3)}
                </span>
              </div>
              <div style={{ display: 'grid', gridTemplateColumns: 'repeat(3, 1fr)', gap: 8 }}>
                {[
                  { label: 'Stok', value: estimate.costEstimate.stockCost },
                  { label: 'TTS', value: estimate.costEstimate.ttsCost },
                  { label: 'Avatar', value: estimate.costEstimate.avatarCost },
                ].map(item => (
                  <div key={item.label} style={{ padding: 8, borderRadius: 6, background: 'var(--bg-alt)', textAlign: 'center' }}>
                    <div style={{ fontSize: 16, fontWeight: 700 }}>${item.value.toFixed(3)}</div>
                    <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{item.label}</div>
                  </div>
                ))}
              </div>
            </div>

            {/* Scene plan */}
            <div className="s-card" style={css.card}>
              <div style={{ fontSize: 13, fontWeight: 700, marginBottom: 10 }}>
                Sahneler ({estimate.scenePlan.scenes.length} sahne, {estimate.scenePlan.totalDuration}sn)
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {estimate.scenePlan.scenes.map((scene, i) => (
                  <React.Fragment key={scene.id || i}>
                  <div style={{ padding: 10, borderRadius: 6, background: 'var(--bg-alt)', border: '1px solid var(--border)' }}>
                    <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                      <span style={{ fontSize: 10, padding: '1px 6px', borderRadius: 10,
                        background: scene.type === 'stock' ? 'rgba(52,199,89,0.12)' : 'rgba(255,149,0,0.12)',
                        color: scene.type === 'stock' ? '#34c759' : '#ff9500' }}>
                        {scene.type === 'stock' ? 'Stok' : 'Avatar'}
                      </span>
                      {useAvatar && (
                        <button onClick={() => {
                          const ns = [...estimate.scenePlan.scenes];
                          ns[i] = { ...ns[i], type: scene.type === 'avatar' ? 'stock' : 'avatar' };
                          setEstimate({ ...estimate, scenePlan: { ...estimate.scenePlan, scenes: ns } });
                        }} className="s-btn-ghost" style={{ fontSize: 9, padding: '1px 6px' }}>
                          Degistir
                        </button>
                      )}
                      <div style={{ flex: 1 }} />
                      <span style={{ fontSize: 10, color: 'var(--text-muted)' }}>{scene.duration}sn</span>
                      {estimate.scenePlan.scenes.length > 1 && (
                        <button onClick={() => {
                          const ns = estimate.scenePlan.scenes.filter((_, idx) => idx !== i);
                          setEstimate({ ...estimate, scenePlan: { ...estimate.scenePlan, scenes: ns, totalDuration: ns.reduce((s, sc) => s + sc.duration, 0) } });
                        }} className="s-btn-ghost" style={{ fontSize: 9, padding: '1px 4px', color: '#ff3b30' }}>x</button>
                      )}
                    </div>
                    <textarea value={scene.narration} onChange={e => {
                      const ns = [...estimate.scenePlan.scenes];
                      ns[i] = { ...ns[i], narration: e.target.value };
                      setEstimate({ ...estimate, scenePlan: { ...estimate.scenePlan, scenes: ns } });
                    }} rows={2} style={{ ...css.input, resize: 'vertical', fontSize: 12 }} />
                    <input value={(scene.stockQueries || []).join(', ')} onChange={e => {
                      const ns = [...estimate.scenePlan.scenes];
                      ns[i] = { ...scene, stockQueries: e.target.value.split(',').map(q => q.trim()) };
                      setEstimate({ ...estimate, scenePlan: { ...estimate.scenePlan, scenes: ns } });
                    }} placeholder="Stok arama (EN, virgul ile)" style={{ ...css.input, fontSize: 11, marginTop: 4 }} />
                    {useLibrary && libraryVideos.length > 0 && (
                      <select value={scene.libraryAssetId || ''} onChange={e => {
                        const ns = [...estimate.scenePlan.scenes];
                        ns[i] = { ...scene, libraryAssetId: e.target.value || undefined };
                        setEstimate({ ...estimate, scenePlan: { ...estimate.scenePlan, scenes: ns } });
                      }} style={{ ...css.select, fontSize: 11, marginTop: 4 }}>
                        <option value="">Harici stok ara</option>
                        {libraryVideos.map(v => <option key={v.id} value={v.id}>{v.name}</option>)}
                      </select>
                    )}
                  </div>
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
                  </React.Fragment>
                ))}
              </div>
            </div>

            <div style={{ display: 'flex', gap: 10 }}>
              <button onClick={() => { setStep('input'); setEstimate(null); }} className="s-btn-ghost" style={{ flex: 1, padding: '12px 0' }}>
                Geri
              </button>
              <button onClick={handleGenerate} disabled={loading} className="s-btn-primary"
                style={{ flex: 2, padding: '12px 0', fontSize: 15, fontWeight: 700 }}>
                {loading ? 'Baslatiliyor...' : `Uret ($${estimate.costEstimate.totalCost.toFixed(3)})`}
              </button>
            </div>
          </div>
        )}

        {/* ════════════════════════ STEP: GENERATING ════════════════════════ */}
        {step === 'generating' && jobStatus && (
          <div className="s-card" style={{ padding: 24 }}>
            <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 16 }}>Video Uretiliyor...</div>
            {error && <button className="s-btn-ghost" style={{ marginBottom: 12 }} onClick={() => { setError(''); pollJob(jobStatus.id); }}>Tekrar dene</button>}
            <div style={{ height: 6, borderRadius: 3, background: 'var(--bg-alt)', marginBottom: 16, overflow: 'hidden' }}>
              <div style={{ height: '100%', borderRadius: 3, background: 'var(--accent)', width: `${jobStatus.progress}%`, transition: 'width 0.5s ease' }} />
            </div>
            <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
              {(jobStatus.steps || []).map((s, i) => (
                <div key={i} style={{ display: 'flex', alignItems: 'center', gap: 8, padding: 6 }}>
                  <span style={{ fontSize: 14 }}>
                    {s.status === 'done' ? '✅' : s.status === 'running' ? '⏳' : s.status === 'failed' ? '❌' : s.status === 'skipped' ? '⏭' : '⬜'}
                  </span>
                  <div style={{ flex: 1 }}>
                    <div style={{ fontSize: 12, fontWeight: 500 }}>{formatStepName(s.step)}</div>
                    {s.detail && <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{s.detail}</div>}
                  </div>
                </div>
              ))}
            </div>
            <div style={{ textAlign: 'center', marginTop: 12, fontSize: 11, color: 'var(--text-muted)' }}>
              {jobStatus.status === 'failed' ? `Hata: ${jobStatus.error}` : `%${jobStatus.progress ?? 0}`}
            </div>
          </div>
        )}

        {/* ════════════════════════ STEP: PREVIEW ════════════════════════ */}
        {step === 'preview' && jobStatus && (
          <div className="s-card" style={{ padding: 24, textAlign: 'center' }}>
            {jobStatus.videoUrl ? (
              <>
                <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 16 }}>Video Hazir!</div>
                <video src={jobStatus.videoUrl} controls style={{ maxWidth: '100%', maxHeight: 480, borderRadius: 10 }} />
                <div style={{ display: 'flex', gap: 10, justifyContent: 'center', marginTop: 16 }}>
                  <button onClick={async () => {
                    try {
                      const res = await fetch(jobStatus.videoUrl!);
                      const blob = await res.blob();
                      const url = URL.createObjectURL(blob);
                      const a = document.createElement('a');
                      a.href = url; a.download = `smart-video-${Date.now()}.mp4`;
                      document.body.appendChild(a); a.click(); document.body.removeChild(a);
                      URL.revokeObjectURL(url);
                    } catch { window.open(jobStatus.videoUrl!, '_blank'); }
                  }} className="s-btn-ghost" style={{ padding: '10px 20px' }}>
                    Indir
                  </button>
                  <button onClick={() => { setStep('input'); setEstimate(null); setJobStatus(null); }}
                    className="s-btn-primary" style={{ padding: '10px 20px' }}>
                    Yeni Video
                  </button>
                </div>
              </>
            ) : (
              <>
                <div style={{ fontSize: 15, fontWeight: 700, marginBottom: 16, color: '#ff3b30' }}>Hata</div>
                <div style={{ fontSize: 13, color: 'var(--text-muted)', padding: '12px 0' }}>
                  {jobStatus.error || 'Video olusturulamadi.'}
                </div>
                {(jobStatus.steps || []).filter(s => s.status === 'failed').map((s, i) => (
                  <div key={i} style={{ fontSize: 11, color: 'var(--text-muted)' }}>{formatStepName(s.step)}: {s.detail}</div>
                ))}
                <button onClick={() => { setStep('estimate'); setJobStatus(null); setError(''); }}
                  className="s-btn-primary" style={{ padding: '10px 24px', marginTop: 12 }}>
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
    resolve_assets: 'Stok medya araniyor',
    generate_tts: 'Seslendirme hazirlaniyor',
    enhance_voice: 'Ses iyilestirme',
    generate_avatar: 'Avatar videolari',
    render: 'Video olusturuluyor',
    compose: 'Video birlestiriliyor',
    upload: 'Yukleniyor',
  };
  return names[step] || step;
}
