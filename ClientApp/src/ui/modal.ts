import Swal from 'sweetalert2';
import i18n from '../i18n';

export type ModalKind = 'info' | 'success' | 'warning' | 'danger';

export interface ModalOptions {
  title: string;
  text?: string;
  kind?: ModalKind;
  confirmText?: string;
  cancelText?: string;
}

const ICONS: Record<ModalKind, string> = {
  info: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round"><circle cx="12" cy="12" r="10"/><path d="M12 16v-4M12 8h.01"/></svg>',
  success: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  warning: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>',
  danger: '<svg viewBox="0 0 24 24" width="30" height="30" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18M8 6V4h8v2M19 6l-1 14H6L5 6M10 11v6M14 11v6"/></svg>',
};

let open = false;
const idle = new Set<() => void>();
export const isModalOpen = () => open;
/** Lets the toast queue wait for a modal, since SweetAlert2 shows one popup at a time. */
export const onModalIdle = (fn: () => void) => {
  idle.add(fn);
  return () => idle.delete(fn);
};

async function show(o: ModalOptions, withCancel: boolean): Promise<boolean> {
  const kind = o.kind ?? 'info';
  open = true;
  try {
    const r = await Swal.fire({
      title: o.title,
      text: o.text,
      iconHtml: ICONS[kind],
      showCancelButton: withCancel,
      confirmButtonText: o.confirmText ?? i18n.t(withCancel ? 'modal.confirm' : 'modal.ok'),
      cancelButtonText: o.cancelText ?? i18n.t('modal.cancel'),
      reverseButtons: true,
      focusCancel: withCancel && kind === 'danger', // a destructive confirm is never the default key press
      buttonsStyling: false,
      customClass: {
        container: 'app-modal-container',
        popup: `app-modal app-modal--${kind}`,
        icon: 'app-modal__icon',
        title: 'app-modal__title',
        htmlContainer: 'app-modal__text',
        actions: 'app-modal__actions',
        confirmButton: 'app-btn app-btn--primary',
        cancelButton: 'app-btn app-btn--ghost',
      },
    });
    return r.isConfirmed;
  } finally {
    open = false;
    idle.forEach((fn) => fn());
  }
}

export const modal = {
  /** Resolves true when confirmed, false when dismissed. */
  confirm: (o: ModalOptions) => show(o, true),
  /** One button; resolves when closed. */
  alert: async (o: ModalOptions) => void (await show(o, false)),
  warning: async (o: Omit<ModalOptions, 'kind'>) => void (await show({ ...o, kind: 'warning' }, false)),
  /** Shortcut for "are you sure" before a destructive action. */
  confirmDelete: (o: Partial<ModalOptions> = {}) =>
    show({ title: i18n.t('modal.deleteTitle'), text: i18n.t('modal.deleteText'), kind: 'danger', confirmText: i18n.t('modal.delete'), ...o }, true),
};
