import { useTranslation } from 'react-i18next';
import { footerText } from './footerText';

/**
 * Generic footer: `footer.line` is the project's own credit text (edit it in src/locales).
 * Put it as the last child of an IonContent or page; it is not fixed, so it never covers content.
 */
export function SiteFooter() {
  useTranslation(); // re-render on language change
  const f = footerText();
  return (
    <footer
      data-testid="site-footer"
      className="flex w-full flex-wrap items-center justify-center gap-x-4 gap-y-2 border-t border-line bg-surface-2 px-4 py-3 text-center text-xs text-fg-muted"
    >
      <span>{f.line}</span>
      <span aria-hidden="true" className="opacity-50">
        ·
      </span>
      <span>{f.copyright}</span>
    </footer>
  );
}
