'use client';
import { useState, useRef } from 'react';

type AspectRatio = '1:1' | '3:4' | '9:16';
type InputMode = 'url' | 'upload';
type Step = 'idle' | 'analyzing' | 'generating' | 'uploading' | 'done' | 'error';

const STEPS: Record<Step, string> = {
  idle: '',
  analyzing: '🔍 Analyzing product...',
  generating: '🎨 Generating ad image...',
  uploading: '☁️ Uploading to Cloudinary...',
  done: '',
  error: '',
};

export default function AdImageGenerator() {
  const [inputMode, setInputMode] = useState<InputMode>('url');
  const [imageUrl, setImageUrl] = useState('');
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('3:4');
  const [step, setStep] = useState<Step>('idle');
  const [result, setResult] = useState<{ cloudinaryUrl: string; analysis: Record<string, unknown> } | null>(null);
  const [error, setError] = useState('');
  const [previewSrc, setPreviewSrc] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const loading = step !== 'idle' && step !== 'done' && step !== 'error';

  function handleFile(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    const reader = new FileReader();
    reader.onload = ev => setPreviewSrc(ev.target?.result as string);
    reader.readAsDataURL(file);
  }

  async function generate() {
    setError('');
    setResult(null);

    let body: Record<string, string>;

    if (inputMode === 'url') {
      if (!imageUrl.trim()) { setError('Enter a product image URL'); return; }
      body = { imageUrl: imageUrl.trim(), aspectRatio };
      setPreviewSrc(imageUrl.trim());
    } else {
      const file = fileRef.current?.files?.[0];
      if (!file) { setError('Select an image file'); return; }
      const base64 = await toBase64(file);
      body = { imageBase64: base64, imageMimeType: file.type, aspectRatio };
    }

    try {
      setStep('analyzing');
      await delay(1200); // visual feedback — analysis starts immediately on server

      setStep('generating');
      const res = await fetch('/api/ad-images/generate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });

      setStep('uploading');
      const data = await res.json() as { cloudinaryUrl?: string; analysis?: Record<string, unknown>; error?: string };

      if (!res.ok || data.error) throw new Error(data.error ?? 'Generation failed');

      setResult({ cloudinaryUrl: data.cloudinaryUrl!, analysis: data.analysis! });
      setStep('done');
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Something went wrong');
      setStep('error');
    }
  }

  return (
    <div style={{ maxWidth: 900, margin: '0 auto' }}>
      {/* Header */}
      <div style={{ marginBottom: 32 }}>
        <h1 style={{ fontSize: 28, fontWeight: 800, margin: 0 }}>Ad Image Generator</h1>
        <p style={{ color: 'var(--text-muted)', marginTop: 6, fontSize: 14 }}>
          Drop a product image URL or upload a file — AI analyzes it and produces a ready-to-run ad, stored on Cloudinary.
        </p>
      </div>

      {/* Input card */}
      <div style={{
        background: 'var(--surface)',
        border: '1px solid var(--border)',
        borderRadius: 12,
        padding: 24,
        marginBottom: 24,
      }}>
        {/* Mode tabs */}
        <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
          {(['url', 'upload'] as InputMode[]).map(m => (
            <button key={m} onClick={() => setInputMode(m)} style={{
              padding: '7px 18px',
              borderRadius: 8,
              border: '1px solid var(--border)',
              background: inputMode === m ? 'var(--accent)' : 'transparent',
              color: inputMode === m ? '#fff' : 'var(--text-muted)',
              fontWeight: 600,
              fontSize: 13,
              cursor: 'pointer',
            }}>
              {m === 'url' ? '🔗 Image URL' : '📁 Upload File'}
            </button>
          ))}
        </div>

        {/* Input area */}
        {inputMode === 'url' ? (
          <input
            type="url"
            value={imageUrl}
            onChange={e => setImageUrl(e.target.value)}
            placeholder="https://example.com/product.jpg"
            style={{
              width: '100%',
              padding: '12px 14px',
              borderRadius: 8,
              border: '1px solid var(--border)',
              background: 'var(--bg)',
              color: 'var(--text)',
              fontSize: 14,
              boxSizing: 'border-box',
            }}
          />
        ) : (
          <div
            onClick={() => fileRef.current?.click()}
            style={{
              border: '2px dashed var(--border)',
              borderRadius: 8,
              padding: '32px',
              textAlign: 'center',
              cursor: 'pointer',
              color: 'var(--text-muted)',
              fontSize: 14,
            }}
          >
            {previewSrc && inputMode === 'upload'
              ? <img src={previewSrc} alt="preview" style={{ maxHeight: 120, borderRadius: 6, marginBottom: 8 }} />
              : <div style={{ fontSize: 32, marginBottom: 8 }}>📷</div>
            }
            <div>Click to select a product image</div>
            <div style={{ fontSize: 12, marginTop: 4 }}>PNG, JPG, WEBP</div>
            <input ref={fileRef} type="file" accept="image/*" onChange={handleFile} style={{ display: 'none' }} />
          </div>
        )}

        {/* Aspect ratio */}
        <div style={{ marginTop: 20 }}>
          <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8, color: 'var(--text-muted)' }}>Aspect Ratio</div>
          <div style={{ display: 'flex', gap: 8 }}>
            {(['1:1', '3:4', '9:16'] as AspectRatio[]).map(r => (
              <button key={r} onClick={() => setAspectRatio(r)} style={{
                padding: '7px 16px',
                borderRadius: 8,
                border: '1px solid var(--border)',
                background: aspectRatio === r ? 'var(--accent)' : 'transparent',
                color: aspectRatio === r ? '#fff' : 'var(--text-muted)',
                fontWeight: 600,
                fontSize: 13,
                cursor: 'pointer',
              }}>
                {r === '1:1' ? '⬜ 1:1' : r === '3:4' ? '▭ 3:4' : '📱 9:16'}
              </button>
            ))}
          </div>
          <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 6 }}>
            {aspectRatio === '1:1' ? 'Square — Facebook / Instagram feed' : aspectRatio === '3:4' ? 'Portrait — Instagram feed / Pinterest' : 'Vertical — Stories / TikTok / Reels'}
          </div>
        </div>

        {/* Generate button */}
        <button
          onClick={generate}
          disabled={loading}
          style={{
            marginTop: 20,
            width: '100%',
            padding: '14px',
            borderRadius: 8,
            border: 'none',
            background: loading ? 'var(--border)' : 'var(--accent)',
            color: '#fff',
            fontSize: 15,
            fontWeight: 700,
            cursor: loading ? 'not-allowed' : 'pointer',
            transition: 'background 0.2s',
          }}
        >
          {loading ? STEPS[step] : '✨ Generate Ad Image'}
        </button>

        {/* Error */}
        {step === 'error' && error && (
          <div style={{
            marginTop: 12,
            padding: '10px 14px',
            borderRadius: 8,
            background: 'rgba(239,68,68,0.1)',
            border: '1px solid rgba(239,68,68,0.3)',
            color: '#ef4444',
            fontSize: 13,
          }}>
            ❌ {error}
          </div>
        )}
      </div>

      {/* Result */}
      {step === 'done' && result && (
        <div style={{
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          borderRadius: 12,
          padding: 24,
        }}>
          <div style={{ fontSize: 16, fontWeight: 700, marginBottom: 16 }}>✅ Ad Ready</div>

          <div style={{ display: 'flex', gap: 24, flexWrap: 'wrap' }}>
            {/* Image preview */}
            <div style={{ flex: '0 0 auto' }}>
              <img
                src={result.cloudinaryUrl}
                alt="Generated ad"
                style={{
                  maxWidth: 320,
                  maxHeight: 480,
                  borderRadius: 8,
                  border: '1px solid var(--border)',
                  display: 'block',
                }}
              />
            </div>

            {/* Actions + analysis */}
            <div style={{ flex: 1, minWidth: 220 }}>
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>Cloudinary URL</div>
              <div style={{
                background: 'var(--bg)',
                border: '1px solid var(--border)',
                borderRadius: 8,
                padding: '10px 12px',
                fontSize: 12,
                color: 'var(--text-muted)',
                wordBreak: 'break-all',
                marginBottom: 12,
              }}>
                {result.cloudinaryUrl}
              </div>

              <div style={{ display: 'flex', gap: 8, marginBottom: 20 }}>
                <button
                  onClick={() => navigator.clipboard.writeText(result.cloudinaryUrl)}
                  style={{
                    padding: '8px 16px',
                    borderRadius: 8,
                    border: '1px solid var(--border)',
                    background: 'transparent',
                    color: 'var(--text)',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                  }}
                >
                  📋 Copy URL
                </button>
                <a
                  href={result.cloudinaryUrl}
                  download="ad-image.png"
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    padding: '8px 16px',
                    borderRadius: 8,
                    border: '1px solid var(--border)',
                    background: 'var(--accent)',
                    color: '#fff',
                    fontSize: 13,
                    fontWeight: 600,
                    cursor: 'pointer',
                    textDecoration: 'none',
                  }}
                >
                  ⬇️ Download
                </a>
              </div>

              {/* Analysis details */}
              <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 8 }}>AI Analysis</div>
              <div style={{
                background: 'var(--bg)',
                border: '1px solid var(--border)',
                borderRadius: 8,
                padding: '12px',
                fontSize: 13,
                lineHeight: 1.7,
              }}>
                <div><strong>Product:</strong> {String(result.analysis.productName ?? '')}</div>
                <div><strong>Headline:</strong> {String(result.analysis.headline ?? '')}</div>
                <div><strong>Badge:</strong> {String(result.analysis.badge ?? '')}</div>
                {Array.isArray(result.analysis.bulletPoints) && (
                  <div><strong>Bullets:</strong> {(result.analysis.bulletPoints as string[]).join(' · ')}</div>
                )}
                <div><strong>Trust:</strong> {String(result.analysis.trustSignal ?? '')}</div>
              </div>

              <button
                onClick={() => { setStep('idle'); setResult(null); setPreviewSrc(''); setImageUrl(''); }}
                style={{
                  marginTop: 12,
                  padding: '8px 16px',
                  borderRadius: 8,
                  border: '1px solid var(--border)',
                  background: 'transparent',
                  color: 'var(--text-muted)',
                  fontSize: 13,
                  cursor: 'pointer',
                }}
              >
                Generate Another
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function toBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      const result = reader.result as string;
      resolve(result.split(',')[1]); // strip data:mime;base64, prefix
    };
    reader.onerror = reject;
    reader.readAsDataURL(file);
  });
}

function delay(ms: number) {
  return new Promise(r => setTimeout(r, ms));
}
