import { useTranslation } from 'react-i18next';
import { footerText } from './footerText';

/**
 * Generic footer: who built it, with the maker's wordmark. Use it through `AppPage` so it sits at the foot of every screen;
 * it is not fixed, so it never covers content. One mark per mode, both in the markup: an <img> cannot follow the theme.
 */
export function SiteFooter() {
  const { t } = useTranslation();
  const f = footerText();
  return (
    <footer
      data-testid="site-footer"
      className="flex w-full flex-wrap items-center justify-center gap-x-3 gap-y-2 border-t border-line bg-surface-2 px-4 py-3 text-center text-xs text-fg-muted"
    >
      <span>{t('footer.builtBy')}</span>
      <span aria-hidden="true" className="opacity-50">
        ·
      </span>
      <span className="inline-flex items-center gap-2">
        {t('footer.poweredBy')}
        <img className="block h-7 w-auto dark:hidden" src="/Calaix_Logos/Calaix_AI-light.svg" alt="CalaixAI" />
        <img className="hidden h-7 w-auto dark:block" src="/Calaix_Logos/Calaix_AI-dark.svg" alt="" aria-hidden="true" />
      </span>
      <span aria-hidden="true" className="opacity-50">
        ·
      </span>
      <span>{f.copyright}</span>
    </footer>
  );
}
