import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetcher } from '../api/fetcher';
import type { ListParams, Page } from '../table/useTableState';

export interface NotificationItem {
  id: string;
  title: string;
  body: string;
  url: string | null;
  read: boolean;
  createdAt: string;
}
export interface Channels {
  telegram: { enabled: boolean; linked: boolean };
  push: { enabled: boolean; publicKey: string | null; subscriptions: number };
}

export const notificationsKey = ['notifications'] as const;
const del = (url: string) => fetcher<void>(url, { method: 'DELETE' });
const post = (url: string, body?: unknown) => fetcher<void>(url, { method: 'POST', body: body === undefined ? undefined : JSON.stringify(body) });

const qs = (p: ListParams & { unread?: boolean }) =>
  new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined && v !== '' && v !== false).map(([k, v]) => [k, String(v)])).toString();

/** `useNotifications(table.params, { unread: true })` with the table state from useTableState. */
export const useNotifications = (params: ListParams, opts: { unread?: boolean } = {}) =>
  useQuery({ queryKey: [...notificationsKey, 'list', params, opts], queryFn: () => fetcher<Page<NotificationItem>>(`/api/notifications?${qs({ ...params, ...opts })}`), meta: { silentError: true } });

export const useUnreadCount = () =>
  useQuery({ queryKey: [...notificationsKey, 'unread'], queryFn: async () => (await fetcher<{ count: number }>('/api/notifications/unread-count')).count, meta: { silentError: true } });

export const useChannels = () => useQuery({ queryKey: [...notificationsKey, 'channels'], queryFn: () => fetcher<Channels>('/api/notifications/channels') });

/** One mutation factory: each action refreshes the list, the badge and the channel state. */
function useAction<V>(fn: (v: V) => Promise<unknown>, successMessage?: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, meta: { silentLoader: true, successMessage }, onSuccess: () => qc.invalidateQueries({ queryKey: notificationsKey }) });
}

export const useMarkRead = () => useAction((id: string) => post(`/api/notifications/${id}/read`));
export const useMarkAllRead = () => useAction(() => post('/api/notifications/read-all'));
export const useDeleteNotification = () => useAction((id: string) => del(`/api/notifications/${id}`));
export const useSendTest = () => useAction(() => post('/api/notifications/test'));
export const useUnlinkTelegram = () => useAction(() => del('/api/notifications/telegram'));
/** Resolves `{ url, expiresAt }`: open `url` (t.me deep link); once the user taps Start in Telegram, `useChannels` shows `linked`. */
export const useTelegramLink = () => useAction(() => fetcher<{ url: string; expiresAt: string }>('/api/notifications/telegram/link', { method: 'POST' }));
export const useSavePushSubscription = () => useAction((sub: PushSubscriptionJSON) => post('/api/notifications/push/subscribe', sub));
export const useRemovePushSubscription = () => useAction((endpoint: string) => fetcher<void>('/api/notifications/push', { method: 'DELETE', body: JSON.stringify({ endpoint }) }));
