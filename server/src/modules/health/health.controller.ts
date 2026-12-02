import { Controller, Get } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { HealthCheck, HealthCheckService } from '@nestjs/terminus';
import { InjectDrizzle } from '@nestjs/drizzle';
import { sql } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { ApiTags } from '@nestjs/swagger';
import { RawResponse } from '../../common/api-response.js';

@ApiTags('health')
@Public()
@Can.Anyone()
@RawResponse() // probes and orchestrators parse terminus' own shape
@Controller('health')
export class HealthController {
  constructor(
    private readonly health: HealthCheckService,
    @InjectDrizzle() private readonly db: NodePgDatabase,
  ) {}

  @Get()
  @HealthCheck()
  check() {
    return this.health.check([
      async () => {
        try {
          await this.db.execute(sql`select 1`);
          return { database: { status: 'up' as const } };
        } catch {
          // Returning `down` makes terminus answer 503 instead of a bare 500.
          return { database: { status: 'down' as const } };
        }
      },
    ]);
  }
}
