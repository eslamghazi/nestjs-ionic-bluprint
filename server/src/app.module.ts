import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthenticationModule } from '@nestjs/authentication';
import { CacheModule } from '@nestjs/cache-manager';
import { AuthorizationModule } from '@nestjs/authorization';
import { DrizzleModule } from '@nestjs/drizzle';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_FILTER, APP_GUARD, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerGuard, ThrottlerModule } from '@nestjs/throttler';
import { drizzle } from 'drizzle-orm/node-postgres';

import { loadEnv, type Env } from './config/env.js';
import { ResponseInterceptor } from './common/response.interceptor.js';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';
import { MailModule } from './common/mail/mailer.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { FilesModule } from './modules/files/files.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { SettingsModule } from './modules/settings/settings.module.js';
import { UsersModule } from './modules/users/users.module.js';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      cache: true,
      // Fails fast at boot with the offending keys, instead of at first use.
      validate: loadEnv,
    }),

    // shortcut: in-process memory, per instance. Use a Redis store (cache-manager-redis-yet) before running several instances.
    CacheModule.register({ isGlobal: true, ttl: 30_000 }),

    DrizzleModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        drizzle,
        connection: config.getOrThrow('DATABASE_URL'),
      }),
    }),

    // Authentication first: its guard sets request.user, which authorization reads.
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        session: { absoluteTtl: '14d', idleTtl: '3d' },
        accessToken: {
          key: config.getOrThrow('JWT_SECRET'),
          issuer: config.getOrThrow('JWT_ISSUER'),
          audience: config.getOrThrow('JWT_AUDIENCE'),
          ttl: '15m',
        },
      }),
    }),

    // Denies by default: a handler runs only with @Can(), @Can.Anyone() or @Public().
    AuthorizationModule.forRoot(),

    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 120 }] }),
    ScheduleModule.forRoot(),

    AuditModule,
    MailModule,
    UsersModule,
    AuthModule,
    HealthModule,
    FilesModule,
    SettingsModule,
  ],
  providers: [
    // Without this guard ThrottlerModule is registered but enforces nothing.
    { provide: APP_GUARD, useClass: ThrottlerGuard },
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
  ],
})
export class AppModule {}
