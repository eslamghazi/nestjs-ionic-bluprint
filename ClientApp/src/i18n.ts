import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';

import ar from './locales/ar.json';
import en from './locales/en.json';

/** To add a language: drop a JSON in src/locales and add one line here. */
export const LANGUAGES = [
  { code: 'ar', label: 'العربية', dir: 'rtl' },
  { code: 'en', label: 'English', dir: 'ltr' },
] as const;

export type LanguageCode = (typeof LANGUAGES)[number]['code'];

const STORAGE_KEY = 'lang';
const DEFAULT: LanguageCode = 'ar';
const isSupported = (v: unknown): v is LanguageCode => LANGUAGES.some((l) => l.code === v);

const saved = (() => {
  try {
    return localStorage.getItem(STORAGE_KEY);
  } catch {
    return null;
  }
})();

void i18n.use(initReactI18next).init({
  resources: { ar: { translation: ar }, en: { translation: en } },
  lng: isSupported(saved) ? saved : DEFAULT,
  fallbackLng: 'en',
  interpolation: { escapeValue: false },
});

// The document must flip direction with the language, and the choice must survive a reload.
const applyLanguage = (lng: string) => {
  const lang = LANGUAGES.find((l) => l.code === lng) ?? LANGUAGES[0];
  document.documentElement.lang = lang.code;
  document.documentElement.dir = lang.dir;
  try {
    localStorage.setItem(STORAGE_KEY, lang.code);
  } catch {
    /* ignore */
  }
};
applyLanguage(i18n.language);
i18n.on('languageChanged', applyLanguage);

export const setLanguage = (code: LanguageCode) => i18n.changeLanguage(code);

export default i18n;
