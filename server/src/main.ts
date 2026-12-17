import { ConsoleLogger, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestNodeApplication, NodeAdapter } from '@nestjs/platform-node';
import { AppModule } from './app.module.js';
import { loadEnv } from './config/env.js';
import { configureApp } from './setup.js';

/** 'true'/'false' -> boolean, '1' -> trust that many proxy hops, anything else (loopback, a CIDR) stays a string. */
const proxy = (v: string) => (v === 'true' ? true : v === 'false' ? false : /^\d+$/.test(v) ? (_address: string, hop: number) => hop < Number(v) : v);

async function bootstrap() {
  const env = loadEnv(); // fail fast, before anything starts
  const app = await NestFactory.create<NestNodeApplication>(
    AppModule,
    // ~5% faster than Fastify, ~50% faster than Express, and Express middleware
    // still works. trustProxy: set TRUST_PROXY to match your reverse proxy, or client IPs (throttling, audit) are wrong.
    new NodeAdapter({ trustProxy: proxy(env.TRUST_PROXY) }),
    // One JSON object per line in production, so a log shipper can parse it.
    { logger: new ConsoleLogger({ json: env.NODE_ENV === 'production' }) },
  );
  configureApp(app);

  await app.listen(env.PORT, '0.0.0.0');
  new Logger('bootstrap').log(`listening on :${env.PORT} (${env.NODE_ENV})`);
}

await bootstrap();
