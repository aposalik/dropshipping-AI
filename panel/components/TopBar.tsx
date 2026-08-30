'use client';

import { useTheme } from '@/lib/theme';
import { useTranslation, Locale } from '@/lib/i18n';
import { Sun, Moon, Globe } from 'lucide-react';

interface TopBarProps {
  title?: string;
  subtitle?: string;
}

export default function TopBar({ title, subtitle }: TopBarProps) {
  const { theme, toggleTheme } = useTheme();
  const { locale, setLocale, t } = useTranslation();

  return (
    <header
      className="sticky top-0 z-40 flex items-center justify-between backdrop-blur-sm border-b"
      style={{
        background: 'var(--topbar-bg)',
        borderColor: 'var(--border)',
        padding: '16px 24px',
        minHeight: 64,
      }}
    >
      {/* Left: Page title */}
      <div>
        {title && (
          <h1 className="text-lg font-semibold m-0" style={{ color: 'var(--text)' }}>
            {title}
          </h1>
        )}
        {subtitle && (
          <p className="text-sm m-0 mt-0.5" style={{ color: 'var(--text-muted)' }}>
            {subtitle}
          </p>
        )}
      </div>

      {/* Right: Controls */}
      <div className="flex items-center gap-2">
        {/* Language toggle */}
        <button
          onClick={() => setLocale(locale === 'en' ? 'tr' : 'en' as Locale)}
          className="flex items-center gap-1.5 rounded-lg border-none cursor-pointer transition-all duration-150"
          style={{
            padding: '8px 12px',
            background: 'var(--surface-2)',
            color: 'var(--text-secondary)',
            fontSize: 13,
            fontWeight: 500,
          }}
          title={t('language.switch')}
        >
          <Globe size={16} />
          <span>{locale === 'en' ? 'TR' : 'EN'}</span>
        </button>

        {/* Theme toggle */}
        <button
          onClick={toggleTheme}
          className="flex items-center justify-center rounded-lg border-none cursor-pointer transition-all duration-150"
          style={{
            padding: '8px',
            background: 'var(--surface-2)',
            color: 'var(--text-secondary)',
            width: 36,
            height: 36,
          }}
          title={t('theme.toggle')}
        >
          {theme === 'dark' ? <Sun size={18} /> : <Moon size={18} />}
        </button>
      </div>
    </header>
  );
}
