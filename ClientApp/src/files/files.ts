import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { ApiError, fetcher, fetchBlob, request } from '../api/fetcher';

export interface FileItem {
  id: string;
  category: string;
  originalName: string;
  mime: string;
  size: number;
  createdAt: string;
}
export type FileRules = Record<string, { maxBytes: number; mimes: string[]; extensions: string[] }>;

export const filesKey = ['files'] as const;

/** Why a file can't be uploaded to `category`, or null when it can. The server checks again; this only saves the round trip. */
export function validateFile(rules: FileRules, category: string, file: Pick<File, 'type' | 'size'>): 'unknownCategory' | 'type' | 'size' | 'empty' | null {
  const r = rules[category];
  if (!r) return 'unknownCategory';
  if (file.size === 0) return 'empty';
  if (!r.mimes.includes(file.type)) return 'type';
  if (file.size > r.maxBytes) return 'size';
  return null;
}

/** shortcut: fetch has no upload progress; if you need a progress bar, send with XMLHttpRequest and keep the same Authorization handling. */
export async function uploadFile(category: string, file: File): Promise<FileItem> {
  const res = await request(`/api/files/${category}?name=${encodeURIComponent(file.name)}`, { method: 'POST', body: file, headers: { 'Content-Type': file.type } });
  const body = await res.json().catch(() => undefined);
  if (!res.ok) throw new ApiError(res.status, body?.error?.message ?? res.statusText, body, body?.error?.code, body?.error?.details);
  return body.data as FileItem;
}

/** Authenticated download: the browser can't attach the Bearer header to a plain link, so fetch the bytes and save them. */
export async function downloadFile(file: Pick<FileItem, 'id' | 'originalName'>) {
  const url = URL.createObjectURL(await fetchBlob(`/api/files/${file.id}?download=1`));
  const a = Object.assign(document.createElement('a'), { href: url, download: file.originalName });
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}

/** An object URL for showing an image/PDF inline; revoke it when done. */
export async function previewUrl(id: string) {
  return URL.createObjectURL(await fetchBlob(`/api/files/${id}`));
}

export const useFileRules = () => useQuery({ queryKey: [...filesKey, 'rules'], queryFn: () => fetcher<FileRules>('/api/files/rules'), staleTime: Infinity });

export function useUploadFile(category: string) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (file: File) => uploadFile(category, file), onSuccess: () => qc.invalidateQueries({ queryKey: filesKey }) });
}

export function useDeleteFile() {
  const qc = useQueryClient();
  return useMutation({ mutationFn: (id: string) => fetcher<void>(`/api/files/${id}`, { method: 'DELETE' }), onSuccess: () => qc.invalidateQueries({ queryKey: filesKey }) });
}
