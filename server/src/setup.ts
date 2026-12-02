import { StandardSchemaValidationPipe } from '@nestjs/common';
import type { NestNodeApplication } from '@nestjs/platform-node';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import { z } from 'zod';

/** Everything main.ts and the e2e tests must share, so tests exercise the real pipeline. */
export function configureApp(app: NestNodeApplication) {
  // Swagger UI needs inline scripts/styles, so script-src is relaxed for the whole app.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: { ...helmet.contentSecurityPolicy.getDefaultDirectives(), 'script-src': ["'self'", "'unsafe-inline'"] },
      },
    }),
  );

  app.setGlobalPrefix('api');
  // Private API data must never sit in a shared cache; a route opts in with @Header('Cache-Control', ...).
  app.use((req: { url?: string }, res: { getHeader(n: string): unknown; setHeader(n: string, v: string): void }, next: () => void) => {
    if (!req.url?.startsWith('/api/docs')) res.setHeader('Cache-Control', 'no-store');
    next();
  });
  app.enableShutdownHooks();

  // Validates only params that declare a schema, so global binding is safe.
  app.useGlobalPipes(new StandardSchemaValidationPipe());

  app.enableCors({
    origin: process.env.CORS_ORIGINS?.split(',') ?? true,
    credentials: true,
  });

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
