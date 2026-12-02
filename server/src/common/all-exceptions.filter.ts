import { type ArgumentsHost, Catch, type ExceptionFilter, HttpException, HttpStatus, Logger } from '@nestjs/common';
import { HttpAdapterHost } from '@nestjs/core';
import { type ApiFailure, codeFor } from './api-response.js';

/**
 * Every error leaves as `{ success: false, statusCode, error: { code, message, details? }, path, timestamp }`.
 * Non-HttpExceptions are logged with their stack and answered with a generic 500, so internals never reach the client.
 */
@Catch()
export class AllExceptionsFilter implements ExceptionFilter {
  private readonly logger = new Logger('Exceptions');

  constructor(private readonly adapterHost: HttpAdapterHost) {}

  catch(exception: unknown, host: ArgumentsHost) {
    const { httpAdapter } = this.adapterHost;
    const ctx = host.switchToHttp();
    const req = ctx.getRequest<{ method?: string; url?: string; id?: string }>();

    let statusCode: number = HttpStatus.INTERNAL_SERVER_ERROR;
    let message = 'Internal server error';
    let details: unknown;

    if (exception instanceof HttpException) {
      statusCode = exception.getStatus();
      const body = exception.getResponse();
      if (typeof body === 'string') {
        message = body;
      } else {
        const b = body as { message?: unknown; error?: unknown; code?: string };
        // Validation pipes answer with a list or object of field errors: keep it as details.
        if (typeof b.message === 'string') message = b.message;
        else {
          message = typeof b.error === 'string' ? b.error : exception.message;
          details = b.message;
        }
      }
    } else {
      this.logger.error(`${req.method} ${req.url} rid=${req.id}`, exception instanceof Error ? exception.stack : exception);
    }

    const failure: ApiFailure = {
      success: false,
      statusCode,
      error: {
        code: exception instanceof HttpException && typeof (exception.getResponse() as { code?: unknown }).code === 'string'
          ? (exception.getResponse() as { code: string }).code
          : codeFor(statusCode),
        message,
        ...(details === undefined ? {} : { details }),
      },
      path: req.url ?? '',
      timestamp: new Date().toISOString(),
      ...(req.id ? { requestId: req.id } : {}),
    };
    httpAdapter.reply(ctx.getResponse(), failure, statusCode);
  }
}
