import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Injectable, NotFoundException, Param, Post } from '@nestjs/common';
import { ApiKeyProvider, AuthenticationRegistry, CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { InjectDrizzle } from '@nestjs/drizzle';
import { ApiTags } from '@nestjs/swagger';
import { and, count, desc, eq, isNull, or, gt } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { z } from 'zod';
import { apiKeys, users, type User } from '../../db/schema.js';

const MAX_KEYS = 20;

/**
 * `Authorization: Bearer bp_<id>_<secret>` signs in as the key's owner, with that user's permissions.
 * Works on every route, so give a script its own low-privilege user instead of a key from an admin.
 */
@Injectable()
export class ApiKeyAuth extends ApiKeyProvider<User> {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    registry: AuthenticationRegistry,
  ) {
    super({ prefix: 'bp', realm: 'app' });
    registry.registerProvider(this, { order: 2 });
  }

  async findKey(keyId: string) {
    const [row] = await this.db
      .select({ id: apiKeys.id, hash: apiKeys.hash, expiresAt: apiKeys.expiresAt, lastUsedAt: apiKeys.lastUsedAt, user: users })
      .from(apiKeys)
      .innerJoin(users, eq(users.id, apiKeys.userId))
      .where(and(eq(apiKeys.keyId, keyId), isNull(apiKeys.revokedAt), isNull(users.disabledAt)));
    if (!row) return null;
    // Recorded at most once a minute: a busy script must not write on every request.
    if (!row.lastUsedAt || Date.now() - row.lastUsedAt.getTime() > 60_000) void this.db.update(apiKeys).set({ lastUsedAt: new Date() }).where(eq(apiKeys.id, row.id)).catch(() => undefined);
    return { hash: row.hash, user: row.user, expiresAt: row.expiresAt };
  }

  make() {
    return this.generate();
  }
}

const idParam = z.string().uuid();
const createSchema = z.object({ name: z.string().min(1).max(100), expiresInDays: z.number().int().min(1).max(730).optional() });
const pub = (k: typeof apiKeys.$inferSelect) => ({ id: k.id, name: k.name, createdAt: k.createdAt.toISOString(), expiresAt: k.expiresAt?.toISOString() ?? null, lastUsedAt: k.lastUsedAt?.toISOString() ?? null });

/** Your own keys. A key is shown once, when it is created. */
@ApiTags('api-keys')
@Controller('api-keys')
export class ApiKeysController {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    private readonly auth: ApiKeyAuth,
  ) {}

  @Get()
  @Can.Anyone()
  async list(@CurrentUser() u: User) {
    const live = and(eq(apiKeys.userId, u.id), isNull(apiKeys.revokedAt), or(isNull(apiKeys.expiresAt), gt(apiKeys.expiresAt, new Date())));
    return (await this.db.select().from(apiKeys).where(live).orderBy(desc(apiKeys.createdAt))).map(pub);
  }

  @Post()
  @Can.Anyone()
  async create(@CurrentUser() u: User, @Body({ schema: createSchema }) b: z.infer<typeof createSchema>) {
    const [{ n }] = await this.db.select({ n: count() }).from(apiKeys).where(and(eq(apiKeys.userId, u.id), isNull(apiKeys.revokedAt)));
    if (n >= MAX_KEYS) throw new BadRequestException(`At most ${MAX_KEYS} active keys`);
    const gen = this.auth.make();
    const expiresAt = b.expiresInDays ? new Date(Date.now() + b.expiresInDays * 86_400_000) : null;
    const [row] = await this.db.insert(apiKeys).values({ userId: u.id, name: b.name, keyId: gen.id, hash: gen.hash, expiresAt }).returning();
    return { ...pub(row), key: gen.key };
  }

  @Delete(':id')
  @Can.Anyone()
  @HttpCode(204)
  async revoke(@CurrentUser() u: User, @Param('id', { schema: idParam }) id: string) {
    const rows = await this.db.update(apiKeys).set({ revokedAt: new Date() }).where(and(eq(apiKeys.id, id), eq(apiKeys.userId, u.id), isNull(apiKeys.revokedAt))).returning({ id: apiKeys.id });
    if (!rows.length) throw new NotFoundException('Key not found');
  }
}
