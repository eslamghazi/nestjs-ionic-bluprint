import { AsyncLocalStorage } from 'node:async_hooks';

/** What the audit log (and anything else) may want to know about the request being served, without passing it around. */
export interface RequestContext {
  id: string;
  /** The raw request: `user` is set on it later, by the authentication guard, so it is read lazily. */
  req: { ip?: string; headers: Record<string, string | string[] | undefined>; user?: { id: string; email: string; fullName: string } };
}

export const requestContext = new AsyncLocalStorage<RequestContext>();
export const currentRequest = () => requestContext.getStore();
