import { Logger, StandardSchemaValidationPipe } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { Env } from './config/env.js';
import { randomUUID } from 'node:crypto';
import { requestContext, type RequestContext } from './common/request-context.js';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { z } from 'zod';

/** Everything main.ts and the e2e tests must share, so tests exercise the real pipeline. */
export function configureApp(app: NestNodeApplication) {
  const env = app.get(ConfigService<Env, true>);
  const swagger = env.get('SWAGGER', { infer: true }) ?? env.get('NODE_ENV', { infer: true }) !== 'production';

  // Swagger UI needs inline scripts, so script-src is relaxed only while it is served. Without it the API gets helmet's strict defaults.
  app.use(
    helmet(
      swagger
        ? { contentSecurityPolicy: { directives: { ...helmet.contentSecurityPolicy.getDefaultDirectives(), 'script-src': ["'self'", "'unsafe-inline'"] } } }
        : undefined,
    ),
  );

  app.setGlobalPrefix('api');

  // Request id: taken from a sane X-Request-Id (set by the proxy) or generated; echoed in the response header,
  // in error bodies and in the access log, so one id ties a user's report to the server log line.
  const http = new Logger('http');
  type Req = { url?: string; method?: string; id?: string; headers: Record<string, string | string[] | undefined> };
  type Res = { statusCode: number; setHeader(n: string, v: string): void; on(e: 'finish', fn: () => void): void };
  app.use((req: Req & RequestContext['req'], res: Res, next: () => void) => {
    const given = req.headers['x-request-id'];
    req.id = typeof given === 'string' && /^[\w.-]{8,64}$/.test(given) ? given : randomUUID();
    res.setHeader('X-Request-Id', req.id);
    const started = Date.now();
    res.on('finish', () => {
      if (process.env.NODE_ENV === 'test' || req.url?.startsWith('/api/health')) return;
      http.log({ requestId: req.id, method: req.method, url: req.url, status: res.statusCode, ms: Date.now() - started });
    });
    // Everything that runs for this request (including audit writes) can read it through currentRequest().
    requestContext.run({ id: req.id, req }, next);
  });
  // Private API data must never sit in a shared cache; a route opts in with @Header('Cache-Control', ...).
  app.use((req: { url?: string }, res: { getHeader(n: string): unknown; setHeader(n: string, v: string): void }, next: () => void) => {
    if (!req.url?.startsWith('/api/docs')) res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.enableShutdownHooks();

  // Validates only params that declare a schema, so global binding is safe.
  app.useGlobalPipes(new StandardSchemaValidationPipe());

  // Production refuses to boot without CORS_ORIGINS (see config/env.ts), so `true` (any origin) is a development convenience only.
  const origins = env.get('CORS_ORIGINS', { infer: true });
  app.enableCors({
    origin: origins ? origins.split(',').map((o) => o.trim()) : true,
    credentials: true,
  });

  if (!swagger) return;

  // The client's typed SDK is generated from this document — see ClientApp/orval.config.ts
  const doc = SwaggerModule.createDocument(
    app,
    new DocumentBuilder().setTitle('API').setVersion('1.0').addBearerAuth().build(),
    {
      // Zod schemas -> OpenAPI, so Orval generates typed bodies instead of `object`.
      standardSchemaConverter: (schema, { schemaType }) => ({
        schema: z.toJSONSchema(schema as z.ZodType, { io: schemaType, target: 'openapi-3.0' }),
      }),
    },
  );
  SwaggerModule.setup('api/docs', app, doc);
}
