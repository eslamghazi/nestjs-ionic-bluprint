import { useTranslation } from 'react-i18next';
import { setLanguage } from '../i18n';
import { useTheme } from '../theme/theme';

/** Language and light/dark switching, for whatever UI is put on top. */
export function usePreferences() {
  const { i18n } = useTranslation();
  const { resolved, setMode } = useTheme();
  return {
    language: i18n.language,
    toggleLanguage: () => setLanguage(i18n.language === 'ar' ? 'en' : 'ar'),
    theme: resolved,
    toggleTheme: () => setMode(resolved === 'dark' ? 'light' : 'dark'),
  };
}
