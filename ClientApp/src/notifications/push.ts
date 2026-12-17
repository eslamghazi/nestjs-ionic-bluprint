import { Capacitor } from '@capacitor/core';

/** Browser push needs a service worker, PushManager and a secure context; the native shells use their own channel. */
export const pushSupported = () =>
  !Capacitor.isNativePlatform() && typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

export const pushPermission = (): NotificationPermission | 'unsupported' => (pushSupported() ? Notification.permission : 'unsupported');

/** VAPID keys are base64url; pushManager wants bytes. */
export function urlBase64ToUint8Array(b64: string): Uint8Array<ArrayBuffer> {
  const raw = atob((b64 + '='.repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/'));
  return Uint8Array.from(raw, (c) => c.charCodeAt(0));
}

/** Must run from a user gesture (a button): browsers ignore permission prompts that aren't. Returns the subscription to POST, or null if the user said no. */
export async function enablePush(publicKey: string): Promise<PushSubscriptionJSON | null> {
  if (!pushSupported()) return null;
  if ((await Notification.requestPermission()) !== 'granted') return null;
  const reg = await navigator.serviceWorker.ready;
  const sub = (await reg.pushManager.getSubscription()) ?? (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: urlBase64ToUint8Array(publicKey) }));
  return sub.toJSON();
}

/** Unsubscribes this browser; returns its endpoint so the server can forget it too. */
export async function disablePush(): Promise<string | null> {
  if (!pushSupported()) return null;
  const sub = await (await navigator.serviceWorker.ready).pushManager.getSubscription();
  if (!sub) return null;
  const endpoint = sub.endpoint;
  await sub.unsubscribe();
  return endpoint;
}
