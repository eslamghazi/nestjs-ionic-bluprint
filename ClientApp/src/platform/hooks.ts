import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { fetcher } from '../api/fetcher';
import type { ListParams, Page } from '../table/useTableState';

const send = (method: string, body?: unknown) => ({ method, body: body === undefined ? undefined : JSON.stringify(body) });
const qs = (p: object) => new URLSearchParams(Object.entries(p).filter(([, v]) => v !== undefined && v !== '').map(([k, v]) => [k, String(v)])).toString();
function useRefreshing<V, R>(key: readonly unknown[], fn: (v: V) => Promise<R>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, meta: { silentLoader: true }, onSuccess: () => qc.invalidateQueries({ queryKey: key }) });
}

// ---- saved filters (a named table view per screen) -------------------------------------------------------------
export interface SavedFilter {
  id: string;
  scope: string;
  name: string;
  query: { search?: string; sort?: string; filters?: string };
  shared: boolean;
  mine: boolean;
}
const sfKey = (scope: string) => ['saved-filters', scope] as const;
/** `const { data } = useSavedFilters('users')`; apply `data[i].query` to useTableState, save with `useSaveFilter('users')`. */
export const useSavedFilters = (scope: string) => useQuery({ queryKey: sfKey(scope), queryFn: () => fetcher<SavedFilter[]>(`/api/saved-filters?scope=${encodeURIComponent(scope)}`) });
export const useSaveFilter = (scope: string) => useRefreshing(sfKey(scope), (v: { name: string; query: SavedFilter['query']; shared?: boolean }) => fetcher<SavedFilter>('/api/saved-filters', send('POST', { scope, ...v })));
export const useDeleteSavedFilter = (scope: string) => useRefreshing(sfKey(scope), (id: string) => fetcher<void>(`/api/saved-filters/${id}`, send('DELETE')));

// ---- comments + attachments on any record ----------------------------------------------------------------------
export interface CommentItem { id: string; body: string; author: { id: string; fullName: string }; createdAt: string; edited: boolean }
export interface AttachmentItem { id: string; fileId: string; name: string; mime: string; size: number; createdAt: string }
const cKey = (entity: string, id: string) => ['comments', entity, id] as const;
const aKey = (entity: string, id: string) => ['attachments', entity, id] as const;
/** Mention someone by writing `@[<user id>]` in the text; they get a notification (`url` is where it takes them). */
export const useComments = (entity: string, entityId: string, params: ListParams) => useQuery({ queryKey: [...cKey(entity, entityId), params], queryFn: () => fetcher<Page<CommentItem>>(`/api/comments?${qs({ ...params, entity, entityId })}`) });
export const useAddComment = (entity: string, entityId: string) => useRefreshing(cKey(entity, entityId), (v: { body: string; url?: string }) => fetcher<CommentItem>('/api/comments', send('POST', { entity, entityId, ...v })));
export const useEditComment = (entity: string, entityId: string) => useRefreshing(cKey(entity, entityId), (v: { id: string; body: string }) => fetcher<CommentItem>(`/api/comments/${v.id}`, send('PATCH', { body: v.body })));
export const useDeleteComment = (entity: string, entityId: string) => useRefreshing(cKey(entity, entityId), (id: string) => fetcher<void>(`/api/comments/${id}`, send('DELETE')));
export const useAttachments = (entity: string, entityId: string) => useQuery({ queryKey: aKey(entity, entityId), queryFn: () => fetcher<AttachmentItem[]>(`/api/attachments?${qs({ entity, entityId })}`) });
/** Upload with `uploadFile` first, then attach the returned file id. */
export const useAttach = (entity: string, entityId: string) => useRefreshing(aKey(entity, entityId), (fileId: string) => fetcher<{ id: string }>('/api/attachments', send('POST', { entity, entityId, fileId })));
export const useDetach = (entity: string, entityId: string) => useRefreshing(aKey(entity, entityId), (id: string) => fetcher<void>(`/api/attachments/${id}`, send('DELETE')));

// ---- API keys (your own) ---------------------------------------------------------------------------------------
export interface ApiKeyItem { id: string; name: string; createdAt: string; expiresAt: string | null; lastUsedAt: string | null }
const kKey = ['api-keys'] as const;
export const useApiKeys = () => useQuery({ queryKey: kKey, queryFn: () => fetcher<ApiKeyItem[]>('/api/api-keys') });
/** Resolves with `key`: the only time the full key is available, show it for copying. */
export const useCreateApiKey = () => useRefreshing(kKey, (v: { name: string; expiresInDays?: number }) => fetcher<ApiKeyItem & { key: string }>('/api/api-keys', send('POST', v)));
export const useRevokeApiKey = () => useRefreshing(kKey, (id: string) => fetcher<void>(`/api/api-keys/${id}`, send('DELETE')));

// ---- two-factor ------------------------------------------------------------------------------------------------
export interface MfaStatus { available: boolean; enabled: boolean; recoveryCodes: number }
const mKey = ['mfa'] as const;
export const useMfaStatus = () => useQuery({ queryKey: mKey, queryFn: () => fetcher<MfaStatus>('/api/auth/mfa') });
/** Step 1: `{ secret, uri }`: show `uri` as a QR code (see components/QrCode). */
export const useMfaEnroll = () => useRefreshing(mKey, () => fetcher<{ secret: string; uri: string }>('/api/auth/mfa/enroll', send('POST')));
/** Step 2: resolves with the recovery codes, shown once. */
export const useMfaConfirm = () => useRefreshing(mKey, (code: string) => fetcher<{ recoveryCodes: string[] }>('/api/auth/mfa/confirm', send('POST', { code })));
export const useMfaDisable = () => useRefreshing(mKey, (v: { password: string; code: string }) => fetcher<void>('/api/auth/mfa', send('DELETE', v)));
