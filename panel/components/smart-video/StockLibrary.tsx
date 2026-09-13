'use client';
import { useState } from 'react';
import type { LibraryVideo } from '@/lib/pipeline/smart-video-library';

export default function StockLibrary({ items, onChange }: { items: LibraryVideo[]; onChange: (items: LibraryVideo[]) => void }) {
  const [file, setFile] = useState<File | null>(null);
  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [tags, setTags] = useState('');
  const [pendingId, setPendingId] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const field = { width: '100%', padding: 8, borderRadius: 6, background: 'var(--bg)', color: 'var(--text)', border: '1px solid var(--border)' };
  async function upload() {
    if (!file || !description.trim() || !name.trim()) return;
    setBusy(true); setError('');
    try {
      if (file.size > 100 * 1024 * 1024) throw new Error('En fazla 100 MB video yükleyin');
      let id = pendingId;
      if (!id) {
        const sign = await fetch('/api/preplarge/smart-video-library', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'sign' }) });
        const params = await sign.json();
        if (!sign.ok) throw new Error(params.error);
        const form = new FormData();
        form.append('file', file);
        form.append('api_key', params.apiKey);
        form.append('timestamp', String(params.timestamp));
        form.append('signature', params.signature);
        form.append('folder', params.folder);
        form.append('public_id', params.publicId);
        const response = await fetch(`https://api.cloudinary.com/v1_1/${params.cloudName}/video/upload`, { method: 'POST', body: form });
        const data = await response.json();
        if (!response.ok || !data.public_id) throw new Error(data.error?.message || 'Yükleme başarısız');
        id = data.public_id;
        setPendingId(id);
      }
      const response = await fetch('/api/preplarge/smart-video-library', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'save', publicId: id, name, description, tags }) });
      const data = await response.json();
      if (!response.ok) throw new Error(data.error);
      onChange([data.item, ...items.filter(item => item.id !== data.item.id)]);
      setFile(null); setPendingId(''); setName(''); setDescription(''); setTags('');
    } catch (e) { setError(e instanceof Error ? e.message : 'Yükleme başarısız'); }
    finally { setBusy(false); }
  }
  return <div style={{ marginTop: 16 }}>
    <p style={{ fontSize: 12, color: 'var(--text-muted)' }}>Videolarınız Cloudinary’de saklanır. Sistem, açıklama ve anahtar kelimelere göre ilgili sahnelere önerir. Sahne planında seçimi değiştirebilirsiniz.</p>
    <div style={{ display: 'grid', gap: 8 }}>
      <input aria-label="Kütüphaneye video yükle" type="file" accept="video/mp4,video/quicktime,video/webm" disabled={busy} onChange={e => { const f = e.target.files?.[0]; setFile(f || null); setName(f?.name || ''); setPendingId(''); }} />
      {file && <>
        <input aria-label="Video adı" placeholder="Video adı" value={name} onChange={e => setName(e.target.value)} style={field} />
        <textarea aria-label="Video içeriği" placeholder="Videoda ne var? Örn. İstanbul depomuzda çalışanlar ürünleri paketliyor." value={description} onChange={e => setDescription(e.target.value)} style={field} />
        <input aria-label="Video anahtar kelimeleri" placeholder="Anahtar kelimeler: depo, paketleme, kargo" value={tags} onChange={e => setTags(e.target.value)} style={field} />
        <button className="s-btn-primary" disabled={busy || !description.trim() || !name.trim()} onClick={upload}>{busy ? 'Kaydediliyor...' : pendingId ? 'Kütüphaneye kaydetmeyi tekrar dene' : 'Yükle ve kütüphaneye kaydet'}</button>
      </>}
      {error && <p role="alert" style={{ color: '#ff3b30', fontSize: 12 }}>{error}</p>}
    </div>
    <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(180px, 1fr))', gap: 12, marginTop: 12, maxHeight: 360, overflowY: 'auto' }}>
      {items.map(item => <div key={item.id} style={{ background: 'var(--bg-alt)', padding: 10, borderRadius: 8 }}>
        <video src={item.url} poster={item.thumbnailUrl} controls preload="none" style={{ width: '100%', height: 110, objectFit: 'contain' }} />
        <strong style={{ fontSize: 12 }}>{item.name}</strong>
        <p style={{ fontSize: 11 }}>{item.description}</p>
        <span style={{ fontSize: 11, color: 'var(--text-muted)' }}>{Math.round(item.duration)} sn · {item.width} × {item.height}</span>
      </div>)}
    </div>
    {!items.length && <p style={{ fontSize: 12 }}>Henüz video yok. İlk videonuzu yukarıdan ekleyin.</p>}
  </div>;
}
