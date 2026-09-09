'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { useTheme } from '@/lib/theme';
import { useTranslation, Locale, StaticText } from '@/lib/i18n';
import { Sun, Moon, Globe, Eye, EyeOff } from 'lucide-react';

export default function LoginPage() {
  const router = useRouter();
  const { theme, toggleTheme } = useTheme();
  const { locale, setLocale, t } = useTranslation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  async function handleLogin(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError('');

    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ email, password }),
      });

      if (res.ok) {
        const data = await res.json();
        if (data.user?.theme) {
          localStorage.setItem('sellora-theme', data.user.theme);
          document.documentElement.setAttribute('data-theme', data.user.theme);
        }
        if (data.user?.language) {
          localStorage.setItem('sellora-locale', data.user.language);
          document.documentElement.lang = data.user.language;
        }
        router.push('/dashboard');
      } else {
        setError(
          res.status >= 500
            ? 'Login service is temporarily unavailable. Please try again.'
            : t('auth.invalidCredentials')
        );
        setLoading(false);
      }
    } catch {
      setError('Cannot reach the login service. Please try again.');
      setLoading(false);
    }
  }

  return (
    <div
      className="flex flex-col items-center justify-center relative"
      style={{
        minHeight: '100vh',
        background: 'var(--bg)',
      }}
    >
      {/* Top controls */}
      <div className="absolute top-4 right-4 flex items-center gap-2">
        <button
          onClick={() => setLocale(locale === 'en' ? 'tr' : 'en' as Locale)}
          className="flex items-center gap-1.5 rounded-lg border-none cursor-pointer transition-all"
          style={{
            padding: '8px 12px',
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            color: 'var(--text-secondary)',
            fontSize: 13,
            fontWeight: 500,
          }}
        >
          <Globe size={15} />
          <span>{locale === 'en' ? 'TR' : 'EN'}</span>
        </button>
        <button
          onClick={toggleTheme}
          className="flex items-center justify-center rounded-lg border-none cursor-pointer transition-all"
          style={{
            padding: '8px',
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            color: 'var(--text-secondary)',
            width: 36,
            height: 36,
          }}
        >
          {theme === 'dark' ? <Sun size={16} /> : <Moon size={16} />}
        </button>
      </div>

      {/* Login card */}
      <div
        className="w-full"
        style={{
          maxWidth: 400,
          padding: '0 24px',
        }}
      >
        <div
          className="rounded-xl"
          style={{
            background: 'var(--surface)',
            border: '1px solid var(--border)',
            padding: '40px 36px',
            boxShadow: 'var(--shadow-lg)',
          }}
        >
          {/* Logo + brand */}
          <div className="flex flex-col items-center mb-8">
            <img
              src={theme === 'dark' ? '/sellora-white.png' : '/sellora-black.png'}
              alt="Sellora"
              style={{ width: 56, height: 56, marginBottom: 16 }}
            />
            <h1 className="text-xl font-bold m-0" style={{ color: 'var(--text)' }}>
              {t('auth.signIn')}
            </h1>
            <p className="text-sm m-0 mt-1" style={{ color: 'var(--text-muted)' }}>
              {t('auth.signInSubtitle')}
            </p>
          </div>

          {/* Form */}
          <form onSubmit={handleLogin}>
            {/* Email */}
            <div className="mb-4">
              <label
                className="block text-sm font-medium mb-1.5"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t('auth.email')}
              </label>
              <input
                type="email"
                value={email}
                onChange={e => setEmail(e.target.value)}
                required
                placeholder={t('auth.emailPlaceholder')}
                className="w-full rounded-lg outline-none transition-all"
                style={{
                  padding: '10px 14px',
                  background: 'var(--surface-2)',
                  border: '1px solid var(--border)',
                  color: 'var(--text)',
                  fontSize: 14,
                }}
                onFocus={e => e.target.style.borderColor = 'var(--accent)'}
                onBlur={e => e.target.style.borderColor = 'var(--border)'}
              />
            </div>

            {/* Password */}
            <div className="mb-6">
              <label
                className="block text-sm font-medium mb-1.5"
                style={{ color: 'var(--text-secondary)' }}
              >
                {t('auth.password')}
              </label>
              <div className="relative">
                <input
                  type={showPassword ? 'text' : 'password'}
                  value={password}
                  onChange={e => setPassword(e.target.value)}
                  required
                  placeholder={t('auth.passwordPlaceholder')}
                  className="w-full rounded-lg outline-none transition-all pr-10"
                  style={{
                    padding: '10px 14px',
                    background: 'var(--surface-2)',
                    border: '1px solid var(--border)',
                    color: 'var(--text)',
                    fontSize: 14,
                  }}
                  onFocus={e => e.target.style.borderColor = 'var(--accent)'}
                  onBlur={e => e.target.style.borderColor = 'var(--border)'}
                />
                <button
                  type="button"
                  onClick={() => setShowPassword(!showPassword)}
                  className="absolute right-0 top-0 bottom-0 flex items-center justify-center border-none cursor-pointer"
                  style={{
                    width: 40,
                    background: 'transparent',
                    color: 'var(--text-muted)',
                  }}
                >
                  {showPassword ? <EyeOff size={16} /> : <Eye size={16} />}
                </button>
              </div>
            </div>

            {/* Error */}
            {error && (
              <div
                className="rounded-lg mb-4 text-sm"
                style={{
                  background: 'var(--danger-light)',
                  border: '1px solid var(--danger)',
                  padding: '10px 14px',
                  color: 'var(--danger)',
                }}
              >
                {error}
              </div>
            )}

            {/* Submit */}
            <button
              type="submit"
              disabled={loading}
              className="w-full rounded-lg border-none font-semibold cursor-pointer transition-all"
              style={{
                padding: '12px',
                background: 'var(--accent)',
                color: 'var(--accent-text)',
                fontSize: 15,
                opacity: loading ? 0.7 : 1,
                cursor: loading ? 'not-allowed' : 'pointer',
              }}
            >
              {loading ? t('auth.signingIn') : t('auth.signIn')}
            </button>
          </form>
        </div>

        {/* Footer */}
        <p
          className="text-center text-xs mt-6"
          style={{ color: 'var(--text-muted)' }}
        >
          <StaticText text="Sellora &mdash; AI Commerce Platform" /></p>
      </div>
    </div>
  );
}
