'use client';

import { useState, useEffect, useCallback } from 'react';
import { useTranslation, StaticText } from '@/lib/i18n';
import TopBar from '@/components/TopBar';
import { Plus, Pencil, Trash2, Shield, User as UserIcon, X, Check } from 'lucide-react';

interface UserData {
  id: number;
  email: string;
  name: string;
  role: 'admin' | 'customer';
  language: string;
  theme: string;
  active: number;
  created_at: string;
  permissions: string[];
}

const ALL_SECTIONS = [
  { key: 'dashboard', labelKey: 'nav.dashboard' },
  { key: 'shopify-products', labelKey: 'nav.myProducts' },
  { key: 'products', labelKey: 'nav.viralTracker' },
  { key: 'niche-scraper', labelKey: 'nav.nicheScraper' },
  { key: 'store-builder', labelKey: 'nav.storeBuilder' },
  { key: 'create-ad-videos', labelKey: 'nav.createAdVideos' },
  { key: 'ad-manager', labelKey: 'nav.adManager' },
  { key: 'social-media', labelKey: 'nav.socialMedia' },
];

export default function AdminUsersPage() {
  const { t } = useTranslation();
  const [users, setUsers] = useState<UserData[]>([]);
  const [loading, setLoading] = useState(true);
  const [showCreate, setShowCreate] = useState(false);
  const [editUser, setEditUser] = useState<UserData | null>(null);
  const [permUser, setPermUser] = useState<UserData | null>(null);

  const fetchUsers = useCallback(async () => {
    const res = await fetch('/api/admin/users');
    const data = await res.json();
    setUsers(data.users || []);
    setLoading(false);
  }, []);

  useEffect(() => { fetchUsers(); }, [fetchUsers]);

  return (
    <div>
      <TopBar title={t('admin.title')} subtitle={t('admin.subtitle')} />

      <div style={{ padding: '24px' }}>
        {/* Header */}
        <div className="flex items-center justify-between mb-6">
          <div />
          <button
            onClick={() => setShowCreate(true)}
            className="flex items-center gap-2 rounded-lg border-none cursor-pointer font-medium transition-all"
            style={{
              padding: '10px 20px',
              background: 'var(--accent)',
              color: 'var(--accent-text)',
              fontSize: 14,
            }}
          >
            <Plus size={18} />
            {t('admin.createUser')}
          </button>
        </div>

        {/* Users table */}
        <div
          className="rounded-xl overflow-hidden"
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
          }}
        >
          <table className="w-full" style={{ borderCollapse: 'collapse' }}>
            <thead>
              <tr style={{ borderBottom: '1px solid var(--border)' }}>
                {[t('common.name'), t('auth.email'), t('common.role'), t('common.status'), t('common.actions')].map(h => (
                  <th
                    key={h}
                    className="text-left text-xs font-semibold uppercase tracking-wider"
                    style={{
                      padding: '12px 16px',
                      color: 'var(--text-muted)',
                    }}
                  >
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {loading ? (
                <tr>
                  <td colSpan={5} className="text-center text-sm" style={{ padding: 40, color: 'var(--text-muted)' }}>
                    {t('common.loading')}
                  </td>
                </tr>
              ) : users.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-center text-sm" style={{ padding: 40, color: 'var(--text-muted)' }}>
                    {t('admin.noUsers')}
                  </td>
                </tr>
              ) : (
                users.map(user => (
                  <tr
                    key={user.id}
                    className="transition-colors"
                    style={{ borderBottom: '1px solid var(--border)' }}
                    onMouseEnter={e => (e.currentTarget.style.background = 'var(--surface-2)')}
                    onMouseLeave={e => (e.currentTarget.style.background = 'transparent')}
                  >
                    <td style={{ padding: '12px 16px' }}>
                      <div className="flex items-center gap-3">
                        <div
                          className="w-8 h-8 rounded-full flex items-center justify-center text-xs font-bold"
                          style={{
                            background: user.role === 'admin' ? 'var(--accent-light)' : 'var(--surface-2)',
                            color: user.role === 'admin' ? 'var(--accent)' : 'var(--text-muted)',
                          }}
                        >
                          {user.name.charAt(0).toUpperCase()}
                        </div>
                        <span className="font-medium text-sm" style={{ color: 'var(--text)' }}>
                          {user.name}
                        </span>
                      </div>
                    </td>
                    <td className="text-sm" style={{ padding: '12px 16px', color: 'var(--text-secondary)' }}>
                      {user.email}
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <span
                        className="inline-flex items-center gap-1 text-xs font-medium rounded-full"
                        style={{
                          padding: '3px 10px',
                          background: user.role === 'admin' ? 'var(--accent-light)' : 'var(--surface-2)',
                          color: user.role === 'admin' ? 'var(--accent)' : 'var(--text-muted)',
                        }}
                      >
                        {user.role === 'admin' ? <Shield size={12} /> : <UserIcon size={12} />}
                        {user.role === 'admin' ? t('admin.roleAdmin') : t('admin.roleCustomer')}
                      </span>
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <span
                        className="inline-flex items-center gap-1 text-xs font-medium rounded-full"
                        style={{
                          padding: '3px 10px',
                          background: user.active ? 'var(--success-light)' : 'var(--danger-light)',
                          color: user.active ? 'var(--success)' : 'var(--danger)',
                        }}
                      >
                        {user.active ? t('common.active') : t('common.inactive')}
                      </span>
                    </td>
                    <td style={{ padding: '12px 16px' }}>
                      <div className="flex items-center gap-1">
                        <button
                          onClick={() => setPermUser(user)}
                          className="p-2 rounded-lg border-none cursor-pointer transition-all"
                          style={{ background: 'transparent', color: 'var(--text-muted)' }}
                          title={t('admin.permissions')}
                        >
                          <Shield size={16} />
                        </button>
                        <button
                          onClick={() => setEditUser(user)}
                          className="p-2 rounded-lg border-none cursor-pointer transition-all"
                          style={{ background: 'transparent', color: 'var(--text-muted)' }}
                          title={t('common.edit')}
                        >
                          <Pencil size={16} />
                        </button>
                        <button
                          onClick={async () => {
                            if (!confirm(t('admin.deleteConfirm'))) return;
                            await fetch(`/api/admin/users/${user.id}`, { method: 'DELETE' });
                            fetchUsers();
                          }}
                          className="p-2 rounded-lg border-none cursor-pointer transition-all"
                          style={{ background: 'transparent', color: 'var(--danger)' }}
                          title={t('common.delete')}
                        >
                          <Trash2 size={16} />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>

      {/* Create/Edit modal */}
      {(showCreate || editUser) && (
        <UserModal
          user={editUser}
          onClose={() => { setShowCreate(false); setEditUser(null); }}
          onSave={() => { setShowCreate(false); setEditUser(null); fetchUsers(); }}
          t={t}
        />
      )}

      {/* Permissions modal */}
      {permUser && (
        <PermissionsModal
          user={permUser}
          onClose={() => setPermUser(null)}
          onSave={() => { setPermUser(null); fetchUsers(); }}
          t={t}
        />
      )}
    </div>
  );
}

function UserModal({
  user,
  onClose,
  onSave,
  t,
}: {
  user: UserData | null;
  onClose: () => void;
  onSave: () => void;
  t: (key: string) => string;
}) {
  const [name, setName] = useState(user?.name || '');
  const [email, setEmail] = useState(user?.email || '');
  const [password, setPassword] = useState('');
  const [role, setRole] = useState<string>(user?.role || 'customer');
  const [language, setLanguage] = useState(user?.language || 'tr');
  const [saving, setSaving] = useState(false);

  const inputStyle: React.CSSProperties = {
    width: '100%',
    padding: '10px 14px',
    background: 'var(--surface-2)',
    border: '1px solid var(--border)',
    borderRadius: 8,
    color: 'var(--text)',
    fontSize: 14,
    outline: 'none',
  };

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSaving(true);

    if (user) {
      const body: Record<string, string> = { name, email, role, language };
      if (password) body.password = password;
      await fetch(`/api/admin/users/${user.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    } else {
      await fetch('/api/admin/users', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, email, password, role, language }),
      });
    }

    onSave();
  }

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        className="rounded-xl w-full"
        style={{
          maxWidth: 480,
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          padding: '32px',
          margin: '0 16px',
        }}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-6">
          <h2 className="text-lg font-semibold m-0" style={{ color: 'var(--text)' }}>
            {user ? t('admin.editUser') : t('admin.createUser')}
          </h2>
          <button
            onClick={onClose}
            className="p-1 rounded border-none cursor-pointer"
            style={{ background: 'transparent', color: 'var(--text-muted)' }}
          >
            <X size={20} />
          </button>
        </div>

        <form onSubmit={handleSubmit}>
          <div className="mb-4">
            <label className="block text-sm font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
              {t('admin.userName')}
            </label>
            <input value={name} onChange={e => setName(e.target.value)} required style={inputStyle} />
          </div>

          <div className="mb-4">
            <label className="block text-sm font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
              {t('admin.userEmail')}
            </label>
            <input type="email" value={email} onChange={e => setEmail(e.target.value)} required style={inputStyle} />
          </div>

          <div className="mb-4">
            <label className="block text-sm font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
              {t('admin.userPassword')} {user && <span style={{ color: 'var(--text-muted)', fontWeight: 400 }}><StaticText text={"(leave blank to keep)"} /></span>}
            </label>
            <input
              type="password"
              value={password}
              onChange={e => setPassword(e.target.value)}
              required={!user}
              style={inputStyle}
            />
          </div>

          <div className="grid grid-cols-2 gap-4 mb-6">
            <div>
              <label className="block text-sm font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                {t('admin.userRole')}
              </label>
              <select value={role} onChange={e => setRole(e.target.value)} style={inputStyle}>
                <option value="customer">{t('admin.roleCustomer')}</option>
                <option value="admin">{t('admin.roleAdmin')}</option>
              </select>
            </div>
            <div>
              <label className="block text-sm font-medium mb-1.5" style={{ color: 'var(--text-secondary)' }}>
                {t('admin.userLanguage')}
              </label>
              <select value={language} onChange={e => setLanguage(e.target.value)} style={inputStyle}>
                <option value="tr">{t('language.tr')}</option>
                <option value="en">{t('language.en')}</option>
              </select>
            </div>
          </div>

          <div className="flex gap-3 justify-end">
            <button
              type="button"
              onClick={onClose}
              className="rounded-lg cursor-pointer font-medium transition-all"
              style={{
                padding: '10px 20px',
                background: 'var(--surface-2)',
                border: '1px solid var(--border)',
                color: 'var(--text-secondary)',
                fontSize: 14,
              }}
            >
              {t('common.cancel')}
            </button>
            <button
              type="submit"
              disabled={saving}
              className="rounded-lg border-none cursor-pointer font-medium transition-all"
              style={{
                padding: '10px 20px',
                background: 'var(--accent)',
                color: 'var(--accent-text)',
                fontSize: 14,
                opacity: saving ? 0.7 : 1,
              }}
            >
              {saving ? t('common.loading') : t('common.save')}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

function PermissionsModal({
  user,
  onClose,
  onSave,
  t,
}: {
  user: UserData;
  onClose: () => void;
  onSave: () => void;
  t: (key: string) => string;
}) {
  const [perms, setPerms] = useState<Record<string, boolean>>(() => {
    const map: Record<string, boolean> = {};
    for (const s of ALL_SECTIONS) {
      map[s.key] = user.permissions.includes(s.key);
    }
    return map;
  });
  const [saving, setSaving] = useState(false);

  async function handleSave() {
    setSaving(true);
    await fetch(`/api/admin/users/${user.id}/permissions`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ permissions: perms }),
    });
    onSave();
  }

  const allChecked = Object.values(perms).every(Boolean);

  return (
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center"
      style={{ background: 'rgba(0,0,0,0.5)', backdropFilter: 'blur(4px)' }}
      onClick={onClose}
    >
      <div
        className="rounded-xl w-full"
        style={{
          maxWidth: 480,
          background: 'var(--surface)',
          border: '1px solid var(--border)',
          padding: '32px',
          margin: '0 16px',
        }}
        onClick={e => e.stopPropagation()}
      >
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-lg font-semibold m-0" style={{ color: 'var(--text)' }}>
            {t('admin.permissions')}
          </h2>
          <button
            onClick={onClose}
            className="p-1 rounded border-none cursor-pointer"
            style={{ background: 'transparent', color: 'var(--text-muted)' }}
          >
            <X size={20} />
          </button>
        </div>
        <p className="text-sm mb-6" style={{ color: 'var(--text-muted)', margin: '4px 0 0' }}>
          {user.name} &mdash; {t('admin.permissionsSubtitle')}
        </p>

        {/* Toggle all */}
        <label
          className="flex items-center gap-3 rounded-lg cursor-pointer mb-3"
          style={{
            padding: '10px 14px',
            background: 'var(--surface-2)',
            border: '1px solid var(--border)',
          }}
        >
          <input
            type="checkbox"
            checked={allChecked}
            onChange={() => {
              const val = !allChecked;
              const updated: Record<string, boolean> = {};
              for (const s of ALL_SECTIONS) updated[s.key] = val;
              setPerms(updated);
            }}
            className="accent-[var(--accent)]"
            style={{ width: 18, height: 18 }}
          />
          <span className="text-sm font-medium" style={{ color: 'var(--text)' }}>
            {t('admin.allSections')}
          </span>
        </label>

        {/* Individual sections */}
        <div className="space-y-1 mb-6">
          {ALL_SECTIONS.map(s => (
            <label
              key={s.key}
              className="flex items-center gap-3 rounded-lg cursor-pointer transition-all"
              style={{ padding: '9px 14px' }}
            >
              <input
                type="checkbox"
                checked={perms[s.key] ?? false}
                onChange={() => setPerms(p => ({ ...p, [s.key]: !p[s.key] }))}
                className="accent-[var(--accent)]"
                style={{ width: 16, height: 16 }}
              />
              <span className="text-sm" style={{ color: 'var(--text-secondary)' }}>
                {t(s.labelKey)}
              </span>
              {perms[s.key] && (
                <Check size={14} className="ml-auto" style={{ color: 'var(--accent)' }} />
              )}
            </label>
          ))}
        </div>

        <div className="flex gap-3 justify-end">
          <button
            onClick={onClose}
            className="rounded-lg cursor-pointer font-medium transition-all"
            style={{
              padding: '10px 20px',
              background: 'var(--surface-2)',
              border: '1px solid var(--border)',
              color: 'var(--text-secondary)',
              fontSize: 14,
            }}
          >
            {t('common.cancel')}
          </button>
          <button
            onClick={handleSave}
            disabled={saving}
            className="rounded-lg border-none cursor-pointer font-medium transition-all"
            style={{
              padding: '10px 20px',
              background: 'var(--accent)',
              color: 'var(--accent-text)',
              fontSize: 14,
              opacity: saving ? 0.7 : 1,
            }}
          >
            {saving ? t('common.loading') : t('common.save')}
          </button>
        </div>
      </div>
    </div>
  );
}
