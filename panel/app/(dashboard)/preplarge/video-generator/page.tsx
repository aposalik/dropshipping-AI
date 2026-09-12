'use client';
import { useState, useRef, useEffect, useCallback } from 'react';
import { useTranslation, StaticText } from '@/lib/i18n';
import TopBar from '@/components/TopBar';

// ─── Types ───────────────────────────────────────────────────────────────────

interface ScenePlan {
  scenes: {
    label: string;
    duration: number;
    description: string;
    imagePrompt: string;
    videoPrompt: string;
    narrationTR: string;
  }[];
  totalDuration: number;
  musicSuggestion: string;
}

interface CostEstimate {
  images: number;
  video: number;
  analysis: number;
  total: number;
  breakdown: string[];
}

interface GenerationProgress {
  step: 'analyze' | 'images' | 'video' | 'compose';
  current: number;
  total: number;
}

interface LibraryItem {
  url: string;
  publicId: string;
  name: string;
  format: string;
  resourceType: string;
}

interface AvatarItem {
  url: string;
  publicId: string;
  name: string;
  format: string;
}

type VideoFormat = '9:16' | '16:9';

type SectionKey = 'avatar' | 'format' | 'duration' | 'library';

// ─── Constants ───────────────────────────────────────────────────────────────

const TEMPLATES = [
  { key: 'warehouse', emoji: '🏭' },
  { key: 'product', emoji: '📦' },
  { key: 'shipping', emoji: '🚚' },
  { key: 'team', emoji: '👥' },
  { key: 'behindScenes', emoji: '🎬' },
] as const;

const TEMPLATE_PROMPTS: Record<string, string> = {
  warehouse: 'PrepLarge deposunun profesyonel bir tanıtım videosu. Geniş depo alanı, düzenli raflar, modern ekipmanlar ve hızlı operasyon süreci gösterilsin. Güvenilir ve profesyonel bir izlenim bıraksın.',
  product: 'Ürün hazırlama sürecini gösteren bir video. Ürünün depoda alınması, kalite kontrolü, özenli paketlenmesi ve etiketlenmesi adım adım gösterilsin. Titiz ve güvenilir bir çalışma vurgulansın.',
  shipping: 'PrepLarge\'ın hızlı kargo avantajını vurgulayan bir video. ABD içi 2-5 günde teslimat, paketlerin kargoya verilme süreci ve mutlu müşteri deneyimi gösterilsin.',
  team: 'PrepLarge ekibini tanıtan bir video. Depo çalışanları, operasyon ekibi ve yöneticiler samimi bir şekilde tanıtılsın. Profesyonel ama samimi bir atmosfer yansıtılsın.',
  behindScenes: 'PrepLarge deposunun kamera arkası videosu. Günlük operasyonlar, sipariş hazırlama süreci, ekip çalışması ve depo atmosferi doğal bir şekilde gösterilsin.',
};

const ANALYSIS_COST = 0.001;

interface ModelOption {
  id: string;
  name: string;
  provider: string;
  costLabel: string;
  costPerUnit: number;
  unit: 'image' | 'second';
  quality: string;
  badge?: string;
  hasAudio?: boolean;
}

const IMAGE_MODELS: ModelOption[] = [
  { id: 'gpt-image', name: 'GPT Image 2', provider: 'OpenAI', costLabel: '$0.08', costPerUnit: 0.08, unit: 'image', quality: 'En iyi kalite, gerçekçi' },
  { id: 'imagen-4-ultra', name: 'Imagen 4 Ultra', provider: 'Replicate', costLabel: '$0.06', costPerUnit: 0.06, unit: 'image', quality: 'Fotogerçekçi' },
  { id: 'fal-flux-pro', name: 'Flux Pro 1.1', provider: 'fal.ai', costLabel: '$0.05', costPerUnit: 0.05, unit: 'image', quality: 'Yüksek kalite' },
  { id: 'fal-flux-dev', name: 'Flux Dev', provider: 'fal.ai', costLabel: '$0.025', costPerUnit: 0.025, unit: 'image', quality: 'İyi kalite' },
  { id: 'fal-flux-schnell', name: 'Flux Schnell', provider: 'fal.ai', costLabel: '$0.003', costPerUnit: 0.003, unit: 'image', quality: 'Hızlı, düşük maliyet' },
  { id: 'imagen-4', name: 'Imagen 4', provider: 'Google', costLabel: '$0.02', costPerUnit: 0.02, unit: 'image', quality: 'İyi kalite' },
  { id: 'imagen-4-fast-muapi', name: 'Imagen 4 Fast', provider: 'MuApi', costLabel: '$0.02', costPerUnit: 0.02, unit: 'image', quality: 'Hızlı, ucuz' },
];

const VIDEO_MODELS: ModelOption[] = [
  { id: 'seedance-2', name: 'Seedance 2.0', provider: 'fal.ai', costLabel: '$0.14/s', costPerUnit: 0.14, unit: 'second', quality: 'En iyi', badge: 'Sesli', hasAudio: true },
  { id: 'kling-1.6-pro', name: 'Kling 1.6 Pro', provider: 'fal.ai', costLabel: '$0.10/s', costPerUnit: 0.10, unit: 'second', quality: 'Yüksek', badge: '+ElevenLabs' },
  { id: 'grok-imagine-video', name: 'Grok Imagine 1.5', provider: 'fal.ai', costLabel: '$0.08/s', costPerUnit: 0.08, unit: 'second', quality: 'İyi', badge: 'Sesli', hasAudio: true },
  { id: 'kling-1.6-std', name: 'Kling 1.6 Std', provider: 'fal.ai', costLabel: '$0.06/s', costPerUnit: 0.06, unit: 'second', quality: 'İyi', badge: '+ElevenLabs' },
  { id: 'minimax', name: 'MiniMax Video', provider: 'fal.ai', costLabel: '$0.05/s', costPerUnit: 0.05, unit: 'second', quality: 'İyi', badge: '+ElevenLabs' },
  { id: 'hailuo', name: 'Hailuo AI', provider: 'fal.ai', costLabel: '$0.05/s', costPerUnit: 0.05, unit: 'second', quality: 'İyi', badge: '+ElevenLabs' },
  { id: 'wan-i2v', name: 'Wan I2V', provider: 'fal.ai', costLabel: '$0.02/s', costPerUnit: 0.02, unit: 'second', quality: 'Hızlı, ucuz', badge: '+ElevenLabs' },
  { id: 'grok-muapi', name: 'Grok I2V (MuApi)', provider: 'MuApi', costLabel: '$0.025/s', costPerUnit: 0.025, unit: 'second', quality: 'İyi', badge: 'Sesli', hasAudio: true },
  { id: 'seedance-pro-fast-muapi', name: 'Seedance Pro Fast', provider: 'MuApi', costLabel: '$0.06/clip', costPerUnit: 0.012, unit: 'second', quality: 'Hızlı' },
  { id: 'runway-act-two-muapi', name: 'Runway Act Two', provider: 'MuApi', costLabel: '$0.07/clip', costPerUnit: 0.014, unit: 'second', quality: 'İyi', badge: 'Yüz transfer' },
];

function estimateCost(
  sceneCount: number,
  totalDuration: number,
  imgModel: ModelOption,
  vidModel: ModelOption,
  tx: (source: string) => string,
): CostEstimate {
  const images = sceneCount * imgModel.costPerUnit;
  const video = totalDuration * vidModel.costPerUnit;
  const analysis = ANALYSIS_COST;
  const total = images + video + analysis;
  return {
    images,
    video,
    analysis,
    total,
    breakdown: [
      `${sceneCount} ${tx('görsel')} × ${imgModel.costLabel} (${imgModel.name}) = $${images.toFixed(3)}`,
      `${totalDuration}${tx('sn')} ${tx('video')} × ${vidModel.costLabel} (${vidModel.name}) = $${video.toFixed(2)}`,
      `${tx('Analiz')}: $${analysis.toFixed(3)}`,
    ],
  };
}

// ─── Collapsible Section ─────────────────────────────────────────────────────

function Section({ title, subtitle, open, onToggle, badge, headerRight, children }: {
  title: string;
  subtitle?: string;
  open: boolean;
  onToggle: () => void;
  badge?: string;
  headerRight?: React.ReactNode;
  children: React.ReactNode;
}) {
  return (
    <div className="s-card" style={{ marginBottom: 16, overflow: 'hidden' }}>
      <div
        role="button"
        tabIndex={0}
        onClick={onToggle}
        onKeyDown={e => { if (e.key === 'Enter' || e.key === ' ') onToggle(); }}
        style={{
          width: '100%', display: 'flex', alignItems: 'center', justifyContent: 'space-between',
          padding: '16px 24px', background: 'transparent', border: 'none', cursor: 'pointer',
          color: 'var(--text)', textAlign: 'left',
        }}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 10, flex: 1 }}>
          <span style={{
            fontSize: 11, fontWeight: 700, display: 'inline-flex', alignItems: 'center',
            justifyContent: 'center', width: 20, height: 20,
            transition: 'transform 0.2s',
            transform: open ? 'rotate(90deg)' : 'rotate(0deg)',
          }}>
            ▶
          </span>
          <div>
            <div style={{ fontSize: 14, fontWeight: 600 }}>{title}</div>
            {subtitle && !open && (
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>{subtitle}</div>
            )}
          </div>
          {badge && !open && (
            <span style={{
              fontSize: 11, fontWeight: 600, padding: '2px 8px', borderRadius: 20,
              background: 'rgba(140,180,61,0.12)', color: 'var(--accent)', border: '1px solid rgba(140,180,61,0.25)',
            }}>
              {badge}
            </span>
          )}
        </div>
        {headerRight && <div onClick={e => e.stopPropagation()}>{headerRight}</div>}
      </div>
      <div style={{
        maxHeight: open ? 1200 : 0,
        opacity: open ? 1 : 0,
        overflow: 'hidden',
        transition: 'max-height 0.3s ease, opacity 0.2s ease',
        padding: open ? '0 24px 20px' : '0 24px 0',
      }}>
        {children}
      </div>
    </div>
  );
}

// ─── Component ───────────────────────────────────────────────────────────────

export default function PreplargeVideoGeneratorPage() {
  const { tx } = useTranslation();
  const { t } = useTranslation();

  // Input state
  const [prompt, setPrompt] = useState('');
  const [format, setFormat] = useState<VideoFormat>('9:16');
  const [duration, setDuration] = useState(15);
  const [selectedTemplate, setSelectedTemplate] = useState<string | null>(null);
  const [uploadedFiles, setUploadedFiles] = useState<File[]>([]);
  const [uploadPreviews, setUploadPreviews] = useState<string[]>([]);
  const [selectedLibraryItems, setSelectedLibraryItems] = useState<string[]>([]);
  const fileInputRef = useRef<HTMLInputElement>(null);

  // Avatar state
  const [avatars, setAvatars] = useState<AvatarItem[]>([]);
  const [avatarLoading, setAvatarLoading] = useState(false);
  const [avatarUploading, setAvatarUploading] = useState(false);
  const [selectedAvatar, setSelectedAvatar] = useState<string | null>(null);
  const avatarInputRef = useRef<HTMLInputElement>(null);

  // Collapsible sections — avatar & format open by default
  const [openSections, setOpenSections] = useState<Record<SectionKey, boolean>>({
    avatar: true, format: true, duration: true, library: false,
  });

  const toggleSection = (key: SectionKey) =>
    setOpenSections(prev => ({ ...prev, [key]: !prev[key] }));

  // Model selection
  const [selectedImageModel, setSelectedImageModel] = useState<ModelOption>(IMAGE_MODELS[0]);
  const [selectedVideoModel, setSelectedVideoModel] = useState<ModelOption>(VIDEO_MODELS[0]);
  const [selectedResolution, setSelectedResolution] = useState('480p');

  // Pipeline state
  const [step, setStep] = useState<'input' | 'estimate' | 'generating' | 'preview'>('input');
  const [scenePlan, setScenePlan] = useState<ScenePlan | null>(null);
  const [costEstimate, setCostEstimate] = useState<CostEstimate | null>(null);
  const [progress, setProgress] = useState<GenerationProgress | null>(null);
  const [generatedVideoUrl, setGeneratedVideoUrl] = useState<string | null>(null);
  const [sceneImages, setSceneImages] = useState<Record<number, string>>({});
  const [sceneVideos, setSceneVideos] = useState<Record<number, string>>({});

  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');

  // Brand library
  const [libraryItems, setLibraryItems] = useState<LibraryItem[]>([]);
  const [libraryLoading, setLibraryLoading] = useState(false);
  const [libraryUploading, setLibraryUploading] = useState(false);
  const libraryInputRef = useRef<HTMLInputElement>(null);

  // ─── Load avatars + library on mount ───

  const loadAvatars = useCallback(async () => {
    setAvatarLoading(true);
    try {
      const res = await fetch('/api/preplarge/avatars');
      const data = await res.json();
      setAvatars(data.items || []);
    } catch {} finally {
      setAvatarLoading(false);
    }
  }, []);

  const loadLibrary = useCallback(async () => {
    setLibraryLoading(true);
    try {
      const res = await fetch('/api/preplarge/library');
      const data = await res.json();
      setLibraryItems(data.items || []);
    } catch {} finally {
      setLibraryLoading(false);
    }
  }, []);

  useEffect(() => { loadAvatars(); loadLibrary(); }, [loadAvatars, loadLibrary]);

  // ─── Avatar CRUD ───

  async function uploadAvatar(files: FileList | null) {
    if (!files?.length) return;
    setAvatarUploading(true);
    setError('');
    try {
      const signRes = await fetch('/api/preplarge/avatars', { method: 'POST' });
      const signData = await signRes.json();
      if (!signRes.ok) throw new Error(signData.error || 'Upload sign failed');

      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('timestamp', String(signData.timestamp));
        fd.append('signature', signData.signature);
        fd.append('api_key', signData.apiKey);
        fd.append('folder', signData.folder);
        const upRes = await fetch(`https://api.cloudinary.com/v1_1/${signData.cloudName}/image/upload`, {
          method: 'POST',
          body: fd,
        });
        const upData = await upRes.json();
        if (upData.secure_url) {
          const newItem: AvatarItem = {
            url: upData.secure_url,
            publicId: upData.public_id,
            name: upData.original_filename || file.name,
            format: upData.format,
          };
          setAvatars(prev => [newItem, ...prev]);
          if (!selectedAvatar) setSelectedAvatar(upData.secure_url);
        }
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setAvatarUploading(false);
      if (avatarInputRef.current) avatarInputRef.current.value = '';
    }
  }

  async function deleteAvatar(publicId: string, url: string) {
    try {
      await fetch(`/api/preplarge/avatars?publicId=${encodeURIComponent(publicId)}`, { method: 'DELETE' });
      setAvatars(prev => prev.filter(a => a.publicId !== publicId));
      if (selectedAvatar === url) setSelectedAvatar(null);
    } catch {}
  }

  // ─── Library CRUD ───

  async function uploadToLibrary(files: FileList | null) {
    if (!files?.length) return;
    setLibraryUploading(true);
    setError('');
    try {
      const signRes = await fetch('/api/preplarge/library', { method: 'POST' });
      const signData = await signRes.json();
      if (!signRes.ok) throw new Error(signData.error || 'Upload sign failed');

      for (const file of Array.from(files)) {
        const fd = new FormData();
        fd.append('file', file);
        fd.append('timestamp', String(signData.timestamp));
        fd.append('signature', signData.signature);
        fd.append('api_key', signData.apiKey);
        fd.append('folder', signData.folder);
        const upRes = await fetch(`https://api.cloudinary.com/v1_1/${signData.cloudName}/auto/upload`, {
          method: 'POST',
          body: fd,
        });
        const upData = await upRes.json();
        if (upData.secure_url) {
          setLibraryItems(prev => [...prev, {
            url: upData.secure_url,
            publicId: upData.public_id,
            name: upData.original_filename || file.name,
            format: upData.format,
            resourceType: upData.resource_type,
          }]);
        }
      }
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLibraryUploading(false);
      if (libraryInputRef.current) libraryInputRef.current.value = '';
    }
  }

  async function deleteFromLibrary(publicId: string) {
    try {
      await fetch(`/api/preplarge/library?publicId=${encodeURIComponent(publicId)}`, { method: 'DELETE' });
      setLibraryItems(prev => prev.filter(item => item.publicId !== publicId));
    } catch {}
  }

  // ─── Handlers ───

  function handleTemplateClick(key: string) {
    if (selectedTemplate === key) {
      setSelectedTemplate(null);
      setPrompt('');
    } else {
      setSelectedTemplate(key);
      setPrompt(tx(TEMPLATE_PROMPTS[key]));
    }
  }

  function handleFileUpload(e: React.ChangeEvent<HTMLInputElement>) {
    const files = Array.from(e.target.files || []);
    if (!files.length) return;
    setUploadedFiles(prev => [...prev, ...files]);
    files.forEach(file => {
      const reader = new FileReader();
      reader.onload = () => setUploadPreviews(prev => [...prev, reader.result as string]);
      reader.readAsDataURL(file);
    });
  }

  function removeUpload(index: number) {
    setUploadedFiles(prev => prev.filter((_, i) => i !== index));
    setUploadPreviews(prev => prev.filter((_, i) => i !== index));
  }

  async function analyzePrompt() {
    if (!prompt.trim()) return;
    setLoading(true);
    setError('');
    try {
      let mediaUrls: string[] = [];
      if (uploadedFiles.length > 0) {
        const signRes = await fetch('/api/preplarge/sign-upload', { method: 'POST' });
        const signData = await signRes.json();
        if (!signRes.ok) throw new Error(signData.error || 'Upload sign failed');

        for (const file of uploadedFiles) {
          const fd = new FormData();
          fd.append('file', file);
          fd.append('timestamp', String(signData.timestamp));
          fd.append('signature', signData.signature);
          fd.append('api_key', signData.apiKey);
          fd.append('folder', signData.folder);
          const upRes = await fetch(`https://api.cloudinary.com/v1_1/${signData.cloudName}/auto/upload`, {
            method: 'POST',
            body: fd,
          });
          const upData = await upRes.json();
          if (upData.secure_url) mediaUrls.push(upData.secure_url);
        }
      }

      const res = await fetch('/api/preplarge/analyze-prompt', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          prompt,
          format,
          duration,
          avatarUrl: selectedAvatar,
          mediaUrls,
          libraryUrls: selectedLibraryItems,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Analysis failed');

      setScenePlan(data.scenePlan);
      const est = estimateCost(data.scenePlan.scenes.length, data.scenePlan.totalDuration, selectedImageModel, selectedVideoModel, tx);
      setCostEstimate(est);
      setStep('estimate');
    } catch (e: any) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }

  async function startGeneration() {
    if (!scenePlan) return;
    setStep('generating');
    setError('');
    const images: Record<number, string> = {};
    const videos: Record<number, string> = {};

    try {
      // Step 1: Generate images for each scene
      for (let i = 0; i < scenePlan.scenes.length; i++) {
        setProgress({ step: 'images', current: i + 1, total: scenePlan.scenes.length });
        const scene = scenePlan.scenes[i];
        const res = await fetch('/api/preplarge/generate-image', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            prompt: scene.imagePrompt,
            format,
            model: selectedImageModel.id,
            referenceUrls: selectedLibraryItems,
            avatarUrl: selectedAvatar,
          }),
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error || `Image generation failed for scene ${i + 1}`);
        images[i] = data.url;
        setSceneImages({ ...images });
      }

      // Step 2: Generate videos — submit then poll
      for (let i = 0; i < scenePlan.scenes.length; i++) {
        setProgress({ step: 'video', current: i + 1, total: scenePlan.scenes.length });
        const scene = scenePlan.scenes[i];

        // Submit video job
        const submitRes = await fetch('/api/preplarge/generate-video', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            imageUrl: images[i],
            prompt: scene.videoPrompt,
            duration: scene.duration,
            format,
            model: selectedVideoModel.id,
            narrationTR: scene.narrationTR,
            resolution: selectedResolution,
          }),
        });
        const submitData = await submitRes.json();
        if (!submitRes.ok) throw new Error(submitData.error || `Video submit failed for scene ${i + 1}`);

        if (submitData.status !== 'IN_QUEUE') {
          throw new Error(submitData.error || `Unexpected submit status: ${submitData.status}`);
        }

        // Poll until complete
        const params = new URLSearchParams({
          requestId: submitData.requestId,
          ...(submitData.statusUrl && { statusUrl: submitData.statusUrl }),
          ...(submitData.responseUrl && { responseUrl: submitData.responseUrl }),
          model: submitData.model || '',
          videoModel: submitData.videoModel || selectedVideoModel.id,
          durationSec: String(scene.duration),
          resolution: submitData.resolution || '480p',
          ...(submitData.provider && { provider: submitData.provider }),
        });

        let videoUrl = '';
        for (let attempt = 0; attempt < 120; attempt++) {
          await new Promise(r => setTimeout(r, 5000));
          const pollRes = await fetch(`/api/preplarge/generate-video?${params.toString()}`);
          const pollData = await pollRes.json();

          if (pollData.status === 'COMPLETED' && pollData.videoUrl) {
            videoUrl = pollData.videoUrl;
            break;
          }
          if (pollData.status === 'FAILED') {
            throw new Error(pollData.error || `Video generation failed for scene ${i + 1}`);
          }
          // IN_QUEUE or IN_PROGRESS — keep polling
        }

        if (!videoUrl) throw new Error(`Video generation timed out for scene ${i + 1}`);

        // For non-audio models, add Turkish voiceover via ElevenLabs + ffmpeg
        if (!selectedVideoModel.hasAudio && scene.narrationTR) {
          const voRes = await fetch('/api/preplarge/add-voiceover', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ videoUrl, narrationTR: scene.narrationTR }),
          });
          const voData = await voRes.json();
          if (voRes.ok && voData.url) {
            videoUrl = voData.url;
          }
        }

        videos[i] = videoUrl;
        setSceneVideos({ ...videos });
      }

      // Step 3: Merge all clips
      setProgress({ step: 'compose', current: 1, total: 1 });
      const clipUrls = scenePlan.scenes.map((_, i) => videos[i]).filter(Boolean);
      const mergeRes = await fetch('/api/preplarge/merge-video', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clipUrls, format }),
      });
      const mergeData = await mergeRes.json();
      if (!mergeRes.ok) throw new Error(mergeData.error || 'Video merge failed');

      setGeneratedVideoUrl(mergeData.url);
      setStep('preview');
    } catch (e: any) {
      setError(e.message);
      setStep('estimate');
    } finally {
      setProgress(null);
    }
  }

  function reset() {
    setStep('input');
    setPrompt('');
    setFormat('9:16');
    setDuration(15);
    setSelectedTemplate(null);
    setUploadedFiles([]);
    setUploadPreviews([]);
    setSelectedLibraryItems([]);
    setSelectedAvatar(null);
    setScenePlan(null);
    setCostEstimate(null);
    setProgress(null);
    setGeneratedVideoUrl(null);
    setSceneImages({});
    setSceneVideos({});
    setError('');
  }

  // ─── Scene manipulation helpers ───

  function updateScenePlan(updater: (scenes: ScenePlan['scenes']) => ScenePlan['scenes']) {
    if (!scenePlan) return;
    const newScenes = updater([...scenePlan.scenes]);
    const newDuration = newScenes.reduce((sum, s) => sum + s.duration, 0);
    const updated = { ...scenePlan, scenes: newScenes, totalDuration: newDuration };
    setScenePlan(updated);
    setCostEstimate(estimateCost(newScenes.length, newDuration, selectedImageModel, selectedVideoModel, tx));
  }

  function deleteScene(idx: number) {
    updateScenePlan(scenes => scenes.filter((_, i) => i !== idx));
  }

  function mergeScenes(idx: number) {
    updateScenePlan(scenes => {
      if (idx >= scenes.length - 1) return scenes;
      const a = scenes[idx];
      const b = scenes[idx + 1];
      const merged = {
        label: `${a.label} + ${b.label}`,
        duration: a.duration + b.duration,
        description: `${a.description} ${b.description}`,
        imagePrompt: `${a.imagePrompt}. Then transition to: ${b.imagePrompt}`,
        videoPrompt: `${a.videoPrompt}. Then: ${b.videoPrompt}`,
        narrationTR: [a.narrationTR, b.narrationTR].filter(Boolean).join(' '),
      };
      const result = [...scenes];
      result.splice(idx, 2, merged);
      return result;
    });
  }

  function moveScene(idx: number, dir: -1 | 1) {
    updateScenePlan(scenes => {
      const target = idx + dir;
      if (target < 0 || target >= scenes.length) return scenes;
      const result = [...scenes];
      [result[idx], result[target]] = [result[target], result[idx]];
      return result;
    });
  }

  function setSceneDuration(idx: number, dur: number) {
    updateScenePlan(scenes => {
      const result = [...scenes];
      result[idx] = { ...result[idx], duration: Math.max(2, Math.min(dur, 15)) };
      return result;
    });
  }

  const [editingDuration, setEditingDuration] = useState<number | null>(null);

  const stepLabels: Record<string, string> = {
    analyze: t('preplarge.stepAnalyze'),
    images: t('preplarge.stepImages'),
    video: t('preplarge.stepVideo'),
    compose: t('preplarge.stepCompose'),
  };

  return (
    <div>
      <TopBar title={t('preplarge.title')} subtitle={t('preplarge.subtitle')} />
      <div style={{ padding: 24, maxWidth: 900, margin: '0 auto' }}>
        <div style={{ marginBottom: 16, textAlign: 'right' }}>
          <a href="/preplarge/smart-video" style={{ fontSize: 12, color: 'var(--accent)', fontWeight: 600, textDecoration: 'none' }}>
            ⚡ Smart Mod (Stok Öncelikli, Düşük Maliyet) →
          </a>
        </div>

        {error && (
          <div className="rounded-xl p-4 mb-6 text-sm flex items-center" style={{ background: 'var(--danger-light)', border: '1px solid rgba(239,68,68,0.3)', color: 'var(--danger)' }}>
            {error}
            <button onClick={() => setError('')} className="s-btn s-btn-ghost s-btn-xs ml-3">×</button>
          </div>
        )}

        {/* ─── INPUT STEP ─── */}
        {step === 'input' && (
          <>
            {/* Template Picker — always visible, not collapsible */}
            <div className="s-card" style={{ padding: 24, marginBottom: 16 }}>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}>{t('preplarge.templates')}</div>
              <div className="flex gap-2 flex-wrap">
                {TEMPLATES.map(({ key, emoji }) => (
                  <button
                    key={key}
                    onClick={() => handleTemplateClick(key)}
                    className="s-pill"
                    data-active={selectedTemplate === key}
                    style={selectedTemplate === key ? { background: 'var(--accent)', color: 'var(--accent-text)', borderColor: 'var(--accent)' } : {}}
                  >
                    {emoji} {t(`preplarge.template${key.charAt(0).toUpperCase() + key.slice(1)}` as any)}
                  </button>
                ))}
              </div>
            </div>

            {/* Prompt Box — always visible */}
            <div className="s-card" style={{ padding: 24, marginBottom: 16 }}>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 8 }}>{t('preplarge.prompt')}</div>
              <textarea
                value={prompt}
                onChange={e => { setPrompt(e.target.value); setSelectedTemplate(null); }}
                placeholder={t('preplarge.promptPlaceholder')}
                rows={5}
                className="s-input"
                style={{ width: '100%', resize: 'vertical', lineHeight: 1.6, boxSizing: 'border-box' }}
              />
            </div>

            {/* Media Upload — plain card, no toggle */}
            <div className="s-card" style={{ padding: 24, marginBottom: 16 }}>
              <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 4 }}>{t('preplarge.uploadMedia')}</div>
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>{t('preplarge.uploadHint')}</div>

              <input
                ref={fileInputRef}
                type="file"
                accept="image/*,video/*"
                multiple
                onChange={handleFileUpload}
                style={{ display: 'none' }}
              />

              <div className="flex gap-3 flex-wrap">
                {uploadPreviews.map((preview, i) => (
                  <div key={i} style={{ position: 'relative', width: 80, height: 80, borderRadius: 8, overflow: 'hidden', border: '1px solid var(--border)' }}>
                    {uploadedFiles[i]?.type.startsWith('video') ? (
                      <video src={preview} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    ) : (
                      <img src={preview} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                    )}
                    <button
                      onClick={() => removeUpload(i)}
                      style={{
                        position: 'absolute', top: 2, right: 2,
                        width: 20, height: 20, borderRadius: '50%',
                        background: 'rgba(0,0,0,0.7)', color: '#fff',
                        border: 'none', cursor: 'pointer', fontSize: 12,
                        display: 'flex', alignItems: 'center', justifyContent: 'center',
                      }}
                    >
                      ×
                    </button>
                  </div>
                ))}
                <button
                  onClick={() => fileInputRef.current?.click()}
                  style={{
                    width: 80, height: 80, borderRadius: 8,
                    border: '2px dashed var(--border)', background: 'transparent',
                    color: 'var(--text-muted)', cursor: 'pointer', fontSize: 24,
                    display: 'flex', alignItems: 'center', justifyContent: 'center',
                  }}
                >
                  +
                </button>
              </div>
            </div>

            {/* ─── Avatar Section ─── */}
            <Section
              title={t('preplarge.avatar')}
              subtitle={selectedAvatar ? t('preplarge.avatarSelected') : undefined}
              open={openSections.avatar}
              onToggle={() => toggleSection('avatar')}
              badge={selectedAvatar ? '1' : undefined}
              headerRight={
                <>
                  <input
                    ref={avatarInputRef}
                    type="file"
                    accept="image/*"
                    onChange={e => uploadAvatar(e.target.files)}
                    style={{ display: 'none' }}
                  />
                  <button
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={avatarUploading}
                    className="s-btn s-btn-accent-outline s-btn-sm"
                  >
                    {avatarUploading ? tx("Yükleniyor...") : tx('+ Yükle')}
                  </button>
                </>
              }
            >
              <div style={{ fontSize: 12, color: 'var(--text-muted)', marginBottom: 12 }}>
                {t('preplarge.avatarHint')}
              </div>

              {avatarLoading ? (
                <div style={{ padding: '16px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                  <StaticText text="Yükleniyor..." /></div>
              ) : avatars.length === 0 ? (
                <div
                  onClick={() => avatarInputRef.current?.click()}
                  style={{
                    padding: '28px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13,
                    border: '2px dashed var(--border)', borderRadius: 10, cursor: 'pointer',
                    transition: 'border-color 0.15s',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.borderColor = 'var(--accent)')}
                  onMouseLeave={e => (e.currentTarget.style.borderColor = 'var(--border)')}
                >
                  <div style={{ fontSize: 28, marginBottom: 6 }}>🧑</div>
                  {t('preplarge.noAvatars')}
                </div>
              ) : (
                <div className="flex gap-3 flex-wrap">
                  {avatars.map(av => (
                    <div key={av.publicId} style={{ position: 'relative' }}>
                      <button
                        onClick={() => setSelectedAvatar(selectedAvatar === av.url ? null : av.url)}
                        style={{
                          width: 72, height: 72, borderRadius: '50%', overflow: 'hidden', padding: 0,
                          border: selectedAvatar === av.url ? '3px solid var(--accent)' : '2px solid var(--border)',
                          cursor: 'pointer', background: 'var(--bg)',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          transition: 'border-color 0.15s, transform 0.15s',
                          transform: selectedAvatar === av.url ? 'scale(1.08)' : 'scale(1)',
                        }}
                      >
                        <img src={av.url} alt={av.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      </button>
                      {selectedAvatar === av.url && (
                        <div style={{
                          position: 'absolute', top: -2, right: -2,
                          width: 20, height: 20, borderRadius: '50%',
                          background: 'var(--accent)', color: '#fff',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          fontSize: 12, fontWeight: 700,
                        }}>
                          ✓
                        </div>
                      )}
                      <button
                        onClick={(e) => { e.stopPropagation(); deleteAvatar(av.publicId, av.url); }}
                        style={{
                          position: 'absolute', bottom: 0, right: -2,
                          width: 18, height: 18, borderRadius: '50%',
                          background: 'rgba(239,68,68,0.9)', color: '#fff',
                          border: 'none', cursor: 'pointer', fontSize: 10,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                        }}
                        title={tx("Sil")}
                      >
                        ×
                      </button>
                      <div style={{ fontSize: 9, color: 'var(--text-muted)', textAlign: 'center', marginTop: 4, maxWidth: 72, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {av.name}
                      </div>
                    </div>
                  ))}
                  <button
                    onClick={() => avatarInputRef.current?.click()}
                    disabled={avatarUploading}
                    style={{
                      width: 72, height: 72, borderRadius: '50%',
                      border: '2px dashed var(--border)', background: 'transparent',
                      color: 'var(--text-muted)', cursor: 'pointer', fontSize: 22,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}
                  >
                    +
                  </button>
                </div>
              )}
            </Section>

            {/* ─── Format Selector ─── */}
            <Section
              title={t('preplarge.format')}
              open={openSections.format}
              onToggle={() => toggleSection('format')}
              badge={format}
            >
              <div className="flex gap-3">
                {([
                  { val: '9:16' as VideoFormat, label: t('preplarge.formatInstagram'), icon: '📱' },
                  { val: '16:9' as VideoFormat, label: t('preplarge.formatYoutube'), icon: '🖥️' },
                ] as const).map(f => (
                  <button
                    key={f.val}
                    onClick={() => setFormat(f.val)}
                    style={{
                      flex: 1, padding: '14px 16px', borderRadius: 10, cursor: 'pointer',
                      border: format === f.val ? '2px solid var(--accent)' : '1px solid var(--border)',
                      background: format === f.val ? 'rgba(140,180,61,0.08)' : 'transparent',
                      color: 'var(--text)', fontSize: 14,
                      fontWeight: format === f.val ? 600 : 400, textAlign: 'center',
                    }}
                  >
                    <div style={{ fontSize: 24, marginBottom: 4 }}>{f.icon}</div>
                    {f.label}
                  </button>
                ))}
              </div>
            </Section>

            {/* ─── Duration Selector ─── */}
            <Section
              title={t('preplarge.duration')}
              open={openSections.duration}
              onToggle={() => toggleSection('duration')}
              badge={`${duration}s`}
            >
              <div className="flex gap-2 flex-wrap">
                {[10, 15, 20, 25, 30, 35].map(sec => (
                  <button
                    key={sec}
                    onClick={() => setDuration(sec)}
                    style={{
                      padding: '10px 18px', borderRadius: 10, cursor: 'pointer',
                      border: duration === sec ? '2px solid var(--accent)' : '1px solid var(--border)',
                      background: duration === sec ? 'rgba(140,180,61,0.08)' : 'transparent',
                      color: 'var(--text)', fontSize: 14,
                      fontWeight: duration === sec ? 600 : 400, minWidth: 64, textAlign: 'center',
                    }}
                  >
                    {sec}s
                  </button>
                ))}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 8 }}>
                {t('preplarge.durationHint')}
              </div>
            </Section>

            {/* ─── Brand Library ─── */}
            <Section
              title={t('preplarge.brandLibrary')}
              subtitle={t('preplarge.brandLibraryHint')}
              open={openSections.library}
              onToggle={() => toggleSection('library')}
              badge={selectedLibraryItems.length > 0 ? String(selectedLibraryItems.length) : undefined}
              headerRight={
                <>
                  <input
                    ref={libraryInputRef}
                    type="file"
                    accept="image/*,video/*,.pdf,.svg"
                    multiple
                    onChange={e => uploadToLibrary(e.target.files)}
                    style={{ display: 'none' }}
                  />
                  <button
                    onClick={() => libraryInputRef.current?.click()}
                    disabled={libraryUploading}
                    className="s-btn s-btn-accent-outline s-btn-sm"
                  >
                    {libraryUploading ? tx("Yükleniyor...") : tx('+ Yükle')}
                  </button>
                </>
              }
            >
              {libraryLoading ? (
                <div style={{ padding: '20px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
                  <StaticText text="Yükleniyor..." /></div>
              ) : libraryItems.length === 0 ? (
                <div
                  onClick={() => libraryInputRef.current?.click()}
                  style={{
                    padding: '28px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13,
                    border: '2px dashed var(--border)', borderRadius: 10, cursor: 'pointer',
                    transition: 'border-color 0.15s',
                  }}
                  onMouseEnter={e => (e.currentTarget.style.borderColor = 'var(--accent)')}
                  onMouseLeave={e => (e.currentTarget.style.borderColor = 'var(--border)')}
                >
                  <div style={{ fontSize: 28, marginBottom: 6 }}>📁</div>
                  {t('preplarge.noLibrary')}
                  <div style={{ fontSize: 11, marginTop: 4 }}><StaticText text={"Logo, banner ve marka materyallerini buraya yükleyin"} /></div>
                </div>
              ) : (
                <div className="flex gap-3 flex-wrap">
                  {libraryItems.map(item => (
                    <div key={item.publicId} style={{ position: 'relative' }}>
                      <button
                        onClick={() => {
                          setSelectedLibraryItems(prev =>
                            prev.includes(item.url) ? prev.filter(u => u !== item.url) : [...prev, item.url]
                          );
                        }}
                        style={{
                          width: 80, height: 80, borderRadius: 8, overflow: 'hidden', padding: 0,
                          border: selectedLibraryItems.includes(item.url) ? '2px solid var(--accent)' : '1px solid var(--border)',
                          cursor: 'pointer', background: 'var(--bg)',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                        }}
                      >
                        <img src={item.url} alt={item.name} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                      </button>
                      {selectedLibraryItems.includes(item.url) && (
                        <div style={{
                          position: 'absolute', top: -4, right: -4,
                          width: 18, height: 18, borderRadius: '50%',
                          background: 'var(--accent)', color: '#fff',
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                          fontSize: 11, fontWeight: 700,
                        }}>
                          ✓
                        </div>
                      )}
                      <button
                        onClick={(e) => { e.stopPropagation(); deleteFromLibrary(item.publicId); }}
                        style={{
                          position: 'absolute', bottom: -4, right: -4,
                          width: 18, height: 18, borderRadius: '50%',
                          background: 'rgba(239,68,68,0.9)', color: '#fff',
                          border: 'none', cursor: 'pointer', fontSize: 10,
                          display: 'flex', alignItems: 'center', justifyContent: 'center',
                        }}
                        title={tx("Sil")}
                      >
                        ×
                      </button>
                      <div style={{ fontSize: 9, color: 'var(--text-muted)', textAlign: 'center', marginTop: 2, maxWidth: 80, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap' }}>
                        {item.name}
                      </div>
                    </div>
                  ))}
                  <button
                    onClick={() => libraryInputRef.current?.click()}
                    disabled={libraryUploading}
                    style={{
                      width: 80, height: 80, borderRadius: 8,
                      border: '2px dashed var(--border)', background: 'transparent',
                      color: 'var(--text-muted)', cursor: 'pointer', fontSize: 24,
                      display: 'flex', alignItems: 'center', justifyContent: 'center',
                    }}
                  >
                    +
                  </button>
                </div>
              )}
            </Section>

            {/* Generate Button */}
            <button
              onClick={analyzePrompt}
              disabled={loading || !prompt.trim()}
              className="s-btn s-btn-primary"
              style={{ width: '100%', padding: '14px 0', fontSize: 15, fontWeight: 600 }}
            >
              {loading ? t('preplarge.estimating') : `${t('preplarge.costEstimate')} & ${t('preplarge.prompt')}`}
            </button>
          </>
        )}

        {/* ─── COST ESTIMATE STEP ─── */}
        {step === 'estimate' && scenePlan && costEstimate && (
          <>
            <div className="s-card" style={{ padding: 24, marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <div>
                  <div style={{ fontSize: 16, fontWeight: 700 }}><StaticText text={"Sahne Planı"} /></div>
                  <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 4 }}>
                    {scenePlan.scenes.length} {t('preplarge.scenes')} · {scenePlan.totalDuration}s {t('preplarge.duration')}
                  </div>
                </div>
                <button onClick={reset} className="s-btn s-btn-ghost s-btn-sm">
                  {t('common.back')}
                </button>
              </div>

              <div style={{ display: 'flex', flexDirection: 'column', gap: 4 }}>
                {scenePlan.scenes.map((scene, i) => (
                  <div key={i}>
                    <div
                      style={{
                        padding: '12px 14px', borderRadius: 10,
                        border: '1px solid var(--border)', background: 'var(--bg)',
                      }}
                    >
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginBottom: 6 }}>
                        {/* Move arrows */}
                        <div style={{ display: 'flex', flexDirection: 'column', gap: 1 }}>
                          <button
                            onClick={() => moveScene(i, -1)}
                            disabled={i === 0}
                            style={{
                              width: 18, height: 14, border: 'none', background: 'transparent', cursor: i === 0 ? 'default' : 'pointer',
                              color: i === 0 ? 'var(--border)' : 'var(--text-muted)', fontSize: 10, padding: 0,
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                            }}
                            title={tx("Yukarı taşı")}
                          >▲</button>
                          <button
                            onClick={() => moveScene(i, 1)}
                            disabled={i === scenePlan.scenes.length - 1}
                            style={{
                              width: 18, height: 14, border: 'none', background: 'transparent',
                              cursor: i === scenePlan.scenes.length - 1 ? 'default' : 'pointer',
                              color: i === scenePlan.scenes.length - 1 ? 'var(--border)' : 'var(--text-muted)', fontSize: 10, padding: 0,
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                            }}
                            title={tx("Aşağı taşı")}
                          >▼</button>
                        </div>

                        <span style={{ fontWeight: 700, fontSize: 13 }}><StaticText text="Sahne" />{' '}{i + 1}</span>

                        {/* Editable duration */}
                        {editingDuration === i ? (
                          <input
                            type="number"
                            min={2}
                            max={15}
                            defaultValue={scene.duration}
                            autoFocus
                            onBlur={e => { setSceneDuration(i, Number(e.target.value) || scene.duration); setEditingDuration(null); }}
                            onKeyDown={e => { if (e.key === 'Enter') { setSceneDuration(i, Number((e.target as HTMLInputElement).value) || scene.duration); setEditingDuration(null); } }}
                            style={{
                              width: 42, fontSize: 11, padding: '2px 6px', borderRadius: 6,
                              border: '1px solid var(--accent)', background: 'var(--surface)', color: 'var(--text)',
                              textAlign: 'center', outline: 'none',
                            }}
                          />
                        ) : (
                          <button
                            onClick={() => setEditingDuration(i)}
                            title={tx("Süreyi düzenle")}
                            style={{
                              fontSize: 11, color: 'var(--text-muted)', background: 'var(--surface)', padding: '2px 8px',
                              borderRadius: 20, border: '1px solid var(--border)', cursor: 'pointer',
                            }}
                          >
                            {scene.duration}s
                          </button>
                        )}

                        <span style={{ fontSize: 12, fontWeight: 600, color: 'var(--accent)', flex: 1 }}>{scene.label}</span>

                        {/* Delete button */}
                        {scenePlan.scenes.length > 1 && (
                          <button
                            onClick={() => deleteScene(i)}
                            title={tx("Sahneyi sil")}
                            style={{
                              width: 24, height: 24, borderRadius: 6, border: 'none', cursor: 'pointer',
                              background: 'transparent', color: 'var(--text-muted)', fontSize: 14,
                              display: 'flex', alignItems: 'center', justifyContent: 'center',
                            }}
                            onMouseEnter={e => { e.currentTarget.style.color = '#ef4444'; e.currentTarget.style.background = 'rgba(239,68,68,0.1)'; }}
                            onMouseLeave={e => { e.currentTarget.style.color = 'var(--text-muted)'; e.currentTarget.style.background = 'transparent'; }}
                          >×</button>
                        )}
                      </div>

                      <div style={{ fontSize: 13, color: 'var(--text-muted)', lineHeight: 1.5, paddingLeft: 24 }}>
                        {scene.description}
                      </div>
                      {scene.narrationTR && (
                        <div style={{ marginTop: 6, marginLeft: 24, fontSize: 12, fontStyle: 'italic', color: 'var(--text)', padding: '6px 10px', background: 'rgba(140,180,61,0.06)', borderRadius: 6, border: '1px solid rgba(140,180,61,0.15)' }}>
                          🎙️ "{scene.narrationTR}"
                        </div>
                      )}
                    </div>

                    {/* Merge button between scenes */}
                    {i < scenePlan.scenes.length - 1 && (
                      <div style={{ display: 'flex', justifyContent: 'center', padding: '2px 0' }}>
                        <button
                          onClick={() => mergeScenes(i)}
                          title={`${tx('Sahne')} ${i + 1} ${tx('ve')} ${i + 2} ${tx('birleştir')}`}
                          style={{
                            fontSize: 10, color: 'var(--text-muted)', background: 'transparent', border: '1px dashed var(--border)',
                            borderRadius: 6, padding: '2px 10px', cursor: 'pointer', display: 'flex', alignItems: 'center', gap: 4,
                          }}
                          onMouseEnter={e => { e.currentTarget.style.borderColor = 'var(--accent)'; e.currentTarget.style.color = 'var(--accent)'; }}
                          onMouseLeave={e => { e.currentTarget.style.borderColor = 'var(--border)'; e.currentTarget.style.color = 'var(--text-muted)'; }}
                        >
                          <StaticText text={"⟷ Birleştir"} /></button>
                      </div>
                    )}
                  </div>
                ))}
              </div>

              {scenePlan.musicSuggestion && (
                <div style={{ marginTop: 12, fontSize: 12, color: 'var(--text-muted)', padding: '8px 12px', background: 'var(--bg)', borderRadius: 8, border: '1px solid var(--border)' }}>
                  🎵 <strong><StaticText text={"Müzik:"} /></strong> {scenePlan.musicSuggestion}
                </div>
              )}
            </div>

            {/* ─── Model Selection (compact) ─── */}
            <div className="s-card" style={{ padding: 24, marginBottom: 16 }}>
              <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 14 }}><StaticText text={"Model Seçimi"} /></div>

              <div style={{ marginBottom: 14 }}>
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: 'var(--text-muted)' }}><StaticText text={"Görsel"} /></div>
                <div className="flex gap-2 flex-wrap">
                  {IMAGE_MODELS.map(m => {
                    const sel = selectedImageModel.id === m.id;
                    return (
                      <button
                        key={m.id}
                        onClick={() => {
                          setSelectedImageModel(m);
                          if (scenePlan) setCostEstimate(estimateCost(scenePlan.scenes.length, scenePlan.totalDuration, m, selectedVideoModel, tx));
                        }}
                        title={`${m.provider} · ${tx(m.quality)}`}
                        style={{
                          padding: '6px 12px', borderRadius: 8, cursor: 'pointer', fontSize: 12,
                          border: sel ? '2px solid var(--accent)' : '1px solid var(--border)',
                          background: sel ? 'rgba(140,180,61,0.1)' : 'transparent',
                          color: 'var(--text)', fontWeight: sel ? 600 : 400,
                          display: 'flex', alignItems: 'center', gap: 6,
                        }}
                      >
                        <span>{m.name}</span>
                        <span style={{ fontSize: 10, color: sel ? 'var(--accent)' : 'var(--text-muted)', fontWeight: 600 }}>{m.costLabel}</span>
                      </button>
                    );
                  })}
                </div>
              </div>

              <div>
                <div style={{ fontSize: 12, fontWeight: 600, marginBottom: 6, color: 'var(--text-muted)' }}><StaticText text={"Video"} /></div>
                <div className="flex gap-2 flex-wrap">
                  {VIDEO_MODELS.map(m => {
                    const sel = selectedVideoModel.id === m.id;
                    return (
                      <button
                        key={m.id}
                        onClick={() => {
                          setSelectedVideoModel(m);
                          if (scenePlan) setCostEstimate(estimateCost(scenePlan.scenes.length, scenePlan.totalDuration, selectedImageModel, m, tx));
                        }}
                        title={`${m.provider} · ${tx(m.quality)}`}
                        style={{
                          padding: '6px 12px', borderRadius: 8, cursor: 'pointer', fontSize: 12,
                          border: sel ? '2px solid var(--accent)' : '1px solid var(--border)',
                          background: sel ? 'rgba(140,180,61,0.1)' : 'transparent',
                          color: 'var(--text)', fontWeight: sel ? 600 : 400,
                          display: 'flex', alignItems: 'center', gap: 6,
                        }}
                      >
                        <span>{m.name}</span>
                        {m.badge && <span style={{ fontSize: 9, padding: '1px 5px', borderRadius: 6, background: 'rgba(16,185,129,0.15)', color: '#10b981', fontWeight: 600 }}>{tx(m.badge)}</span>}
                        <span style={{ fontSize: 10, color: sel ? 'var(--accent)' : 'var(--text-muted)', fontWeight: 600 }}>{m.costLabel}</span>
                      </button>
                    );
                  })}
                </div>
                {selectedVideoModel.id === 'grok-muapi' && (
                  <div style={{ marginTop: 8, display: 'flex', gap: 6, alignItems: 'center' }}>
                    <span style={{ fontSize: 11, fontWeight: 600, color: 'var(--text-muted)' }}><StaticText text={"Çözünürlük:"} /></span>
                    {[{ v: '480p', cost: '$0.025/s' }, { v: '720p', cost: '$0.05/s' }].map(r => (
                      <button
                        key={r.v}
                        onClick={() => setSelectedResolution(r.v)}
                        style={{
                          padding: '4px 12px', borderRadius: 6, fontSize: 11, fontWeight: 600, cursor: 'pointer',
                          border: `1.5px solid ${selectedResolution === r.v ? 'var(--accent)' : 'var(--border)'}`,
                          background: selectedResolution === r.v ? 'rgba(140,180,61,0.1)' : 'transparent',
                          color: selectedResolution === r.v ? 'var(--accent)' : 'var(--text)',
                        }}
                      >
                        {r.v} — {r.cost}
                      </button>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="s-card" style={{ padding: 24, marginBottom: 16 }}>
              <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 14 }}>{t('preplarge.costEstimate')}</div>
              <div style={{ display: 'flex', flexDirection: 'column', gap: 6 }}>
                {costEstimate.breakdown.map((line, i) => (
                  <div key={i} style={{ fontSize: 13, color: 'var(--text-muted)', display: 'flex', justifyContent: 'space-between' }}>
                    <span>{line.split('=')[0].trim()}</span>
                    <span style={{ fontWeight: 600, color: 'var(--text)' }}>{line.split('=')[1]?.trim()}</span>
                  </div>
                ))}
              </div>
              <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
                <span style={{ fontSize: 14, fontWeight: 600 }}><StaticText text={"Toplam"} /></span>
                <span style={{ fontSize: 20, fontWeight: 700, color: 'var(--accent)' }}>
                  ${costEstimate.total.toFixed(2)}
                </span>
              </div>
            </div>

            <button
              onClick={startGeneration}
              className="s-btn s-btn-primary"
              style={{ width: '100%', padding: '14px 0', fontSize: 15, fontWeight: 600 }}
            >
              {t('preplarge.approve')}
            </button>
          </>
        )}

        {/* ─── GENERATING STEP ─── */}
        {step === 'generating' && progress && (
          <div className="s-card" style={{ padding: 40, textAlign: 'center' }}>
            <div className="w-12 h-12 rounded-full border-3 animate-spin mx-auto mb-6" style={{ borderColor: 'var(--border)', borderTopColor: 'var(--accent)' }} />
            <div style={{ fontSize: 16, fontWeight: 600, marginBottom: 8 }}>{t('preplarge.generating')}</div>
            <div style={{ fontSize: 14, color: 'var(--text-muted)', marginBottom: 16 }}>
              {t('preplarge.generatingStep')} {progress.current}/{progress.total}: {stepLabels[progress.step]}
            </div>

            {Object.keys(sceneImages).length > 0 && (
              <div className="flex gap-3 justify-center flex-wrap" style={{ marginTop: 16 }}>
                {Object.entries(sceneImages).map(([idx, url]) => (
                  <div key={idx} style={{ width: 64, height: format === '9:16' ? 114 : 36, borderRadius: 6, overflow: 'hidden', border: '1px solid var(--border)' }}>
                    <img src={url} alt={`${tx("Scene")} ${Number(idx) + 1}`} style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                  </div>
                ))}
              </div>
            )}
          </div>
        )}

        {/* ─── PREVIEW STEP ─── */}
        {step === 'preview' && generatedVideoUrl && (
          <>
            <div className="s-card" style={{ padding: 24, marginBottom: 16 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 16 }}>
                <div style={{ fontSize: 16, fontWeight: 700 }}>{t('preplarge.preview')}</div>
                <button onClick={reset} className="s-btn s-btn-ghost s-btn-sm">
                  {t('preplarge.newVideo')}
                </button>
              </div>
              <div style={{
                borderRadius: 12, overflow: 'hidden', border: '1px solid var(--border)',
                maxWidth: format === '9:16' ? 360 : '100%',
                margin: '0 auto',
                aspectRatio: format === '9:16' ? '9/16' : '16/9',
              }}>
                <video
                  src={generatedVideoUrl}
                  controls
                  style={{ width: '100%', height: '100%', objectFit: 'contain', background: '#000' }}
                />
              </div>
            </div>

            {scenePlan && (
              <div className="s-card" style={{ padding: 24, marginBottom: 16 }}>
                <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 12 }}><StaticText text={"Sahne Detayları"} /></div>
                <div className="flex gap-3 flex-wrap">
                  {scenePlan.scenes.map((scene, i) => (
                    <div key={i} style={{ width: format === '9:16' ? 80 : 120, textAlign: 'center' }}>
                      {sceneImages[i] && (
                        <div style={{ borderRadius: 6, overflow: 'hidden', border: '1px solid var(--border)', marginBottom: 4, aspectRatio: format }}>
                          <img src={sceneImages[i]} alt="" style={{ width: '100%', height: '100%', objectFit: 'cover' }} />
                        </div>
                      )}
                      <div style={{ fontSize: 10, color: 'var(--text-muted)' }}>{scene.label} · {scene.duration}s</div>
                    </div>
                  ))}
                </div>
              </div>
            )}

            <a
              href={generatedVideoUrl}
              download={`preplarge-video-${Date.now()}.mp4`}
              className="s-btn s-btn-primary"
              style={{ width: '100%', padding: '14px 0', fontSize: 15, fontWeight: 600, display: 'block', textAlign: 'center', textDecoration: 'none' }}
            >
              {t('preplarge.download')}
            </a>
          </>
        )}
      </div>
    </div>
  );
}
