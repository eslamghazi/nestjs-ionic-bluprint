import { useTranslation } from 'react-i18next';
import { setLanguage } from '../i18n';
import { useTheme } from '../theme/theme';

const btn =
  'rounded-lg border border-line px-3 py-1.5 text-sm font-medium transition-colors hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brand-500';

/** Language and light/dark switch: the same two controls on every screen, signed in or not. */
export function PreferencesBar() {
  const { t, i18n } = useTranslation();
  const { resolved, setMode } = useTheme();
  return (
    <nav className="flex items-center gap-2" aria-label={t('landing.preferences')}>
      <button type="button" className={btn} onClick={() => setLanguage(i18n.language === 'ar' ? 'en' : 'ar')}>
        {t('home.language')}
      </button>
      <button type="button" className={btn} aria-pressed={resolved === 'dark'} onClick={() => setMode(resolved === 'dark' ? 'light' : 'dark')}>
        {resolved === 'dark' ? t('landing.light') : t('landing.dark')}
      </button>
    </nav>
  );
}
