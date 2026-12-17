import { useTranslation } from 'react-i18next';

/** What the footer says: the maker's credit and its wordmark files (one per theme). Same words the exports print (see footerText). */
export function useFooter() {
  const { t } = useTranslation();
  return {
    builtBy: t('footer.builtBy'),
    poweredBy: t('footer.poweredBy'),
    brand: 'CalaixAI',
    markLight: '/Calaix_Logos/Calaix_AI-light.svg',
    markDark: '/Calaix_Logos/Calaix_AI-dark.svg',
  };
}
