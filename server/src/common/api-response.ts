import { SetMetadata } from '@nestjs/common';

/** The one shape every API answer has. Clients branch on `success`, never on status alone. */
export interface ApiSuccess<T = unknown> {
  success: true;
  statusCode: number;
  data: T;
  timestamp: string;
}

export interface ApiFailure {
  success: false;
  statusCode: number;
  error: { code: string; message: string; details?: unknown };
  path: string;
  timestamp: string;
  /** Same value as the X-Request-Id response header: quote it when reporting a problem. */
  requestId?: string;
}

export const RAW_KEY = 'rawResponse';
/** Opt a route out of the envelope (health checks, file downloads, anything a third party parses). */
export const RawResponse = () => SetMetadata(RAW_KEY, true);

const CODES: Record<number, string> = {
  400: 'BAD_REQUEST',
  401: 'UNAUTHORIZED',
  403: 'FORBIDDEN',
  404: 'NOT_FOUND',
  409: 'CONFLICT',
  422: 'VALIDATION_ERROR',
  429: 'TOO_MANY_REQUESTS',
};
export const codeFor = (status: number) => CODES[status] ?? (status >= 500 ? 'INTERNAL_ERROR' : 'ERROR');
