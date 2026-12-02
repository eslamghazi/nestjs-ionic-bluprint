import { ConsoleLogger, Logger } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';
import { NestNodeApplication, NodeAdapter } from '@nestjs/platform-node';
import { AppModule } from './app.module.js';
import { configureApp } from './setup.js';

async function bootstrap() {
  const app = await NestFactory.create<NestNodeApplication>(
    AppModule,
    // ~5% faster than Fastify, ~50% faster than Express, and Express middleware
    // still works. trustProxy: behind nginx/aaPanel only.
    new NodeAdapter({ trustProxy: 'loopback' }),
    // One JSON object per line in production, so a log shipper can parse it.
    { logger: new ConsoleLogger({ json: process.env.NODE_ENV === 'production' }) },
  );
  configureApp(app);

  const port = Number(process.env.PORT ?? 3000);
  await app.listen(port, '0.0.0.0');
  new Logger('bootstrap').log(`listening on :${port} — docs at /api/docs`);
}

await bootstrap();
