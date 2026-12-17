import { useTranslation } from 'react-i18next';
import { useAppUpdating } from '../pwa';

/** Full-screen notice while a new version installs. No buttons on purpose: the update is not optional. */
export function UpdateOverlay() {
  const { t } = useTranslation();
  if (!useAppUpdating()) return null;
  return (
    <div role="alertdialog" aria-modal="true" aria-live="assertive" aria-labelledby="upd-title" className="fixed inset-0 z-[100000] flex flex-col items-center justify-center gap-4 bg-surface p-6 text-center text-fg">
      <div aria-hidden="true" className="h-10 w-10 animate-spin rounded-full border-4 border-line border-t-brand-600" />
      <h2 id="upd-title" className="text-xl font-semibold">
        {t('pwa.updatingTitle')}
      </h2>
      <p className="max-w-sm text-sm text-fg-muted">{t('pwa.updatingBody')}</p>
    </div>
  );
}
