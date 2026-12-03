import React, { createContext, useCallback, useContext, useEffect, useMemo, useState } from 'react';
import { Language } from '../types/simulation';

interface LanguageContextValue {
  lang: Language;
  setLang: (next: Language) => void;
  isEn: boolean;
  t: <T>(en: T, ru: T) => T;
}

const STORAGE_KEY = 'epicenter_lang';

const LanguageContext = createContext<LanguageContextValue>({
  lang: 'en',
  setLang: () => {},
  isEn: true,
  t: (en) => en,
});

export const LanguageProvider: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const [lang, setLangState] = useState<Language>(() => {
    try {
      const saved = window.localStorage.getItem(STORAGE_KEY);
      if (saved === 'en' || saved === 'ru') return saved;
    } catch {
      // Ignore storage access errors
    }
    return 'en';
  });

  const setLang = useCallback((next: Language) => {
    setLangState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      // Ignore storage access errors
    }
  }, []);

  useEffect(() => {
    document.documentElement.lang = lang;
    document.title =
      lang === 'en'
        ? 'EPICENTER — 3D Nuclear Detonation & Effects Simulator'
        : 'ЭПИЦЕНТР — 3D-симулятор последствий ядерного взрыва';
  }, [lang]);

  const t = useCallback(<T,>(en: T, ru: T): T => (lang === 'en' ? en : ru), [lang]);

  const value = useMemo(
    () => ({
      lang,
      setLang,
      isEn: lang === 'en',
      t,
    }),
    [lang, setLang, t]
  );

  return <LanguageContext.Provider value={value}>{children}</LanguageContext.Provider>;
};

export function useLanguage(): LanguageContextValue {
  return useContext(LanguageContext);
}
