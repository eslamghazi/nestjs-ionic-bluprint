import { Module } from '@nestjs/common';
import { ConfigModule, ConfigService } from '@nestjs/config';
import { AuthenticationModule } from '@nestjs/authentication';
import { CacheModule } from '@nestjs/cache-manager';
import { AuthorizationModule } from '@nestjs/authorization';
import { DrizzleModule } from '@nestjs/drizzle';
import { ScheduleModule } from '@nestjs/schedule';
import { APP_FILTER, APP_INTERCEPTOR } from '@nestjs/core';
import { ThrottlerModule } from '@nestjs/throttler';
import { UserThrottlerModule } from './common/user-throttler.guard.js';
import { drizzle } from 'drizzle-orm/node-postgres';
import { UnitOfWorkModule, withUnitOfWork } from './common/unit-of-work.js';

import { loadEnv, type Env } from './config/env.js';
import { ResponseInterceptor } from './common/response.interceptor.js';
import { AllExceptionsFilter } from './common/all-exceptions.filter.js';
import { MailModule } from './common/mail/mailer.js';
import { AuditModule } from './modules/audit/audit.module.js';
import { AuthModule } from './modules/auth/auth.module.js';
import { FilesModule } from './modules/files/files.module.js';
import { HealthModule } from './modules/health/health.module.js';
import { NotificationsModule } from './modules/notifications/notifications.module.js';
import { PlatformModule } from './modules/platform/platform.module.js';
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
        drizzle: (cfg: Parameters<typeof drizzle>[0]) => withUnitOfWork(drizzle(cfg as never)),
        connection: config.getOrThrow('DATABASE_URL'),
      }),
    }),

    UnitOfWorkModule,

    // Authentication first: its guard sets request.user, which authorization reads.
    AuthenticationModule.forRootAsync({
      inject: [ConfigService],
      useFactory: (config: ConfigService<Env, true>) => ({
        session: { absoluteTtl: '14d', idleTtl: '3d' },
        mfa: config.get('MFA_ENCRYPTION_KEY') ? { encryption: { keys: [config.getOrThrow('MFA_ENCRYPTION_KEY')] }, issuer: 'App' } : undefined,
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

    // THROTTLE_DISABLED=1 is for load tests and never applies in production.
    ThrottlerModule.forRoot({ throttlers: [{ ttl: 60_000, limit: 120 }], skipIf: () => process.env.THROTTLE_DISABLED === '1' && process.env.NODE_ENV !== 'production' }),
    // Without this guard ThrottlerModule is registered but enforces nothing; it counts per signed-in user, else per IP.
    UserThrottlerModule,
    ScheduleModule.forRoot(),

    AuditModule,
    MailModule,
    UsersModule,
    AuthModule,
    HealthModule,
    FilesModule,
    SettingsModule,
    NotificationsModule,
    PlatformModule,
  ],
  providers: [
    { provide: APP_FILTER, useClass: AllExceptionsFilter },
    { provide: APP_INTERCEPTOR, useClass: ResponseInterceptor },
  ],
})
export class AppModule {}
