import { Controller, Get } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { access, constants, statfs } from 'node:fs/promises';
import { resolve } from 'node:path';
import type { Env } from '../../config/env.js';
import { Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { HealthCheck, HealthCheckService } from '@nestjs/terminus';
import { users } from '../../db/schema.js';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { ApiTags } from '@nestjs/swagger';
import { RawResponse } from '../../common/api-response.js';

const MIN_FREE_BYTES = 200 * 1024 * 1024;
const MIN_FREE_RATIO = 0.05;

@ApiTags('health')
@Public()
@Can.Anyone()
@RawResponse() // probes and orchestrators parse terminus' own shape
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    @InjectDrizzle() private readonly db: NodePgDatabase,
    private readonly config: ConfigService<Env, true>,
  ) {}

  /** Liveness: the process answers. No dependencies, so a DB outage restarts nothing. */
  @Get('live')
  live() {
    return { status: 'ok' };
  }

  /** Readiness: database, writable storage and enough free disk. Point the load balancer here. */
  @Get()
  @HealthCheck()
  check() {
    return this.health.check([
      async () => {
        try {
          await this.db.select({ id: users.id }).from(users).limit(1);
          return { database: { status: 'up' as const } };
        } catch {
          // Returning `down` makes terminus answer 503 instead of a bare 500.
          return { database: { status: 'down' as const } };
        }
      },
      async () => {
        // Uploads and exports need a writable storage root; a full or read-only volume should fail the probe.
        try {
          await access(resolve(this.config.get('STORAGE_ROOT', { infer: true })), constants.W_OK);
          return { storage: { status: 'up' as const } };
        } catch {
          return { storage: { status: 'down' as const } };
        }
      },
      async () => {
        // A nearly full disk fails uploads, exports and Postgres writes long before it fails a `select 1`.
        try {
          const s = await statfs(resolve(this.config.get('STORAGE_ROOT', { infer: true })));
          const free = s.bavail * s.bsize;
          const ok = free >= MIN_FREE_BYTES && s.bavail / s.blocks >= MIN_FREE_RATIO;
          return { disk: { status: ok ? ('up' as const) : ('down' as const), freeMb: Math.floor(free / 1048576) } };
        } catch {
          return { disk: { status: 'down' as const } };
        }
      },
    ]);
  }
}
