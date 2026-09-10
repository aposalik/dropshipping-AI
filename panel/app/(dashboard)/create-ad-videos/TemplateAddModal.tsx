'use client';
import { useState, useRef } from 'react';
import { StaticText, useTranslation } from '@/lib/i18n';
import { IMAGE_MODELS, VIDEO_MODELS } from './videoModels';

const CATEGORIES = [
  { id: 'ugc',          label: 'UGC' },
  { id: 'product_shot', label: 'Product Shot' },
  { id: 'motion',       label: 'Motion' },
  { id: 'ads',          label: 'Ads' },
  { id: 'posters',      label: 'Posters' },
];

// A minimal starter workflow_json — admin should edit
const STARTER_WORKFLOW = JSON.stringify({
  version: 1,
  aspectRatio: '9:16',
  scenes: [
    {
      id: 'intro',
      compositeRefs: ['avatar', 'product'],
      compositePrompt: 'Ultra-realistic UGC selfie photo. {avatarDescription} in {setting}, holding {productDescription} beside her face, direct-to-camera smile. Shot on iPhone. No text overlays, no logos. {userEditNotes}',
      videoPrompt: "Static handheld selfie camera, no camera movement. She presents the product, gestures naturally. Voiceover, female voice speaking in {voLanguage} with a {countryAccent} cadence: '{voBeat1}'",
      duration: 8,
    },
    {
      id: 'reveal',
      compositeRefs: ['avatar', 'scene:intro'],
      compositePrompt: 'Same setting, same wardrobe as previous scene. The product effect is visibly applied. NO product visible — the finished result is the hero. Big satisfied smile. {userEditNotes}',
      videoPrompt: "Static camera. Result showoff, gentle head turn, big smile. Voiceover, female voice speaking in {voLanguage} with a {countryAccent} cadence: '{voBeat2}'",
      duration: 8,
    },
  ],
  voPlan: {
    beats: ['voBeat1', 'voBeat2'],
    planPrompt: 'Product: {productDescription}. Target market: {country}. Target VO language: {voLanguage}. User notes: {userEditNotes}. Write a ~40-word UGC voiceover in natural conversational {voLanguage}, split into two ~20-word beats. Beat 1 = hook + product intro. Beat 2 = benefit + result + close.',
  },
  stitch: { reencode: true },
}, null, 2);

export default function TemplateAddModal({
  onClose,
  onCreated,
}: {
  onClose: () => void;
  onCreated: () => void;
}) {
  const { tx } = useTranslation();

  const [label, setLabel] = useState('');
  const [category, setCategory] = useState('ugc');
  const [description, setDescription] = useState('');
  const [workflowJson, setWorkflowJson] = useState(STARTER_WORKFLOW);
  const [defaultImageModel, setDefaultImageModel] = useState('gemini-3.1-flash-image');
  const [defaultVideoModel, setDefaultVideoModel] = useState('veo-3.1-fast');
  const [estimatedCostUsd, setEstimatedCostUsd] = useState<string>('2.50');
  const [durationSeconds, setDurationSeconds] = useState<string>('16');

  const [uploadedUrl, setUploadedUrl] = useState('');
  const [thumbnailUrl, setThumbnailUrl] = useState('');
  const [uploading, setUploading] = useState(false);
  const [uploadProgress, setUploadProgress] = useState(0);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  const videoInputRef = useRef<HTMLInputElement>(null);

  const uploadVideo = async (file: File) => {
    setUploading(true);
    setUploadProgress(0);
    setError('');
    try {
      const sigRes = await fetch('/api/ad-videos/templates/sign-upload', { method: 'POST' });
      const sig = await sigRes.json();
      if (!sigRes.ok) throw new Error(sig.error ?? 'Failed to get upload signature');

      const form = new FormData();
      form.append('file', file);
      form.append('api_key', sig.apiKey);
      form.append('timestamp', String(sig.timestamp));
      form.append('signature', sig.signature);
      form.append('folder', sig.folder);

      const xhr = new XMLHttpRequest();
      const uploaded = await new Promise<{ secure_url: string; public_id: string }>((resolve, reject) => {
        xhr.upload.addEventListener('progress', e => {
          if (e.lengthComputable) setUploadProgress(Math.round((e.loaded / e.total) * 100));
        });
        xhr.onload = () => {
          try {
            const res = JSON.parse(xhr.responseText);
            if (xhr.status >= 200 && xhr.status < 300) resolve(res);
            else reject(new Error(res.error?.message ?? `Cloudinary error ${xhr.status}`));
          } catch (e) { reject(e); }
        };
        xhr.onerror = () => reject(new Error('Cloudinary upload network error'));
        xhr.open('POST', `https://api.cloudinary.com/v1_1/${sig.cloudName}/video/upload`);
        xhr.send(form);
      });

      setUploadedUrl(uploaded.secure_url);
      // Cloudinary auto-derives a poster JPG from public_id
      const posterUrl = `https://res.cloudinary.com/${sig.cloudName}/video/upload/so_1/${uploaded.public_id}.jpg`;
      setThumbnailUrl(posterUrl);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Upload failed');
    } finally {
      setUploading(false);
    }
  };

  const save = async () => {
    setError('');
    if (!label || !category || !uploadedUrl || !workflowJson) {
      setError(tx('Label, category, uploaded video, and workflow JSON are required.'));
      return;
    }
    try {
      JSON.parse(workflowJson);
    } catch {
      setError(tx('Workflow JSON is not valid JSON. Please fix it before saving.'));
      return;
    }
    setSaving(true);
    try {
      const res = await fetch('/api/ad-videos/templates', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          label,
          category,
          previewVideoUrl: uploadedUrl,
          thumbnailUrl: thumbnailUrl || null,
          description,
          workflowJson,
          defaultImageModel,
          defaultVideoModel,
          estimatedCostUsd: parseFloat(estimatedCostUsd) || null,
          durationSeconds: parseFloat(durationSeconds) || null,
        }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Failed to save template');
      onCreated();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Save failed');
    } finally {
      setSaving(false);
    }
  };

  return (
    <ModalShell onClose={onClose} title={tx('Add Template')}>
      <div style={{ display: 'flex', flexDirection: 'column', gap: 16 }}>
        {/* Upload */}
        <div>
          <Label>{tx('Silent preview MP4')}</Label>
          {!uploadedUrl && (
            <div
              onClick={() => videoInputRef.current?.click()}
              style={{
                border: '2px dashed var(--border)', borderRadius: 10, padding: '30px 20px',
                textAlign: 'center', cursor: 'pointer', background: 'var(--bg)',
              }}
            >
              <div style={{ fontSize: 30, marginBottom: 8 }}>📹</div>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 4 }}>
                {uploading ? tx('Uploading…') : tx('Click to upload the template video')}
              </div>
              <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                {tx('Silent MP4. Vertical (9:16) recommended.')}
              </div>
              {uploading && (
                <div style={{ marginTop: 12, height: 6, background: 'var(--border)', borderRadius: 3, overflow: 'hidden' }}>
                  <div style={{ height: '100%', width: `${uploadProgress}%`, background: 'var(--accent)', transition: 'width 0.2s' }} />
                </div>
              )}
              <input
                ref={videoInputRef}
                type="file"
                accept="video/mp4,video/quicktime,video/*"
                style={{ display: 'none' }}
                onChange={e => {
                  const f = e.target.files?.[0];
                  if (f) uploadVideo(f);
                }}
              />
            </div>
          )}
          {uploadedUrl && (
            <div style={{ display: 'flex', gap: 12, alignItems: 'flex-start' }}>
              <video src={uploadedUrl} muted loop autoPlay playsInline
                style={{ width: 110, aspectRatio: '9/16', objectFit: 'cover', borderRadius: 8, border: '1px solid var(--border)' }} />
              <div style={{ flex: 1, fontSize: 12, color: 'var(--text-muted)' }}>
                <div style={{ color: 'var(--accent)', fontWeight: 600, marginBottom: 4 }}>✓ {tx('Uploaded')}</div>
                <div style={{ wordBreak: 'break-all', marginBottom: 8, fontSize: 11 }}>{uploadedUrl}</div>
                <button
                  onClick={() => { setUploadedUrl(''); setThumbnailUrl(''); }}
                  style={{ padding: '5px 12px', borderRadius: 6, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text-muted)', fontSize: 11, cursor: 'pointer' }}
                >
                  {tx('Replace')}
                </button>
              </div>
            </div>
          )}
        </div>

        {/* Basic fields */}
        <div style={{ display: 'grid', gridTemplateColumns: '2fr 1fr', gap: 12 }}>
          <div>
            <Label>{tx('Label')}</Label>
            <Input value={label} onChange={setLabel} placeholder={tx('UGC Beauty Testimonial (Bedroom)')} />
          </div>
          <div>
            <Label>{tx('Category')}</Label>
            <select
              value={category}
              onChange={e => setCategory(e.target.value)}
              style={inputStyle}
            >
              {CATEGORIES.map(c => <option key={c.id} value={c.id}>{c.label}</option>)}
            </select>
          </div>
        </div>

        <div>
          <Label>{tx('Description')}</Label>
          <textarea
            value={description}
            onChange={e => setDescription(e.target.value)}
            placeholder={tx("Two-scene UGC: intro + reveal. Perfect for beauty, hair, skincare 'before/after' payoffs.")}
            rows={2}
            style={{ ...inputStyle, resize: 'vertical' }}
          />
        </div>

        <div style={{ display: 'grid', gridTemplateColumns: '1fr 1fr 1fr 1fr', gap: 12 }}>
          <div>
            <Label>{tx('Default image model')}</Label>
            <select value={defaultImageModel} onChange={e => setDefaultImageModel(e.target.value)} style={inputStyle}>
              {IMAGE_MODELS.map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </div>
          <div>
            <Label>{tx('Default video model')}</Label>
            <select value={defaultVideoModel} onChange={e => setDefaultVideoModel(e.target.value)} style={inputStyle}>
              {VIDEO_MODELS.filter(m => !m.disabled).map(m => <option key={m.id} value={m.id}>{m.label}</option>)}
            </select>
          </div>
          <div>
            <Label>{tx('Est. cost / gen ($)')}</Label>
            <Input value={estimatedCostUsd} onChange={setEstimatedCostUsd} placeholder="2.50" />
          </div>
          <div>
            <Label>{tx('Duration (s)')}</Label>
            <Input value={durationSeconds} onChange={setDurationSeconds} placeholder="16" />
          </div>
        </div>

        {/* Workflow JSON */}
        <div>
          <Label>
            {tx('Workflow JSON')}{' '}
            <span style={{ fontWeight: 400, color: 'var(--text-muted)', fontSize: 10 }}>
              {tx('— defines scene pipeline. {productDescription}, {avatarDescription}, {userEditNotes}, {voBeat1}… are auto-filled.')}
            </span>
          </Label>
          <textarea
            value={workflowJson}
            onChange={e => setWorkflowJson(e.target.value)}
            rows={16}
            style={{ ...inputStyle, fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace', fontSize: 11, resize: 'vertical', lineHeight: 1.5 }}
          />
        </div>

        {error && (
          <div style={{ padding: '10px 14px', borderRadius: 8, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.3)', color: '#ef4444', fontSize: 12 }}>
            {error}
          </div>
        )}

        <div style={{ display: 'flex', justifyContent: 'flex-end', gap: 10, paddingTop: 8, borderTop: '1px solid var(--border)' }}>
          <button
            onClick={onClose}
            style={{ padding: '9px 18px', borderRadius: 8, border: '1px solid var(--border)', background: 'transparent', color: 'var(--text)', fontSize: 13, cursor: 'pointer' }}
          >
            {tx('Cancel')}
          </button>
          <button
            onClick={save}
            disabled={saving || uploading || !uploadedUrl}
            style={{
              padding: '9px 22px', borderRadius: 8, border: 'none',
              background: 'var(--accent)', color: '#fff', fontWeight: 600, fontSize: 13,
              cursor: (saving || uploading || !uploadedUrl) ? 'not-allowed' : 'pointer',
              opacity: (saving || uploading || !uploadedUrl) ? 0.6 : 1,
            }}
          >
            {saving ? tx('Saving…') : tx('Save Template')}
          </button>
        </div>
      </div>
    </ModalShell>
  );
}

// ─── Tiny local components ────────────────────────────────────────────────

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

function Label({ children }: { children: React.ReactNode }) {
  return (
    <div style={{ fontSize: 11, fontWeight: 700, color: 'var(--text-muted)', textTransform: 'uppercase', letterSpacing: '0.06em', marginBottom: 6 }}>
      {children}
    </div>
  );
}

function Input({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder?: string }) {
  return (
    <input
      type="text"
      value={value}
      onChange={e => onChange(e.target.value)}
      placeholder={placeholder}
      style={inputStyle}
    />
  );
}

export function ModalShell({ onClose, title, children }: { onClose: () => void; title: string; children: React.ReactNode }) {
  return (
    <div
      onClick={onClose}
      style={{
        position: 'fixed', inset: 0, zIndex: 1000,
        background: 'rgba(0,0,0,0.7)',
        display: 'flex', alignItems: 'center', justifyContent: 'center',
        padding: 20,
        backdropFilter: 'blur(6px)',
      }}
    >
      <div
        onClick={e => e.stopPropagation()}
        style={{
          width: '100%', maxWidth: 900, maxHeight: '90vh',
          background: 'var(--surface)', border: '1px solid var(--border)',
          borderRadius: 16, overflow: 'hidden',
          display: 'flex', flexDirection: 'column',
        }}
      >
        <div style={{ padding: '16px 22px', borderBottom: '1px solid var(--border)', display: 'flex', justifyContent: 'space-between', alignItems: 'center' }}>
          <h2 style={{ margin: 0, fontSize: 16, fontWeight: 700 }}>{title}</h2>
          <button onClick={onClose} style={{ background: 'transparent', border: 'none', color: 'var(--text-muted)', cursor: 'pointer', fontSize: 22, lineHeight: 1 }}>×</button>
        </div>
        <div style={{ padding: 22, overflowY: 'auto', flex: 1 }}>
          {children}
        </div>
      </div>
    </div>
  );
}
