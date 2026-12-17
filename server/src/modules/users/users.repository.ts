import { Inject, Injectable } from '@nestjs/common';
import { CACHE_MANAGER, type Cache } from '@nestjs/cache-manager';
import { InjectDrizzle } from '@nestjs/drizzle';
import { and, eq, inArray, isNull } from 'drizzle-orm';
import { afterCommit } from '../../common/unit-of-work.js';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { buildQuery, paginate, type ListConfig, type ListQuery } from '../../common/crud/paginate.js';
import { users, type NewUser, type User } from '../../db/schema.js';

const LIST_CONFIG: ListConfig<typeof users> = {
  searchable: ['email', 'fullName'],
  sortable: ['email', 'fullName', 'createdAt'],
  filterable: ['locale', 'emailVerified', 'createdAt'],
  defaultSort: { field: 'createdAt', dir: 'desc' },
};

export const MAX_FAILED_ATTEMPTS = 5;
export const LOCK_MINUTES = 15;

@Injectable()
export class UsersRepository {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
  ) {}

  /** Active users only — a disabled account must not authenticate. */
  async findById(id: string): Promise<User | null> {
    // Every authenticated request lands here. Misses are not cached, and update() evicts, so a disabled user is cut off at once.
    const hit = await this.cache.get<User>(`user:${id}`);
    if (hit) return { ...hit, createdAt: new Date(hit.createdAt) };
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.id, id), isNull(users.disabledAt)))
      .limit(1);
    if (row) await this.cache.set(`user:${id}`, row);
    return row ?? null;
  }

  /** Includes disabled users: for admin screens and re-enabling. */
  async findAnyById(id: string): Promise<User | null> {
    const [row] = await this.db.select().from(users).where(eq(users.id, id)).limit(1);
    return row ?? null;
  }

  /** Includes disabled users. */
  async findAnyByEmail(email: string): Promise<User | null> {
    const [row] = await this.db.select().from(users).where(eq(users.email, email.toLowerCase())).limit(1);
    return row ?? null;
  }

  async findByEmail(email: string): Promise<User | null> {
    const [row] = await this.db
      .select()
      .from(users)
      .where(and(eq(users.email, email.toLowerCase()), isNull(users.disabledAt)))
      .limit(1);
    return row ?? null;
  }

  page(q: ListQuery) {
    return paginate(this.db, users, q, LIST_CONFIG);
  }

  /** Every row of the current view (same where/order as the list), capped; ids narrows to a selection. */
  async export(q: Pick<ListQuery, 'search' | 'sort' | 'filters'>, ids: string[] | undefined, cap: number): Promise<User[]> {
    const { where, order } = buildQuery(users, q, LIST_CONFIG);
    return this.db.select().from(users).where(ids ? and(where, inArray(users.id, ids)) : where).orderBy(...order).limit(cap);
  }

  async create(input: NewUser): Promise<User> {
    const [row] = await this.db
      .insert(users)
      .values({ ...input, email: input.email.toLowerCase() })
      .returning();
    return row;
  }

  async update(id: string, patch: Partial<NewUser>): Promise<User | null> {
    const [row] = await this.db.update(users).set(patch).where(eq(users.id, id)).returning();
    await afterCommit(() => this.cache.del(`user:${id}`)); // inside a UnitOfWork: only once it committed
    return row ?? null;
  }

  /** The row lock makes read-increment-write atomic, so concurrent bad guesses cannot slip past the counter. */
  async registerFailure(id: string): Promise<void> {
    await this.db.transaction(async (tx) => {
      const [u] = await tx.select({ n: users.failedAttempts }).from(users).where(eq(users.id, id)).for('update');
      if (!u) return;
      const locks = u.n + 1 >= MAX_FAILED_ATTEMPTS;
      await tx.update(users).set(locks ? { failedAttempts: 0, lockedUntil: new Date(Date.now() + LOCK_MINUTES * 60_000) } : { failedAttempts: u.n + 1 }).where(eq(users.id, id));
    });
  }

  async registerSuccess(id: string): Promise<void> {
    await this.db.update(users).set({ failedAttempts: 0, lockedUntil: null }).where(eq(users.id, id));
  }
}
