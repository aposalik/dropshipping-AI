'use client';
import { useState, useEffect, useCallback } from 'react';

interface MediaItem {
  public_id: string;
  secure_url: string;
  resource_type: 'image' | 'video';
  format: string;
  bytes: number;
  width?: number;
  height?: number;
  created_at: string;
}

type Filter = 'all' | 'image' | 'video';

function formatBytes(b: number) {
  if (b < 1024) return `${b} B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)} KB`;
  return `${(b / 1024 / 1024).toFixed(1)} MB`;
}

function formatDate(iso: string) {
  return new Date(iso).toLocaleDateString('en-GB', { day: '2-digit', month: 'short', year: 'numeric' });
}

export default function CloudinaryLibrary() {
  const [items, setItems] = useState<MediaItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [filter, setFilter] = useState<Filter>('all');
  const [deleting, setDeleting] = useState<string | null>(null);
  const [confirmId, setConfirmId] = useState<string | null>(null);
  const [search, setSearch] = useState('');

  const load = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/cloudinary/media');
      const data = await res.json() as { resources?: MediaItem[]; error?: string };
      if (!res.ok || data.error) throw new Error(data.error ?? 'Failed to load');
      setItems(data.resources ?? []);
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Failed to load media');
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => { load(); }, [load]);

  async function deleteItem(item: MediaItem) {
    setDeleting(item.public_id);
    setConfirmId(null);
    try {
      const res = await fetch('/api/cloudinary/media', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ public_id: item.public_id, resource_type: item.resource_type }),
      });
      const data = await res.json() as { deleted?: string; error?: string };
      if (!res.ok || data.error) throw new Error(data.error ?? 'Delete failed');
      setItems(prev => prev.filter(i => i.public_id !== item.public_id));
    } catch (e: unknown) {
      setError(e instanceof Error ? e.message : 'Delete failed');
    } finally {
      setDeleting(null);
    }
  }

  const filtered = items.filter(i => {
    if (filter !== 'all' && i.resource_type !== filter) return false;
    if (search && !i.public_id.toLowerCase().includes(search.toLowerCase())) return false;
    return true;
  });

  const counts = {
    all: items.length,
    image: items.filter(i => i.resource_type === 'image').length,
    video: items.filter(i => i.resource_type === 'video').length,
  };

  return (
    <div style={{ maxWidth: 1100, margin: '0 auto' }}>
      {/* Header */}
      <div style={{ display: 'flex', alignItems: 'flex-start', justifyContent: 'space-between', marginBottom: 28, flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h1 style={{ fontSize: 28, fontWeight: 800, margin: 0 }}>Cloudinary Library</h1>
          <p style={{ color: 'var(--text-muted)', marginTop: 6, fontSize: 14 }}>
            All your uploaded images and videos — view, download, or delete.
          </p>
        </div>
        <button onClick={load} disabled={loading} style={{
          padding: '9px 18px', borderRadius: 8, border: '1px solid var(--border)',
          background: 'transparent', color: 'var(--text)', fontSize: 13, fontWeight: 600,
          cursor: loading ? 'not-allowed' : 'pointer',
        }}>
          {loading ? '⏳ Loading…' : '↻ Refresh'}
        </button>
      </div>

      {/* Filter tabs + search */}
      <div style={{ display: 'flex', gap: 8, marginBottom: 20, flexWrap: 'wrap', alignItems: 'center' }}>
        {(['all', 'image', 'video'] as Filter[]).map(f => (
          <button key={f} onClick={() => setFilter(f)} style={{
            padding: '7px 16px', borderRadius: 8, border: '1px solid var(--border)',
            background: filter === f ? 'var(--accent)' : 'transparent',
            color: filter === f ? '#fff' : 'var(--text-muted)',
            fontWeight: 600, fontSize: 13, cursor: 'pointer',
          }}>
            {f === 'all' ? `All (${counts.all})` : f === 'image' ? `🖼️ Images (${counts.image})` : `🎬 Videos (${counts.video})`}
          </button>
        ))}
        <input
          type="text"
          placeholder="Search by name…"
          value={search}
          onChange={e => setSearch(e.target.value)}
          style={{
            marginLeft: 'auto', padding: '7px 14px', borderRadius: 8,
            border: '1px solid var(--border)', background: 'var(--bg)',
            color: 'var(--text)', fontSize: 13, minWidth: 200,
          }}
        />
      </div>

      {/* Error */}
      {error && (
        <div style={{
          padding: '10px 14px', borderRadius: 8, marginBottom: 16,
          background: 'rgba(239,68,68,0.1)', border: '1px solid rgba(239,68,68,0.3)', color: '#ef4444', fontSize: 13,
        }}>
          ❌ {error}
        </div>
      )}

      {/* Loading skeleton */}
      {loading && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 16 }}>
          {Array.from({ length: 8 }).map((_, i) => (
            <div key={i} style={{
              borderRadius: 10, background: 'var(--surface)', border: '1px solid var(--border)',
              height: 220, animation: 'pulse 1.5s ease-in-out infinite',
            }} />
          ))}
        </div>
      )}

      {/* Empty state */}
      {!loading && filtered.length === 0 && (
        <div style={{
          textAlign: 'center', padding: '64px 32px',
          background: 'var(--surface)', borderRadius: 12, border: '1px solid var(--border)',
        }}>
          <div style={{ fontSize: 48, marginBottom: 12 }}>☁️</div>
          <div style={{ fontWeight: 700, fontSize: 16 }}>No media found</div>
          <div style={{ color: 'var(--text-muted)', fontSize: 14, marginTop: 6 }}>
            {items.length === 0 ? 'Your Cloudinary account has no uploaded files yet.' : 'Nothing matches your current filter.'}
          </div>
        </div>
      )}

      {/* Grid */}
      {!loading && filtered.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(200px, 1fr))', gap: 16 }}>
          {filtered.map(item => (
            <div key={item.public_id} style={{
              background: 'var(--surface)', border: '1px solid var(--border)',
              borderRadius: 10, overflow: 'hidden', display: 'flex', flexDirection: 'column',
              transition: 'box-shadow 0.15s',
            }}>
              {/* Thumbnail */}
              <div style={{ position: 'relative', background: '#111', height: 150 }}>
                {item.resource_type === 'image' ? (
                  <img
                    src={item.secure_url}
                    alt={item.public_id}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    loading="lazy"
                  />
                ) : (
                  <video
                    src={item.secure_url}
                    style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
                    muted
                    preload="metadata"
                    onMouseEnter={e => (e.currentTarget as HTMLVideoElement).play()}
                    onMouseLeave={e => { const v = e.currentTarget as HTMLVideoElement; v.pause(); v.currentTime = 0; }}
                  />
                )}
                {/* Type badge */}
                <span style={{
                  position: 'absolute', top: 8, left: 8,
                  background: item.resource_type === 'video' ? 'rgba(139,92,246,0.85)' : 'rgba(16,185,129,0.85)',
                  color: '#fff', fontSize: 10, fontWeight: 700, padding: '2px 7px', borderRadius: 4,
                }}>
                  {item.resource_type === 'video' ? '🎬 VIDEO' : '🖼️ IMAGE'}
                </span>
              </div>

              {/* Info */}
              <div style={{ padding: '10px 12px', flex: 1 }}>
                <div style={{
                  fontSize: 11, fontWeight: 600, color: 'var(--text)',
                  overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap',
                  marginBottom: 4,
                }} title={item.public_id}>
                  {item.public_id.split('/').pop()}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
                  {item.format.toUpperCase()} · {formatBytes(item.bytes)}
                </div>
                <div style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 2 }}>
                  {formatDate(item.created_at)}
                </div>
              </div>

              {/* Actions */}
              <div style={{ display: 'flex', gap: 6, padding: '0 12px 12px' }}>
                <a
                  href={item.secure_url}
                  download
                  target="_blank"
                  rel="noreferrer"
                  style={{
                    flex: 1, padding: '7px 0', borderRadius: 7, border: '1px solid var(--border)',
                    background: 'transparent', color: 'var(--text)', fontSize: 12, fontWeight: 600,
                    textAlign: 'center', textDecoration: 'none', cursor: 'pointer',
                  }}
                >
                  ⬇️ Download
                </a>

                {confirmId === item.public_id ? (
                  <button
                    onClick={() => deleteItem(item)}
                    disabled={deleting === item.public_id}
                    style={{
                      flex: 1, padding: '7px 0', borderRadius: 7, border: 'none',
                      background: '#ef4444', color: '#fff', fontSize: 12, fontWeight: 700, cursor: 'pointer',
                    }}
                  >
                    {deleting === item.public_id ? '…' : 'Confirm'}
                  </button>
                ) : (
                  <button
                    onClick={() => setConfirmId(item.public_id)}
                    style={{
                      flex: 1, padding: '7px 0', borderRadius: 7,
                      border: '1px solid rgba(239,68,68,0.4)',
                      background: 'transparent', color: '#ef4444', fontSize: 12, fontWeight: 600, cursor: 'pointer',
                    }}
                  >
                    🗑️ Delete
                  </button>
                )}
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Stats footer */}
      {!loading && items.length > 0 && (
        <div style={{ marginTop: 24, fontSize: 13, color: 'var(--text-muted)', textAlign: 'center' }}>
          Showing {filtered.length} of {items.length} files ·{' '}
          Total size: {formatBytes(filtered.reduce((s, i) => s + i.bytes, 0))}
        </div>
      )}
    </div>
  );
}
