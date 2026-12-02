import i18n from '../i18n';
import { ApiError } from '../api/fetcher';

/** Maps any thrown value to an `errors.*` locale key. */
export function errorKey(err: unknown): string {
  if (err instanceof ApiError) {
    switch (err.status) {
      case 400:
      case 422:
        return 'errors.validation';
      case 401:
        return 'errors.unauthorized';
      case 403:
        return 'errors.forbidden';
      case 404:
        return 'errors.notFound';
      case 409:
        return 'errors.conflict';
      case 429:
        return 'errors.tooMany';
      default:
        return err.status >= 500 ? 'errors.server' : 'errors.unknown';
    }
  }
  // fetch() rejects with TypeError when the network is down.
  if (err instanceof TypeError) return 'errors.network';
  return 'errors.unknown';
}

export const errorMessage = (err: unknown) => i18n.t(errorKey(err));
