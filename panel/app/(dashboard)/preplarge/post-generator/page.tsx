'use client';
import { useState, useRef, useCallback } from 'react';
import { useTranslation, StaticText } from '@/lib/i18n';
import TopBar from '@/components/TopBar';

// ─── Types ───────────────────────────────────────────────────────────────────

type PostFormat = '3:4' | '9:16';
type Step = 'input' | 'plan' | 'generating' | 'preview';
type GeneratingStep = 'analyzing' | 'fetching' | 'composing' | 'done';

interface PostPlan {
  headline: string;
  subtext: string;
  ctaText: string;
  layout: string;
  heroImageSource: 'pexels' | 'ai-generated';
  pexelsQuery?: string;
  heroImagePrompt?: string;
  captionText: string;
}

interface VerificationMeta {
  pass: boolean | null;
  problems?: string[];
  frameBreakOk?: boolean;
  turkishGlyphsOk?: boolean;
}

interface PexelsPhoto {
  id: number;
  url: string;
  thumbnail: string;
  photographer: string;
  alt: string;
}

interface LibraryItem {
  url: string;
  publicId: string;
  name: string;
  format: string;
  resourceType: string;
}

interface ErrorLogEntry {
  id: number;
  time: string;
  step: string;
  message: string;
  hint: string;
}

function getErrorHint(step: string, message: string, tx: (source: string) => string): string {
  const m = message.toLowerCase();
  if (m.includes('api key') || m.includes('api_key') || m.includes('not configured')) return tx('Settings sayfasında "{step}" için gerekli API anahtarı eksik veya hatalı. Settings > API Keys bölümünü kontrol edin.').replace('{step}', tx(step));
  if (m.includes('401') || m.includes('unauthorized')) return tx('Oturum süresi dolmuş olabilir. Sayfayı yenileyip tekrar giriş yapın.');
  if (m.includes('429') || m.includes('rate limit') || m.includes('quota')) return tx('API istek limiti aşıldı. 30-60 saniye bekleyip tekrar deneyin veya farklı bir API anahtarı kullanın.');
  if (m.includes('boş yanıt') || m.includes('empty')) return tx('AI modeli boş yanıt döndürdü. Konuyu farklı kelimelerle ifade edip tekrar deneyin.');
  if (m.includes('kesildi') || m.includes('max_tokens')) return tx('AI yanıtı çok uzun olduğu için kesildi. Daha kısa ve öz bir konu açıklaması yazın.');
  if (m.includes('json') || m.includes('parse') || m.includes('bulunamadı')) return tx('AI beklenmedik formatta yanıt verdi. Tekrar deneyin — genellikle ikinci denemede düzelir.');
  if (m.includes('pexels')) return tx('Pexels API sorunu. Settings > pexels_api_key değerini kontrol edin (pexels.com/api adresinden ücretsiz alabilirsiniz).');
  if (m.includes('cloudinary')) return tx('Cloudinary yükleme hatası. Settings > cloudinary_cloud_name, cloudinary_api_key ve cloudinary_api_secret değerlerini kontrol edin.');
  if (m.includes('gemini')) return tx('Gemini Vision API hatası. Settings > gemini_api_key değerini kontrol edin (aistudio.google.com adresinden ücretsiz alabilirsiniz).');
  if (m.includes('openai') || m.includes('gpt')) return tx('OpenAI API hatası. Settings > openai_api_key değerini ve kredi bakiyenizi kontrol edin (platform.openai.com/billing).');
  if (m.includes('claude') || m.includes('anthropic')) return tx('Claude API hatası. Settings > claude_api_key değerini kontrol edin (console.anthropic.com).');
  if (m.includes('fetch') || m.includes('network') || m.includes('failed to fetch')) return tx('Sunucuya bağlanılamadı. İnternet bağlantınızı kontrol edin ve sayfayı yenileyin.');
  if (step === 'Görsel Oluşturma') return tx('OpenAI görsel API\'si ile iletişim kurulamadı. openai_api_key anahtarını ve hesap kredi bakiyenizi kontrol edin.');
  if (step === 'Plan Oluşturma') return tx('Claude veya OpenAI plan API\'si ile iletişim kurulamadı. claude_api_key veya openai_api_key anahtarlarından birini Settings\'e ekleyin.');
  if (step === 'Referans Analizi') return tx('Gemini görseli analiz edemedi. gemini_api_key anahtarını kontrol edin veya farklı bir görsel deneyin.');
  return tx('Beklenmedik bir hata oluştu. Tekrar deneyin.');
}

// ─── Helpers ─────────────────────────────────────────────────────────────────

function cn(...classes: (string | boolean | undefined)[]) {
  return classes.filter(Boolean).join(' ');
}

// ─── Sub-components ───────────────────────────────────────────────────────────

function StepIndicator({ current, steps }: { current: Step; steps: Step[] }) {
  const { tx } = useTranslation();
  const labels: Record<Step, string> = {
    input: 'Bilgi Gir',
    plan: 'Planı İncele',
    generating: 'Oluşturuluyor',
    preview: 'Önizleme',
  };
  const idx = steps.indexOf(current);
  return (
    <div className="flex items-center gap-2 mb-8">
      {steps.map((s, i) => (
        <div key={s} className="flex items-center gap-2">
          <div className={cn(
            'w-7 h-7 rounded-full flex items-center justify-center text-xs font-bold transition-colors',
            i < idx ? 'bg-orange-500 text-white' :
            i === idx ? 'bg-orange-500 text-white ring-2 ring-orange-300' :
            'bg-gray-700 text-gray-400'
          )}>
            {i < idx ? '✓' : i + 1}
          </div>
          <span className={cn('text-sm hidden sm:block', i === idx ? 'text-white font-medium' : 'text-gray-500')}>
            {tx(labels[s])}
          </span>
          {i < steps.length - 1 && <div className={cn('w-8 h-px', i < idx ? 'bg-orange-500' : 'bg-gray-700')} />}
        </div>
      ))}
    </div>
  );
}

function ModeCard(
  { title, desc, selected, onClick }:
  { title: string; desc: string; selected: boolean; onClick: () => void }
) {
  return (
    <button
      onClick={onClick}
      className={cn(
        'text-left p-4 rounded-xl border-2 transition-all',
        selected ? 'border-orange-500 bg-orange-500/10' : 'border-gray-700 hover:border-gray-500 bg-gray-800/50'
      )}
    >
      <p className={cn('text-sm font-semibold mb-1', selected ? 'text-orange-400' : 'text-gray-300')}>{title}</p>
      <p className="text-xs text-gray-500 leading-relaxed">{desc}</p>
    </button>
  );
}

function VerificationBadge({ v }: { v: VerificationMeta }) {
  const { tx } = useTranslation();
  // pass === null means the inspector itself could not be reached. That is not
  // a failed render, so it must not be shown as one.
  if (v.pass === true) {
    return (
      <div className="rounded-xl border border-green-600/40 bg-green-600/10 px-4 py-3">
        <p className="text-sm font-medium text-green-400"><StaticText text={"Görsel doğrulandı"} /></p>
        <p className="text-xs text-gray-400 mt-1"><StaticText text={"Çerçeve kırılımı ve Türkçe karakterler kontrol edildi."} /></p>
      </div>
    );
  }
  const tone = v.pass === null ? 'yellow' : 'red';
  return (
    <div className={cn(
      'rounded-xl border px-4 py-3',
      tone === 'yellow' ? 'border-yellow-600/40 bg-yellow-600/10' : 'border-red-600/40 bg-red-600/10'
    )}>
      <p className={cn('text-sm font-medium', tone === 'yellow' ? 'text-yellow-400' : 'text-red-400')}>
        {v.pass === null ? tx("Doğrulama yapılamadı") : tx("Doğrulama uyarısı")}
      </p>
      {(v.problems?.length ?? 0) > 0 && (
        <ul className="text-xs text-gray-400 mt-2 space-y-1 list-disc list-inside">
          {v.problems!.map((p, i) => <li key={i}>{p}</li>)}
        </ul>
      )}
      <p className="text-xs text-gray-500 mt-2"><StaticText text={"Görseli kontrol edin veya yeniden oluşturun."} /></p>
    </div>
  );
}

function FormatCard({ format, selected, onClick }: { format: PostFormat; selected: boolean; onClick: () => void }) {
  const isPost = format === '3:4';
  return (
    <button
      onClick={onClick}
      className={cn(
        'flex flex-col items-center gap-2 p-4 rounded-xl border-2 transition-all',
        selected ? 'border-orange-500 bg-orange-500/10' : 'border-gray-700 hover:border-gray-500 bg-gray-800/50'
      )}
    >
      <div className={cn(
        'bg-gray-700 rounded flex items-center justify-center text-xs text-gray-400',
        isPost ? 'w-10 h-[52px]' : 'w-8 h-[60px]'
      )}>
        <svg className="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
          <rect x="3" y="3" width="18" height="18" rx="2" />
        </svg>
      </div>
      <div className="text-center">
        <p className={cn('text-sm font-medium', selected ? 'text-orange-400' : 'text-gray-300')}>
          {isPost ? 'Instagram Post' : 'Instagram Story'}
        </p>
        <p className="text-xs text-gray-500">{isPost ? '3:4 · 1080×1350' : '9:16 · 1080×1920'}</p>
      </div>
    </button>
  );
}

// ─── Main Component ───────────────────────────────────────────────────────────

export default function PostGeneratorPage() {
  const { tx } = useTranslation();

  // Step state
  const [step, setStep] = useState<Step>('input');
  const [generatingStep, setGeneratingStep] = useState<GeneratingStep>('analyzing');

  // Input state
  const [description, setDescription] = useState('');
  const [format, setFormat] = useState<PostFormat>('3:4');
  // 'concept' renders the whole post in one generative pass (frame-breaks,
  // nested posts, interface furniture). 'brand' uses the Sharp compositor,
  // which guarantees an exact logo and exact Turkish typography but cannot
  // express a design whose subject IS the interface. See lib/concept-post.ts.
  const [mode, setMode] = useState<'concept' | 'brand'>('concept');
  const [referenceFile, setReferenceFile] = useState<File | null>(null);
  const [referencePreview, setReferencePreview] = useState<string | null>(null);
  const [referenceCloudUrl, setReferenceCloudUrl] = useState<string | null>(null);

  // Library state
  const [libraryOpen, setLibraryOpen] = useState(false);
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [libraryLoaded, setLibraryLoaded] = useState(false);
  const [selectedLibraryUrls, setSelectedLibraryUrls] = useState<string[]>([]);

  // Plan state
  const [postPlan, setPostPlan] = useState<PostPlan | null>(null);
  const [referenceAnalysis, setReferenceAnalysis] = useState<Record<string, unknown> | null>(null);
  const [conceptSpec, setConceptSpec] = useState<Record<string, unknown> | null>(null);
  const [verification, setVerification] = useState<VerificationMeta | null>(null);
  const [pexelsPhotos, setPexelsPhotos] = useState<PexelsPhoto[]>([]);
  const [selectedHeroUrl, setSelectedHeroUrl] = useState<string | null>(null);
  const [heroSource, setHeroSource] = useState<'pexels' | 'ai'>('ai');
  const [heroAiPrompt, setHeroAiPrompt] = useState<string>('');
  const [pexelsError, setPexelsError] = useState<string | null>(null);

  // Result state
  const [resultImageUrl, setResultImageUrl] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Error log
  const [errorLog, setErrorLog] = useState<ErrorLogEntry[]>([]);
  const [errorLogOpen, setErrorLogOpen] = useState(true);
  const errorCounter = useRef(0);

  const pushError = useCallback((step: string, message: string) => {
    setError(message);
    const now = new Date();
    const time = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}:${String(now.getSeconds()).padStart(2, '0')}`;
    const entry: ErrorLogEntry = {
      id: ++errorCounter.current,
      time,
      step,
      message,
      hint: getErrorHint(step, message, tx),
    };
    setErrorLog(prev => [entry, ...prev]);
  }, [tx]);

  const refInputRef = useRef<HTMLInputElement>(null);
  const libInputRef = useRef<HTMLInputElement>(null);

  // ─── Library ───────────────────────────────────────────────────────────────

  const loadLibrary = useCallback(async () => {
    if (libraryLoaded) return;
    try {
      const res = await fetch('/api/preplarge/library');
      const data = await res.json();
      setLibraryItems(data.items || []);
      setLibraryLoaded(true);
    } catch {
      setLibraryLoaded(true);
    }
  }, [libraryLoaded]);

  const toggleLibraryOpen = () => {
    setLibraryOpen(o => !o);
    loadLibrary();
  };

  const toggleLibraryItem = (url: string) => {
    setSelectedLibraryUrls(prev =>
      prev.includes(url) ? prev.filter(u => u !== url) : [...prev, url]
    );
  };

  // ─── Reference image upload ────────────────────────────────────────────────

  const handleReferenceFile = (file: File) => {
    if (!file.type.startsWith('image/')) return;
    setReferenceFile(file);
    setReferencePreview(URL.createObjectURL(file));
    setReferenceCloudUrl(null);
  };

  const uploadReferenceToCloudinary = async (file: File): Promise<string | null> => {
    const signRes = await fetch('/api/preplarge/sign-upload', { method: 'POST' });
    if (!signRes.ok) {
      const err = await signRes.json().catch(() => ({ error: `Upload sign failed (${signRes.status})` }));
      throw new Error(err.error || tx('Cloudinary imzalama başarısız'));
    }
    const { timestamp, signature, apiKey, cloudName, folder } = await signRes.json();

    const fd = new FormData();
    fd.append('file', file);
    fd.append('timestamp', timestamp);
    fd.append('signature', signature);
    fd.append('api_key', apiKey);
    fd.append('folder', folder);

    const upRes = await fetch(`https://api.cloudinary.com/v1_1/${cloudName}/image/upload`, {
      method: 'POST',
      body: fd,
    });
    const upData = await upRes.json();
    return upData.secure_url || null;
  };

  // ─── Pipeline: Step 1 → Step 2 ────────────────────────────────────────────

  const handleGeneratePlan = async () => {
    if (!description.trim()) return;
    setError(null);
    setStep('plan');
    setPostPlan(null);
    setPexelsPhotos([]);
    setSelectedHeroUrl(null);
    setHeroSource('ai');
    setHeroAiPrompt('');
    setPexelsError(null);

    try {
      // Upload reference image if provided
      let refUrl: string | null = referenceCloudUrl;
      if (referenceFile && !referenceCloudUrl) {
        refUrl = await uploadReferenceToCloudinary(referenceFile);
        setReferenceCloudUrl(refUrl);
      }

      // GPT-4o sees the reference image directly (no lossy Gemini→JSON hop) and
      // returns both the copy and a styleSpec matching the compositor's contract.
      const planRes = await fetch('/api/preplarge/plan-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          description,
          format,
          referenceImageUrl: refUrl,
          libraryUrls: selectedLibraryUrls,
          mode,
        }),
      });

      if (!planRes.ok) {
        const err = await planRes.json().catch(() => ({})) as { error?: string };
        throw new Error(err.error || tx('Plan oluşturulamadı'));
      }

      const { postPlan: plan, styleSpec, conceptSpec: cSpec } = await planRes.json();
      setPostPlan(plan);
      // styleSpec drives the compositor layout; null → HOUSE_SPEC default.
      setReferenceAnalysis(styleSpec || null);
      // conceptSpec drives the single-shot renderer; mutually exclusive with styleSpec.
      setConceptSpec(cSpec || null);

      // Set hero source from GPT recommendation (user can override in UI)
      const recommended: 'pexels' | 'ai' = plan.heroImageSource === 'pexels' ? 'pexels' : 'ai';
      setHeroSource(recommended);
      setHeroAiPrompt(plan.heroImagePrompt || '');

      // Always fetch Pexels photos so user can switch to them anytime
      if (plan.pexelsQuery) {
        const pexRes = await fetch(
          `/api/preplarge/search-pexels?query=${encodeURIComponent(plan.pexelsQuery)}&orientation=portrait`
        );
        if (pexRes.ok) {
          const { photos } = await pexRes.json();
          setPexelsPhotos(photos || []);
          if (photos?.length > 0 && recommended === 'pexels') setSelectedHeroUrl(photos[0].url);
        } else {
          const errData = await pexRes.json().catch(() => ({})) as { error?: string };
          const pexMsg = errData.error || tx('Pexels fotoğrafları yüklenemedi');
          setPexelsError(pexMsg);
          pushError('Pexels Fotoğrafları', pexMsg);
        }
      }
    } catch (e: unknown) {
      pushError('Plan Oluşturma', e instanceof Error ? e.message : tx('Bir hata oluştu'));
      setStep('input');
    }
  };

  // ─── Pipeline: Step 2 → Step 3 → Step 4 ───────────────────────────────────

  const handleGeneratePost = async () => {
    if (!postPlan) return;
    setError(null);
    setStep('generating');
    setGeneratingStep('fetching');

    try {
      setGeneratingStep('composing');

      const res = await fetch('/api/preplarge/generate-post', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          postPlan: {
            ...postPlan,
            heroImagePrompt: heroSource === 'ai' ? (heroAiPrompt || postPlan.heroImagePrompt) : postPlan.heroImagePrompt,
          },
          heroSource,
          heroImageUrl: heroSource === 'pexels' ? selectedHeroUrl : null,
          referenceImageUrl: referenceCloudUrl,
          referenceAnalysis,
          conceptSpec,
          libraryUrls: selectedLibraryUrls,
          format,
        }),
      });

      if (!res.ok) {
        const err = await res.json().catch(() => ({})) as { error?: string };
        throw new Error(err.error || `${tx('Görsel oluşturulamadı')} (${res.status})`);
      }

      const { imageUrl, meta } = await res.json();
      setResultImageUrl(imageUrl);
      setVerification(meta?.verification ?? null);
      setGeneratingStep('done');
      setStep('preview');
    } catch (e: unknown) {
      pushError('Görsel Oluşturma', e instanceof Error ? e.message : tx('Görsel oluşturulurken hata oluştu'));
      setStep('plan');
    }
  };

  const handleReset = () => {
    setStep('input');
    setDescription('');
    setReferenceFile(null);
    setReferencePreview(null);
    setReferenceCloudUrl(null);
    setPostPlan(null);
    setReferenceAnalysis(null);
    setPexelsPhotos([]);
    setSelectedHeroUrl(null);
    setHeroSource('ai');
    setHeroAiPrompt('');
    setPexelsError(null);
    setResultImageUrl(null);
    setConceptSpec(null);
    setVerification(null);
    setError(null);
    setSelectedLibraryUrls([]);
  };

  const STEPS: Step[] = ['input', 'plan', 'generating', 'preview'];

  // ─── Render ────────────────────────────────────────────────────────────────

  return (
    <div className="min-h-screen bg-gray-950 text-white">
      <TopBar title={tx("Sosyal Medya Görseli")} />
      <div className="max-w-2xl mx-auto px-4 py-8">
        <StepIndicator current={step} steps={STEPS} />

        {/* ── STEP 1: INPUT ── */}
        {step === 'input' && (
          <div className="space-y-6">
            <div>
              <h1 className="text-2xl font-bold text-white mb-1"><StaticText text={"Instagram Görseli Oluştur"} /></h1>
              <p className="text-gray-400 text-sm"><StaticText text={"Konu açıklaması girin, AI sizin için profesyonel bir post tasarlasın."} /></p>
            </div>

            {error && (
              <div className="bg-red-900/30 border border-red-700 rounded-lg px-4 py-3 text-red-300 text-sm">{error}</div>
            )}

            {/* Description */}
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-2">
                <StaticText text={"Post Konusu"} />{' '}<span className="text-orange-500">*</span>
              </label>
              <textarea
                value={description}
                onChange={e => setDescription(e.target.value)}
                placeholder={tx("Örn: E-ticaret satıcılarının hazırlık merkezine stok gönderirken yaptığı hatalar...")}
                rows={4}
                className="w-full bg-gray-800 border border-gray-700 rounded-xl px-4 py-3 text-white placeholder-gray-500 resize-none focus:outline-none focus:border-orange-500 transition-colors text-sm"
              />
            </div>

            {/* Mode */}
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-3"><StaticText text={"Tasarım Modu"} /></label>
              <div className="grid grid-cols-2 gap-3">
                <ModeCard
                  title={tx("Konsept")}
                  desc={tx("Tüm post tek seferde üretilir. Çerçeveyi kıran, post içinde post gibi yaratıcı tasarımlar için.")}
                  selected={mode === 'concept'}
                  onClick={() => setMode('concept')}
                />
                <ModeCard
                  title={tx("Marka")}
                  desc={tx("Fotoğraf üretilir, yazı ve logo üzerine tam hassasiyetle yerleştirilir. Net kurumsal postlar için.")}
                  selected={mode === 'brand'}
                  onClick={() => setMode('brand')}
                />
              </div>
            </div>

            {/* Format */}
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-3"><StaticText text={"Format"} /></label>
              <div className="flex gap-3">
                <FormatCard format="3:4" selected={format === '3:4'} onClick={() => setFormat('3:4')} />
                <FormatCard format="9:16" selected={format === '9:16'} onClick={() => setFormat('9:16')} />
              </div>
            </div>

            {/* Reference image upload */}
            <div>
              <label className="block text-sm font-medium text-gray-300 mb-2">
                <StaticText text={"Referans Görsel"} />{' '}<span className="text-gray-500 font-normal"><StaticText text={"(İsteğe bağlı)"} /></span>
              </label>
              <p className="text-xs text-gray-500 mb-3"><StaticText text={"Beğendiğiniz bir post ekleyin — AI aynı tasarım stilini uygular."} /></p>
              <input
                ref={refInputRef}
                type="file"
                accept="image/*"
                className="hidden"
                onChange={e => e.target.files?.[0] && handleReferenceFile(e.target.files[0])}
              />
              {referencePreview ? (
                <div className="relative inline-block">
                  <img src={referencePreview} alt={tx("Reference")} className="h-40 rounded-xl object-cover border border-gray-700" />
                  <button
                    onClick={() => { setReferenceFile(null); setReferencePreview(null); setReferenceCloudUrl(null); }}
                    className="absolute -top-2 -right-2 w-6 h-6 bg-red-600 rounded-full text-white text-xs flex items-center justify-center hover:bg-red-500"
                  >✕</button>
                </div>
              ) : (
                <button
                  onClick={() => refInputRef.current?.click()}
                  className="w-full border-2 border-dashed border-gray-700 rounded-xl py-8 flex flex-col items-center gap-2 hover:border-orange-500/50 hover:bg-orange-500/5 transition-all"
                >
                  <svg className="w-8 h-8 text-gray-600" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.5}>
                    <path strokeLinecap="round" strokeLinejoin="round" d="M3 16.5v2.25A2.25 2.25 0 005.25 21h13.5A2.25 2.25 0 0021 18.75V16.5m-13.5-9L12 3m0 0l4.5 4.5M12 3v13.5" />
                  </svg>
                  <p className="text-sm text-gray-500"><StaticText text={"Referans post yükle"} /></p>
                  <p className="text-xs text-gray-600"><StaticText text="JPG, PNG — max 10MB" /></p>
                </button>
              )}
            </div>

            {/* Brand Library */}
            <div className="border border-gray-800 rounded-xl overflow-hidden">
              <button
                onClick={toggleLibraryOpen}
                className="w-full flex items-center justify-between px-4 py-3 bg-gray-800/50 hover:bg-gray-800 transition-colors"
              >
                <div className="flex items-center gap-3">
                  <span className="text-lg">🗂</span>
                  <div className="text-left">
                    <p className="text-sm font-medium text-gray-200"><StaticText text={"Marka Kütüphanesi"} /></p>
                    <p className="text-xs text-gray-500"><StaticText text={"Logo ve marka materyalleri"} />{' '}{selectedLibraryUrls.length > 0 && `· ${selectedLibraryUrls.length} ${tx('seçili')}`}</p>
                  </div>
                </div>
                <svg className={cn('w-4 h-4 text-gray-500 transition-transform', libraryOpen && 'rotate-180')} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}>
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </button>
              {libraryOpen && (
                <div className="p-4 bg-gray-900/50">
                  {!libraryLoaded ? (
                    <p className="text-sm text-gray-500 text-center py-4"><StaticText text="Yükleniyor..." /></p>
                  ) : libraryItems.length === 0 ? (
                    <div className="text-center py-4">
                      <p className="text-sm text-gray-500"><StaticText text={"Kütüphane boş"} /></p>
                      <p className="text-xs text-gray-600 mt-1"><StaticText text={"Video oluşturucudan marka materyali ekleyebilirsiniz."} /></p>
                    </div>
                  ) : (
                    <div className="grid grid-cols-4 gap-2">
                      {libraryItems.filter(i => i.resourceType === 'image').map(item => (
                        <button
                          key={item.publicId}
                          onClick={() => toggleLibraryItem(item.url)}
                          className={cn(
                            'relative aspect-square rounded-lg overflow-hidden border-2 transition-all',
                            selectedLibraryUrls.includes(item.url) ? 'border-orange-500' : 'border-gray-700 hover:border-gray-500'
                          )}
                        >
                          <img src={item.url} alt={item.name} className="w-full h-full object-cover" />
                          {selectedLibraryUrls.includes(item.url) && (
                            <div className="absolute inset-0 bg-orange-500/20 flex items-center justify-center">
                              <span className="text-orange-400 text-lg">✓</span>
                            </div>
                          )}
                        </button>
                      ))}
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Generate Plan button */}
            <button
              onClick={handleGeneratePlan}
              disabled={!description.trim()}
              className={cn(
                'w-full py-4 rounded-xl font-semibold text-white transition-all',
                description.trim()
                  ? 'bg-orange-500 hover:bg-orange-600 shadow-lg shadow-orange-900/30'
                  : 'bg-gray-700 cursor-not-allowed text-gray-500'
              )}
            >
              <StaticText text={"Plan Oluştur →"} /></button>
          </div>
        )}

        {/* ── STEP 2: PLAN ── */}
        {step === 'plan' && (
          <div className="space-y-6">
            <div>
              <h2 className="text-2xl font-bold text-white mb-1"><StaticText text={"Post Planını İncele"} /></h2>
              <p className="text-gray-400 text-sm"><StaticText text={"AI'ın oluşturduğu planı düzenleyin ve görseli onaylayın."} /></p>
            </div>

            {error && (
              <div className="bg-red-900/30 border border-red-700 rounded-lg px-4 py-3 text-red-300 text-sm">{error}</div>
            )}

            {!postPlan ? (
              <div className="flex flex-col items-center gap-4 py-16">
                <div className="w-10 h-10 border-2 border-orange-500 border-t-transparent rounded-full animate-spin" />
                <p className="text-gray-400 text-sm">
                  {referenceFile ? tx("Referans görsel analiz ediliyor, plan oluşturuluyor...") : tx("Plan oluşturuluyor...")}
                </p>
              </div>
            ) : (
              <>
                {/* Headline */}
                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-1 uppercase tracking-wider"><StaticText text={"Başlık"} /></label>
                  <input
                    value={postPlan.headline}
                    onChange={e => setPostPlan(p => p ? { ...p, headline: e.target.value } : p)}
                    className="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-3 text-white font-bold text-lg focus:outline-none focus:border-orange-500 uppercase"
                  />
                </div>

                {/* Subtext */}
                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-1 uppercase tracking-wider"><StaticText text={"Alt Metin"} /></label>
                  <textarea
                    value={postPlan.subtext}
                    onChange={e => setPostPlan(p => p ? { ...p, subtext: e.target.value } : p)}
                    rows={2}
                    className="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-3 text-white resize-none focus:outline-none focus:border-orange-500 text-sm"
                  />
                </div>

                {/* CTA */}
                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-1 uppercase tracking-wider"><StaticText text={"CTA Butonu"} /></label>
                  <input
                    value={postPlan.ctaText}
                    onChange={e => setPostPlan(p => p ? { ...p, ctaText: e.target.value } : p)}
                    className="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-3 text-white focus:outline-none focus:border-orange-500 text-sm"
                  />
                </div>

                {/* Hero source toggle — user controls this, not AI */}
                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-2 uppercase tracking-wider">
                    <StaticText text={"Görsel Kaynağı"} />{postPlan.heroImageSource && (
                      <span className="ml-2 normal-case text-gray-600 font-normal">
                        <StaticText text={"(AI önerisi:"} />{' '}{postPlan.heroImageSource === 'pexels' ? tx("stok fotoğraf") : tx("AI görseli")})
                      </span>
                    )}
                  </label>
                  <div className="flex gap-1.5 p-1 bg-gray-900 rounded-xl border border-gray-700">
                    <button
                      onClick={() => setHeroSource('pexels')}
                      className={cn(
                        'flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-medium transition-all',
                        heroSource === 'pexels'
                          ? 'bg-green-700 text-white shadow-md'
                          : 'text-gray-400 hover:text-white hover:bg-gray-800'
                      )}
                    >
                      <StaticText text={"📷 Stok Fotoğraf"} /></button>
                    <button
                      onClick={() => setHeroSource('ai')}
                      className={cn(
                        'flex-1 flex items-center justify-center gap-2 py-2.5 rounded-lg text-sm font-medium transition-all',
                        heroSource === 'ai'
                          ? 'bg-purple-700 text-white shadow-md'
                          : 'text-gray-400 hover:text-white hover:bg-gray-800'
                      )}
                    >
                      <StaticText text={"🤖 AI Görseli"} /></button>
                  </div>
                </div>

                {/* Pexels photo picker */}
                {heroSource === 'pexels' && (
                  <div>
                    <div className="flex items-center justify-between mb-2">
                      <label className="block text-xs font-medium text-gray-400 uppercase tracking-wider">
                        <StaticText text={"Fotoğraf Seç"} />{' '}{selectedHeroUrl && <span className="text-green-500 ml-1"><StaticText text={"✓ Seçildi"} /></span>}
                      </label>
                      {postPlan.pexelsQuery && (
                        <span className="text-[11px] text-gray-500">"{postPlan.pexelsQuery}"</span>
                      )}
                    </div>
                    {pexelsError ? (
                      <div className="bg-red-900/30 border border-red-700 rounded-lg px-4 py-3 text-red-300 text-sm">
                        {pexelsError.includes('API key') || pexelsError.includes('configured')
                          ? tx("Pexels API anahtarı ayarlanmamış — Settings sayfasından pexels_api_key ekleyin.")
                          : pexelsError}
                      </div>
                    ) : pexelsPhotos.length === 0 ? (
                      <div className="flex items-center justify-center py-8 gap-2 text-gray-500 text-sm">
                        <div className="w-4 h-4 border-2 border-gray-600 border-t-transparent rounded-full animate-spin" />
                        <StaticText text={"Fotoğraflar yükleniyor..."} /></div>
                    ) : (
                      <div className="grid grid-cols-3 gap-2">
                        {pexelsPhotos.map(photo => (
                          <button
                            key={photo.id}
                            onClick={() => setSelectedHeroUrl(photo.url)}
                            className={cn(
                              'relative aspect-[3/4] rounded-lg overflow-hidden border-2 transition-all',
                              selectedHeroUrl === photo.url ? 'border-orange-500 ring-1 ring-orange-500' : 'border-gray-700 hover:border-gray-500'
                            )}
                          >
                            <img src={photo.thumbnail} alt={photo.alt} className="w-full h-full object-cover" />
                            {selectedHeroUrl === photo.url && (
                              <div className="absolute inset-0 bg-orange-500/20 flex items-end justify-end p-1">
                                <span className="text-orange-400 text-sm bg-black/60 rounded px-1">✓</span>
                              </div>
                            )}
                            <p className="absolute bottom-0 left-0 right-0 px-1 py-0.5 bg-black/60 text-[10px] text-gray-300 truncate">
                              {photo.photographer}
                            </p>
                          </button>
                        ))}
                      </div>
                    )}
                    <p className="text-[11px] text-gray-500 mt-2"><StaticText text={"Seçilen fotoğraf kompozisyona tam olarak yerleştirilir — metin ve logo üzerine eklenir."} /></p>
                  </div>
                )}

                {/* AI image prompt — editable */}
                {heroSource === 'ai' && (
                  <div>
                    <label className="block text-xs font-medium text-gray-400 mb-1 uppercase tracking-wider">
                      <StaticText text={"AI Görsel Yönlendirmesi"} /></label>
                    <textarea
                      value={heroAiPrompt}
                      onChange={e => setHeroAiPrompt(e.target.value)}
                      rows={3}
                      placeholder={tx("AI için görsel açıklaması (İngilizce)...")}
                      className="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-3 text-gray-200 resize-none focus:outline-none focus:border-orange-500 text-sm"
                    />
                    <p className="text-[11px] text-gray-500 mt-1"><StaticText text={"GPT Image 2 bu açıklamayı kullanarak gerçekçi bir sahne oluşturur."} /></p>
                  </div>
                )}

                {/* Caption preview */}
                <div>
                  <label className="block text-xs font-medium text-gray-400 mb-1 uppercase tracking-wider"><StaticText text={"Instagram Açıklaması"} /></label>
                  <textarea
                    value={postPlan.captionText}
                    onChange={e => setPostPlan(p => p ? { ...p, captionText: e.target.value } : p)}
                    rows={4}
                    className="w-full bg-gray-800 border border-gray-700 rounded-lg px-4 py-3 text-gray-300 resize-none focus:outline-none focus:border-orange-500 text-sm"
                  />
                </div>

                <div className="flex gap-3">
                  <button
                    onClick={() => setStep('input')}
                    className="px-6 py-3 rounded-xl border border-gray-700 text-gray-300 hover:bg-gray-800 transition-colors text-sm"
                  >
                    <StaticText text={"← Geri"} /></button>
                  <button
                    onClick={handleGeneratePost}
                    disabled={heroSource === 'pexels' && !selectedHeroUrl}
                    className={cn(
                      'flex-1 py-3 rounded-xl font-semibold text-white transition-all',
                      (heroSource !== 'pexels' || selectedHeroUrl)
                        ? 'bg-orange-500 hover:bg-orange-600 shadow-lg shadow-orange-900/30'
                        : 'bg-gray-700 cursor-not-allowed text-gray-500'
                    )}
                  >
                    <StaticText text={"Görseli Oluştur →"} /></button>
                </div>
              </>
            )}
          </div>
        )}

        {/* ── STEP 3: GENERATING ── */}
        {step === 'generating' && (
          <div className="flex flex-col items-center gap-8 py-16">
            <div className="relative w-20 h-20">
              <div className="absolute inset-0 border-4 border-orange-500/20 rounded-full" />
              <div className="absolute inset-0 border-4 border-orange-500 border-t-transparent rounded-full animate-spin" />
              <div className="absolute inset-0 flex items-center justify-center text-2xl">🎨</div>
            </div>

            <div className="text-center space-y-2">
              <h2 className="text-xl font-bold text-white"><StaticText text={"Görsel Oluşturuluyor"} /></h2>
              <p className="text-gray-400 text-sm">
                {generatingStep === 'analyzing' && tx("Referans analiz ediliyor...")}
                {generatingStep === 'fetching' && tx("Hero görsel hazırlanıyor...")}
                {generatingStep === 'composing' && tx("Tasarım oluşturuluyor...")}
              </p>
            </div>

            <div className="w-full max-w-xs space-y-3">
              {(['fetching', 'composing'] as GeneratingStep[]).map((s, i) => {
                const stepIdx = ['fetching', 'composing'].indexOf(generatingStep);
                const done = i < stepIdx || generatingStep === 'done';
                const active = s === generatingStep;
                return (
                  <div key={s} className="flex items-center gap-3">
                    <div className={cn(
                      'w-5 h-5 rounded-full flex items-center justify-center text-xs flex-shrink-0',
                      done ? 'bg-orange-500 text-white' :
                      active ? 'border-2 border-orange-500 animate-pulse' :
                      'border-2 border-gray-700'
                    )}>
                      {done && '✓'}
                    </div>
                    <span className={cn('text-sm', active ? 'text-white' : done ? 'text-gray-400' : 'text-gray-600')}>
                      {s === 'fetching' ? tx("Hero görsel hazırlanıyor") : tx("Tasarım kompozisyonu oluşturuluyor")}
                    </span>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* ── STEP 4: PREVIEW ── */}
        {step === 'preview' && resultImageUrl && postPlan && (
          <div className="space-y-6">
            <div>
              <h2 className="text-2xl font-bold text-white mb-1"><StaticText text={"Görsel Hazır!"} /></h2>
              <p className="text-gray-400 text-sm"><StaticText text={"Instagram'a paylaşmadan önce önizleyin ve indirin."} /></p>
            </div>

            {/* Image preview */}
            <div className="flex justify-center">
              <img
                src={resultImageUrl}
                alt={tx("Generated post")}
                className={cn(
                  'rounded-2xl shadow-2xl border border-gray-700 object-cover',
                  format === '3:4' ? 'max-w-[320px] w-full' : 'max-w-[240px] w-full'
                )}
              />
            </div>

            {/* Verification result — concept mode only */}
            {verification && <VerificationBadge v={verification} />}

            {/* Caption copy */}
            <div className="bg-gray-800/50 border border-gray-700 rounded-xl p-4">
              <div className="flex items-center justify-between mb-2">
                <label className="text-xs font-medium text-gray-400 uppercase tracking-wider"><StaticText text={"Instagram Açıklaması"} /></label>
                <button
                  onClick={() => navigator.clipboard.writeText(postPlan.captionText)}
                  className="text-xs text-orange-400 hover:text-orange-300 transition-colors"
                >
                  <StaticText text={"Kopyala"} /></button>
              </div>
              <p className="text-sm text-gray-300 whitespace-pre-wrap leading-relaxed">{postPlan.captionText}</p>
            </div>

            {/* Actions */}
            <div className="flex gap-3">
              <button
                onClick={handleReset}
                className="px-5 py-3 rounded-xl border border-gray-700 text-gray-300 hover:bg-gray-800 transition-colors text-sm"
              >
                <StaticText text={"Yeni Görsel"} /></button>
              <a
                href={resultImageUrl}
                download="preplarge-post.png"
                target="_blank"
                rel="noopener noreferrer"
                className="flex-1 py-3 rounded-xl bg-orange-500 hover:bg-orange-600 text-white font-semibold text-center transition-colors shadow-lg shadow-orange-900/30"
              >
                <StaticText text={"↓ İndir"} /></a>
            </div>
          </div>
        )}
      </div>

      {/* ── ERROR LOG ─────────────────────────────────────────────────── */}
      {errorLog.length > 0 && (
        <div className="max-w-2xl mx-auto px-4 pb-12 mt-2">
          <div className="bg-gray-900 border border-red-900/50 rounded-2xl overflow-hidden">
            {/* Header */}
            <button
              onClick={() => setErrorLogOpen(o => !o)}
              className="w-full flex items-center justify-between px-5 py-3 hover:bg-gray-800/50 transition-colors"
            >
              <div className="flex items-center gap-2">
                <span className="text-red-400 text-sm">⚠</span>
                <span className="text-sm font-semibold text-gray-300"><StaticText text={"Hata Geçmişi"} /></span>
                <span className="text-xs bg-red-900/60 text-red-300 px-2 py-0.5 rounded-full font-medium">
                  {errorLog.length}
                </span>
              </div>
              <div className="flex items-center gap-3">
                <button
                  onClick={e => { e.stopPropagation(); setErrorLog([]); }}
                  className="text-xs text-gray-600 hover:text-gray-400 transition-colors"
                >
                  <StaticText text={"Temizle"} /></button>
                <svg
                  className={cn('w-4 h-4 text-gray-500 transition-transform', errorLogOpen && 'rotate-180')}
                  viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
                >
                  <path strokeLinecap="round" strokeLinejoin="round" d="M19 9l-7 7-7-7" />
                </svg>
              </div>
            </button>

            {/* Entries */}
            {errorLogOpen && (
              <div className="divide-y divide-gray-800">
                {errorLog.map(entry => (
                  <div key={entry.id} className="px-5 py-4 space-y-2">
                    {/* Top row: time + step badge */}
                    <div className="flex items-center gap-2 flex-wrap">
                      <span className="text-xs text-gray-600 font-mono">{entry.time}</span>
                      <span className={cn(
                        'text-xs font-semibold px-2 py-0.5 rounded-full',
                        entry.step === 'Görsel Oluşturma' ? 'bg-purple-900/60 text-purple-300' :
                        entry.step === 'Plan Oluşturma' ? 'bg-blue-900/60 text-blue-300' :
                        entry.step === 'Referans Analizi' ? 'bg-yellow-900/60 text-yellow-300' :
                        entry.step === 'Pexels Fotoğrafları' ? 'bg-teal-900/60 text-teal-300' :
                        'bg-gray-800 text-gray-400'
                      )}>
                        {tx(entry.step)}
                      </span>
                    </div>

                    {/* Error message */}
                    <p className="text-sm text-red-300 font-mono bg-red-950/30 rounded-lg px-3 py-2 break-all">
                      {entry.message}
                    </p>

                    {/* Hint — what this means and what to do */}
                    <div className="flex gap-2">
                      <span className="text-blue-400 text-xs flex-shrink-0 mt-0.5">→</span>
                      <p className="text-xs text-gray-400 leading-relaxed">{getErrorHint(entry.step, entry.message, tx)}</p>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
