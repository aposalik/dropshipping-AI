'use client';

import { createContext, useContext, useEffect, useState, useCallback } from 'react';
import en from '@/locales/en.json';
import tr from '@/locales/tr.json';

export type Locale = 'en' | 'tr';

const translations: Record<Locale, Record<string, unknown>> = { en, tr };

function getNestedValue(obj: Record<string, unknown>, path: string): string {
  const keys = path.split('.');
  let current: unknown = obj;
  for (const key of keys) {
    if (current == null || typeof current !== 'object') return path;
    current = (current as Record<string, unknown>)[key];
  }
  return typeof current === 'string' ? current : path;
}

interface I18nCtx {
  locale: Locale;
  setLocale: (l: Locale) => void;
  t: (key: string) => string;
  /** Translate exact static UI copy while leaving API/user/generated data untouched. */
  tx: (source: string) => string;
}

const I18nContext = createContext<I18nCtx>({
  locale: 'en',
  setLocale: () => {},
  t: (key) => key,
  tx: (source) => source,
});

export function LanguageProvider({ children }: { children: React.ReactNode }) {
  const [locale, setLocaleState] = useState<Locale>('en');

  useEffect(() => {
    const stored = localStorage.getItem('sellora-locale') as Locale | null;
    if (stored && translations[stored]) {
      setLocaleState(stored);
      document.documentElement.lang = stored;
    }
  }, []);

  const setLocale = useCallback((l: Locale) => {
    setLocaleState(l);
    localStorage.setItem('sellora-locale', l);
    document.documentElement.lang = l;
  }, []);

  const t = useCallback((key: string): string => {
    return getNestedValue(translations[locale], key);
  }, [locale]);

  const tx = useCallback((source: string): string => {
    const catalog = translations[locale].staticUi;
    if (catalog == null || typeof catalog !== 'object') return source;
    const translated = (catalog as Record<string, unknown>)[source];
    return typeof translated === 'string' ? translated : source;
  }, [locale]);

  return (
    <I18nContext.Provider value={{ locale, setLocale, t, tx }}>
      {children}
    </I18nContext.Provider>
  );
}

export function useTranslation() {
  return useContext(I18nContext);
}

/**
 * Localizes a static JSX text node by exact catalog match. Dynamic values are
 * intentionally never passed through this component, so API and user content
 * cannot be translated accidentally.
 */
export function StaticText({ text }: { text: string }) {
  const { tx } = useTranslation();
  return <>{tx(text)}</>;
}
