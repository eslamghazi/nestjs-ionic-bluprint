import { MutationCache, QueryCache, QueryClient, type Query } from '@tanstack/react-query';
import { createSyncStoragePersister } from '@tanstack/query-sync-storage-persister';
import { ApiError } from './api/fetcher';
import { subscribe, isSignedIn } from './auth/session';
import i18n from './i18n';
import { loader } from './ui/loader';
import { toast } from './ui/toast';

/**
 * Per-call opt-outs, set via `meta`:
 *  - silentError: the screen shows its own error, skip the toast
 *  - silentLoader: mutation shows no global loader
 *  - successMessage: i18n key toasted on success
 *  - persist: keep this query's data in localStorage across reloads (offline-first reads)
 */
declare module '@tanstack/react-query' {
  interface Register {
    queryMeta: { persist?: boolean; silentError?: boolean };
    mutationMeta: { silentError?: boolean; silentLoader?: boolean; successMessage?: string };
  }
}

// 401 is handled by the fetcher (refresh, then sign-out); a toast on top would be noise.
const shouldToast = (err: unknown, silent?: boolean) => !silent && !(err instanceof ApiError && err.status === 401);

export const queryClient = new QueryClient({
  queryCache: new QueryCache({
    onError: (err, query) => {
      if (shouldToast(err, query.meta?.silentError)) toast.fromError(err);
    },
  }),
  mutationCache: new MutationCache({
    onMutate: (_v, m) => {
      if (!m.meta?.silentLoader) loader.show();
    },
    onSettled: (_d, _e, _v, _c, m) => {
      if (!m.meta?.silentLoader) loader.hide();
    },
    onSuccess: (_d, _v, _c, m) => {
      if (m.meta?.successMessage) toast.success(i18n.t(m.meta.successMessage));
    },
    onError: (err, _v, _c, m) => {
      if (shouldToast(err, m.meta?.silentError)) toast.fromError(err);
    },
  }),
  defaultOptions: {
    queries: {
      retry: false,
      refetchOnWindowFocus: false,
      staleTime: 30_000,
      gcTime: 24 * 60 * 60 * 1000, // must be >= persister maxAge or persisted data is dropped early
    },
  },
});

export const persister = createSyncStoragePersister({ storage: window.localStorage, key: 'rq-cache' });

export const persistOptions = {
  persister,
  maxAge: 24 * 60 * 60 * 1000,
  // A new build invalidates old cached shapes.
  buster: import.meta.env.VITE_APP_VERSION ?? '',
  dehydrateOptions: {
    shouldDehydrateQuery: (q: Query) => q.state.status === 'success' && q.meta?.persist === true,
  },
};

/** Cached data belongs to one user: wipe memory and disk on sign-out. */
let wasSignedIn = isSignedIn();
subscribe(() => {
  const now = isSignedIn();
  if (wasSignedIn && !now) {
    queryClient.clear();
    persister.removeClient();
  }
  wasSignedIn = now;
});
