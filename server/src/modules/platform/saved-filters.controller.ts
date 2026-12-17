import { BadRequestException, Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Query } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { ApiTags } from '@nestjs/swagger';
import { and, asc, count, eq, or } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { savedFilters, type User } from '../../db/schema.js';

const MAX_PER_SCOPE = 50;
const scope = z.string().regex(/^[a-z][a-z0-9_.-]{0,60}$/);
const createSchema = z.object({
  scope,
  name: z.string().trim().min(1).max(80),
  // The same strings useTableState sends: `search`, `sort` ("field:dir,..."), `filters` (JSON). Applied by the client, validated by the list endpoint each time.
  query: z.object({ search: z.string().max(200).optional(), sort: z.string().max(200).optional(), filters: z.string().max(2000).optional() }),
  shared: z.boolean().default(false),
});

const pub = (f: typeof savedFilters.$inferSelect, me: string) => ({ id: f.id, scope: f.scope, name: f.name, query: f.query, shared: f.shared, mine: f.userId === me });

/** Saved views of a table: yours plus the ones people shared, per screen (`scope`, e.g. "users"). */
@ApiTags('saved-filters')
@Controller('saved-filters')
export class SavedFiltersController {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  @Get()
  @Can.Anyone()
  async list(@CurrentUser() u: User, @Query({ schema: z.object({ scope }) }) q: { scope: string }) {
    const rows = await this.db.select().from(savedFilters).where(and(eq(savedFilters.scope, q.scope), or(eq(savedFilters.userId, u.id), eq(savedFilters.shared, true)))).orderBy(asc(savedFilters.name));
    return rows.map((r) => pub(r, u.id));
  }

  @Post()
  @Can.Anyone()
  async create(@CurrentUser() u: User, @Body({ schema: createSchema }) b: z.infer<typeof createSchema>) {
    const [{ n }] = await this.db.select({ n: count() }).from(savedFilters).where(and(eq(savedFilters.scope, b.scope), eq(savedFilters.userId, u.id)));
    if (n >= MAX_PER_SCOPE) throw new BadRequestException(`At most ${MAX_PER_SCOPE} saved filters per screen`);
    const [row] = await this.db.insert(savedFilters).values({ ...b, userId: u.id }).returning();
    return pub(row, u.id);
  }

  @Delete(':id')
  @Can.Anyone()
  @HttpCode(204)
  async remove(@CurrentUser() u: User, @Param('id', { schema: z.string().uuid() }) id: string) {
    const rows = await this.db.delete(savedFilters).where(and(eq(savedFilters.id, id), eq(savedFilters.userId, u.id))).returning({ id: savedFilters.id });
    if (!rows.length) throw new NotFoundException('Saved filter not found');
  }
}
