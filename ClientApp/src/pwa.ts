import { registerSW } from 'virtual:pwa-register';
import i18n from './i18n';
import { toast } from './ui/toast';

// autoUpdate: a new build installs and reloads itself; we only announce first-time offline readiness.
registerSW({
  immediate: true,
  onOfflineReady: () => toast.info(i18n.t('pwa.offlineReady')),
  onRegisteredSW: (_url, reg) => {
    if (reg) setInterval(() => void reg.update(), 60 * 60 * 1000);
  },
});
