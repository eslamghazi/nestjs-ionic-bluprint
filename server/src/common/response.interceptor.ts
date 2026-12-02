import { type CallHandler, type ExecutionContext, Injectable, type NestInterceptor } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { map } from 'rxjs';
import { type ApiSuccess, RAW_KEY } from './api-response.js';

/** Wraps every successful JSON answer in `{ success, statusCode, data, timestamp }`. */
@Injectable()
export class ResponseInterceptor implements NestInterceptor {
  constructor(private readonly reflector: Reflector) {}

  intercept(ctx: ExecutionContext, next: CallHandler) {
    if (ctx.getType() !== 'http' || this.reflector.getAllAndOverride<boolean>(RAW_KEY, [ctx.getHandler(), ctx.getClass()])) {
      return next.handle();
    }
    const res = ctx.switchToHttp().getResponse<{ statusCode?: number }>();
    return next.handle().pipe(
      map((data): unknown =>
        // Nothing to wrap (204s) and non-JSON payloads (streams, buffers) pass through untouched.
        data === undefined || data === null || data instanceof Uint8Array || typeof (data as { pipe?: unknown }).pipe === 'function'
          ? data
          : ({ success: true, statusCode: res.statusCode ?? 200, data, timestamp: new Date().toISOString() } satisfies ApiSuccess),
      ),
    );
  }
}
