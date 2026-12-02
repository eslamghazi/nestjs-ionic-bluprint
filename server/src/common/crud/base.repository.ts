import { and, desc, eq, inArray, type InferInsertModel, type InferSelectModel } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';

import { buildQuery, paginate, type ListConfig, type ListQuery } from './paginate.js';

type Table = PgTable & { id: AnyPgColumn };

/**
 * Generic CRUD over one table with an `id` column. Extend it, add the queries that are
 * specific to the entity, and keep `@InjectDrizzle()` in the subclass constructor:
 *
 *   @Injectable() class ItemsRepository extends BaseRepository<typeof items> {
 *     constructor(@InjectDrizzle() db: NodePgDatabase) { super(db, items); }
 *   }
 */
// eslint-disable-next-line @typescript-eslint/no-explicit-any
export abstract class BaseRepository<T extends Table> {
  constructor(
    protected readonly db: NodePgDatabase,
    protected readonly table: T,
  ) {}

  // Drizzle's generic builder types do not survive a generic table; the public signatures
  // below are what callers get, so the internals are untyped on purpose.
  private get q(): any {
    return this.db;
  }

  async findById(id: string): Promise<InferSelectModel<T> | null> {
    const [row] = await this.q.select().from(this.table).where(eq(this.table.id, id)).limit(1);
    return row ?? null;
  }

  /** Newest first when the table has `createdAt`, else by id. */
  async list(limit = 50, offset = 0): Promise<InferSelectModel<T>[]> {
    const order = (this.table as unknown as { createdAt?: AnyPgColumn }).createdAt ?? this.table.id;
    return this.q.select().from(this.table).orderBy(desc(order)).limit(limit).offset(offset);
  }

  /** Search, filter, sort and page in one call; see paginate.ts for the query contract. */
  page(q: ListQuery, config: ListConfig<T>) {
    return paginate(this.db, this.table, q, config);
  }

  /** Every row of the list's current view (same where/order as `page`, no paging), capped; `ids` narrows to a selection. */
  async exportRows(q: Pick<ListQuery, 'search' | 'sort' | 'filters'>, config: ListConfig<T>, ids: string[] | undefined, cap: number): Promise<InferSelectModel<T>[]> {
    const { where, order } = buildQuery(this.table, q, config);
    return this.q
      .select()
      .from(this.table)
      .where(ids ? and(where, inArray(this.table.id, ids)) : where)
      .orderBy(...order)
      .limit(cap);
  }

  async create(values: InferInsertModel<T>): Promise<InferSelectModel<T>> {
    const [row] = await this.q.insert(this.table).values(values).returning();
    return row;
  }

  /** All rows or none: one statement, so a bad row cannot leave a half-imported file behind. */
  async createMany(values: InferInsertModel<T>[]): Promise<number> {
    if (!values.length) return 0;
    const rows: unknown[] = await this.q.insert(this.table).values(values).returning({ id: this.table.id });
    return rows.length;
  }

  async update(id: string, patch: Partial<InferInsertModel<T>>): Promise<InferSelectModel<T> | null> {
    const [row] = await this.q.update(this.table).set(patch).where(eq(this.table.id, id)).returning();
    return row ?? null;
  }

  async delete(id: string): Promise<boolean> {
    const rows: unknown[] = await this.q.delete(this.table).where(eq(this.table.id, id)).returning();
    return rows.length > 0;
  }
}
