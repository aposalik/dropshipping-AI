'use client';
import { useState, useEffect, useCallback } from 'react';
import { StaticText, useTranslation } from '@/lib/i18n';
import TemplateAddModal from './TemplateAddModal';
import TemplateRecreateModal from './TemplateRecreateModal';

// ─── Types ────────────────────────────────────────────────────────────────────

export interface Template {
  id: number;
  label: string;
  category: string;
  preview_video_url: string;
  thumbnail_url: string | null;
  description: string;
  default_image_model: string | null;
  default_video_model: string | null;
  estimated_cost_usd: number | null;
  duration_seconds: number | null;
  created_at: string;
}

export interface Avatar {
  id: number;
  label: string;
  country: string;
  description: string;
  image_url: string;
  created_at: string;
}

// ─── Category config ─────────────────────────────────────────────────────────

const CATEGORIES: { id: string; label: string; emoji: string }[] = [
  { id: 'all',          label: 'All',          emoji: '🔲' },
  { id: 'ugc',          label: 'UGC',          emoji: '👤' },
  { id: 'product_shot', label: 'Product Shot', emoji: '📦' },
  { id: 'motion',       label: 'Motion',       emoji: '🎬' },
  { id: 'ads',          label: 'Ads',          emoji: '📣' },
  { id: 'posters',      label: 'Posters',      emoji: '🖼️' },
];

// ─── Component ───────────────────────────────────────────────────────────────

export default function TemplatesMode({
  savedAvatars = [],
  isAdmin,
}: {
  savedAvatars?: Avatar[];
  isAdmin: boolean;
}) {
  const { tx } = useTranslation();

  const [templates, setTemplates] = useState<Template[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [activeCategory, setActiveCategory] = useState<string>('all');
  const [selectedTemplate, setSelectedTemplate] = useState<Template | null>(null);
  const [showAddModal, setShowAddModal] = useState(false);

  const fetchTemplates = useCallback(async () => {
    setLoading(true);
    setError('');
    try {
      const q = activeCategory === 'all' ? '' : `?category=${activeCategory}`;
      const res = await fetch(`/api/ad-videos/templates${q}`);
      const data = await res.json();
      if (!res.ok) throw new Error(data.error ?? 'Failed to load templates');
      setTemplates(data.templates ?? []);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Failed to load templates');
    } finally {
      setLoading(false);
    }
  }, [activeCategory]);

  useEffect(() => { fetchTemplates(); }, [fetchTemplates]);

  const handleTemplateCreated = () => {
    setShowAddModal(false);
    fetchTemplates();
  };

  return (
    <div>
      {/* Header */}
      <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'flex-start', marginBottom: 16, gap: 16 }}>
        <div>
          <h2 style={{ fontSize: 20, fontWeight: 700, margin: 0 }}>
            <StaticText text={"Like Higgsfield"} />
          </h2>
          <p style={{ fontSize: 13, color: 'var(--text-muted)', marginTop: 6, marginBottom: 0, maxWidth: 720 }}>
            <StaticText text={"Pick a validated template, drop in your product and avatar, describe your edit, and generate. The template's pipeline stays the same — only the product, avatar, and edit notes change."} />
          </p>
        </div>
        {isAdmin && (
          <button
            onClick={() => setShowAddModal(true)}
            style={{ flexShrink: 0, padding: '9px 18px', borderRadius: 8, border: 'none', background: 'var(--accent)', color: '#fff', fontWeight: 600, fontSize: 13, cursor: 'pointer', whiteSpace: 'nowrap' }}
          >
            + <StaticText text={"Add Template"} />
          </button>
        )}
      </div>

      {/* Category pills */}
      <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap', marginBottom: 20 }}>
        {CATEGORIES.map(cat => (
          <button
            key={cat.id}
            onClick={() => setActiveCategory(cat.id)}
            className="s-pill"
            data-active={activeCategory === cat.id}
            style={{
              padding: '7px 14px',
              borderRadius: 20,
              border: '1px solid var(--border)',
              background: activeCategory === cat.id ? 'var(--accent)' : 'transparent',
              color: activeCategory === cat.id ? 'var(--accent-text)' : 'var(--text)',
              fontSize: 12,
              fontWeight: 600,
              cursor: 'pointer',
              display: 'flex',
              alignItems: 'center',
              gap: 6,
            }}
          >
            <span>{cat.emoji}</span>
            <StaticText text={cat.label} />
          </button>
        ))}
      </div>

      {error && (
        <div style={{ padding: '12px 16px', borderRadius: 8, background: 'rgba(239,68,68,0.08)', border: '1px solid rgba(239,68,68,0.3)', color: '#ef4444', fontSize: 13, marginBottom: 16 }}>
          {error}
        </div>
      )}

      {loading && (
        <div style={{ padding: '40px 0', textAlign: 'center', color: 'var(--text-muted)', fontSize: 13 }}>
          <StaticText text={"Loading templates…"} />
        </div>
      )}

      {!loading && templates.length === 0 && (
        <div style={{ padding: '60px 20px', textAlign: 'center', border: '1px dashed var(--border)', borderRadius: 12, color: 'var(--text-muted)' }}>
          <div style={{ fontSize: 36, marginBottom: 10 }}>🪄</div>
          <div style={{ fontSize: 14, fontWeight: 600, marginBottom: 6 }}>
            <StaticText text={"No templates yet in this category"} />
          </div>
          <div style={{ fontSize: 12 }}>
            {isAdmin
              ? tx("Click + Add Template to upload a silent preview video and its workflow.")
              : tx("Check back later — admin will add templates soon.")}
          </div>
        </div>
      )}

      {/* Gallery grid */}
      {!loading && templates.length > 0 && (
        <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fill, minmax(220px, 1fr))', gap: 14 }}>
          {templates.map(t => (
            <TemplateCard
              key={t.id}
              template={t}
              onClick={() => setSelectedTemplate(t)}
            />
          ))}
        </div>
      )}

      {/* Modals */}
      {showAddModal && (
        <TemplateAddModal
          onClose={() => setShowAddModal(false)}
          onCreated={handleTemplateCreated}
        />
      )}

      {selectedTemplate && (
        <TemplateRecreateModal
          template={selectedTemplate}
          savedAvatars={savedAvatars}
          onClose={() => setSelectedTemplate(null)}
        />
      )}
    </div>
  );
}

// ─── Template card ───────────────────────────────────────────────────────────

function TemplateCard({ template, onClick }: { template: Template; onClick: () => void }) {
  const [isHover, setIsHover] = useState(false);

  const catConf = CATEGORIES.find(c => c.id === template.category);

  return (
    <div
      onClick={onClick}
      onMouseEnter={() => setIsHover(true)}
      onMouseLeave={() => setIsHover(false)}
      style={{
        cursor: 'pointer',
        borderRadius: 12,
        overflow: 'hidden',
        border: '1px solid var(--border)',
        background: 'var(--surface)',
        transition: 'transform 0.15s, border-color 0.15s',
        transform: isHover ? 'translateY(-2px)' : 'translateY(0)',
        borderColor: isHover ? 'var(--accent)' : 'var(--border)',
      }}
    >
      <div style={{ position: 'relative', aspectRatio: '9/16', background: '#111', overflow: 'hidden' }}>
        <video
          src={template.preview_video_url}
          poster={template.thumbnail_url ?? undefined}
          muted
          loop
          playsInline
          autoPlay={isHover}
          onMouseEnter={e => (e.currentTarget as HTMLVideoElement).play().catch(() => {})}
          style={{ width: '100%', height: '100%', objectFit: 'cover', display: 'block' }}
        />
        {catConf && (
          <div style={{
            position: 'absolute', top: 8, left: 8,
            padding: '3px 8px', borderRadius: 20,
            background: 'rgba(0,0,0,0.6)',
            color: '#fff',
            fontSize: 10, fontWeight: 600,
            backdropFilter: 'blur(4px)',
            display: 'flex', alignItems: 'center', gap: 4,
          }}>
            <span>{catConf.emoji}</span>
            <span>{catConf.label.toUpperCase()}</span>
          </div>
        )}
        {template.duration_seconds && (
          <div style={{
            position: 'absolute', bottom: 8, right: 8,
            padding: '2px 7px', borderRadius: 6,
            background: 'rgba(0,0,0,0.7)',
            color: '#fff',
            fontSize: 10, fontWeight: 700,
          }}>
            {template.duration_seconds}s
          </div>
        )}
      </div>
      <div style={{ padding: '10px 12px' }}>
        <div style={{ fontSize: 13, fontWeight: 600, marginBottom: 3, lineHeight: 1.3 }}>{template.label}</div>
        {template.estimated_cost_usd != null && (
          <div style={{ fontSize: 11, color: 'var(--text-muted)' }}>
            ~${template.estimated_cost_usd.toFixed(2)} / gen
          </div>
        )}
      </div>
    </div>
  );
}
