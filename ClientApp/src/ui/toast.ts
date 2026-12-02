import Swal from 'sweetalert2';
import { errorMessage } from './errors';
import { isLoaderOpen, onLoaderIdle } from './loader';
import { isModalOpen, onModalIdle } from './modal';

type Kind = 'success' | 'error' | 'warning' | 'info';

const ICONS: Record<Kind, string> = {
  success: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M20 6 9 17l-5-5"/></svg>',
  error: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M18 6 6 18M6 6l12 12"/></svg>',
  warning: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round" stroke-linejoin="round"><path d="M12 9v4M12 17h.01"/><path d="M10.3 3.9 1.8 18a2 2 0 0 0 1.7 3h17a2 2 0 0 0 1.7-3L13.7 3.9a2 2 0 0 0-3.4 0z"/></svg>',
  info: '<svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2.5" stroke-linecap="round"><path d="M12 16v-4M12 8h.01"/><circle cx="12" cy="12" r="10"/></svg>',
};

const MAX_QUEUE = 3;
const queue: { kind: Kind; text: string }[] = [];
let showing = false;

async function flush() {
  // SweetAlert2 shows one popup at a time: wait for the loader, then drain.
  if (showing || isLoaderOpen() || isModalOpen()) return;
  const next = queue.shift();
  if (!next) return;
  showing = true;
  await Swal.fire({
    toast: true,
    position: 'top-end',
    showConfirmButton: false,
    timer: next.kind === 'error' ? 5000 : 3000,
    timerProgressBar: true,
    iconHtml: ICONS[next.kind],
    title: next.text,
    customClass: { popup: `app-toast app-toast--${next.kind}`, icon: 'app-toast__icon' },
    didOpen: (el) => {
      el.addEventListener('mouseenter', Swal.stopTimer);
      el.addEventListener('mouseleave', Swal.resumeTimer);
    },
  });
  showing = false;
  void flush();
}

onLoaderIdle(() => void flush());
onModalIdle(() => void flush());

function push(kind: Kind, text: string) {
  if (queue.length >= MAX_QUEUE) queue.shift();
  queue.push({ kind, text });
  void flush();
}

export const toast = {
  success: (text: string) => push('success', text),
  error: (text: string) => push('error', text),
  warning: (text: string) => push('warning', text),
  info: (text: string) => push('info', text),
  fromError: (err: unknown) => push('error', errorMessage(err)),
};
