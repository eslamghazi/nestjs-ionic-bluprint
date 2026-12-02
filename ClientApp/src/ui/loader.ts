import Swal from 'sweetalert2';
import i18n from '../i18n';

/**
 * One global loader. Calls are refcounted, so overlapping requests share a single overlay.
 * It appears only after SHOW_DELAY (fast calls never flash) and stays at least MIN_VISIBLE.
 */
const SHOW_DELAY = 150;
const MIN_VISIBLE = 350;

let count = 0;
let open = false;
let openedAt = 0;
let showTimer: ReturnType<typeof setTimeout> | undefined;
let hideTimer: ReturnType<typeof setTimeout> | undefined;
const idleListeners = new Set<() => void>();

export const isLoaderOpen = () => open;

/** Runs `fn` once, the next time the loader is fully closed. Returns an unsubscribe. */
export function onLoaderIdle(fn: () => void) {
  idleListeners.add(fn);
  return () => idleListeners.delete(fn);
}

function content() {
  const el = document.createElement('div');
  el.className = 'app-loader';
  const ring = document.createElement('div');
  ring.className = 'app-loader__ring';
  const label = document.createElement('div');
  label.className = 'app-loader__label';
  label.textContent = i18n.t('common.loading');
  el.append(ring, label);
  return el;
}

function openNow() {
  open = true;
  openedAt = Date.now();
  void Swal.fire({
    html: content(),
    showConfirmButton: false,
    allowOutsideClick: false,
    allowEscapeKey: false,
    customClass: { container: 'app-loader-container', popup: 'app-loader-popup' },
  });
}

function closeNow() {
  open = false;
  // A modal may have taken the popup over meanwhile; closing it would dismiss the user's dialog.
  if (Swal.getPopup()?.classList.contains('app-loader-popup')) Swal.close();
  idleListeners.forEach((fn) => fn());
}

function show() {
  count += 1;
  clearTimeout(hideTimer);
  if (open || showTimer) return;
  showTimer = setTimeout(() => {
    showTimer = undefined;
    if (count > 0) openNow();
  }, SHOW_DELAY);
}

function hide() {
  count = Math.max(0, count - 1);
  if (count > 0) return;
  if (showTimer) {
    clearTimeout(showTimer);
    showTimer = undefined;
    return;
  }
  if (!open) return;
  const wait = Math.max(0, MIN_VISIBLE - (Date.now() - openedAt));
  hideTimer = setTimeout(() => {
    if (count === 0) closeNow();
  }, wait);
}

/** Shows the loader for the lifetime of a promise. */
async function wrap<T>(p: Promise<T>): Promise<T> {
  show();
  try {
    return await p;
  } finally {
    hide();
  }
}

export const loader = { show, hide, wrap };
