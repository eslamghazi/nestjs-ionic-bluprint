import { and, asc, count, type InferSelectModel, desc, eq, gt, gte, ilike, inArray, lt, lte, or, type SQL } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import { z, type ZodType } from 'zod';

/**
 * One list contract for every table:
 *   ?page=2&pageSize=20&search=ali&sort=createdAt:desc,email:asc&filters={"locale":"ar","createdAt":{"gte":"2026-01-01"}}
 * `filters` is JSON so it can hold lists (IN) and ranges without inventing a query syntax per endpoint.
 * Only columns named in the endpoint's config can be searched, sorted or filtered: nothing else reaches SQL.
 */
const filterValue = z.union([
  z.string(),
  z.number(),
  z.boolean(),
  z.array(z.union([z.string(), z.number()])).max(100),
  z.object({ gt: z.coerce.string(), gte: z.coerce.string(), lt: z.coerce.string(), lte: z.coerce.string() }).partial(),
]);

export const listQuerySchema = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(100).default(20),
  search: z.string().trim().max(100).optional(),
  sort: z
    .string()
    .max(200)
    .optional()
    .transform((s) =>
      (s ?? '')
        .split(',')
        .filter(Boolean)
        .map((p) => {
          const [field, dir] = p.split(':');
          return { field, dir: dir === 'desc' ? ('desc' as const) : ('asc' as const) };
        }),
    ),
  filters: z
    .string()
    .max(2000)
    .optional()
    .transform((s, ctx) => {
      if (!s) return {} as Record<string, z.infer<typeof filterValue>>;
      try {
        return z.record(z.string(), filterValue).parse(JSON.parse(s));
      } catch {
        ctx.addIssue({ code: 'custom', message: 'filters must be a JSON object of values, lists or {gt,gte,lt,lte} ranges' });
        return z.NEVER;
      }
    }),
});
export type ListQuery = z.infer<typeof listQuerySchema>;

export interface ListConfig<T extends PgTable> {
  /** Columns matched (case-insensitive contains) by `search`. */
  searchable?: (keyof T['_']['columns'] & string)[];
  sortable?: (keyof T['_']['columns'] & string)[];
  filterable?: (keyof T['_']['columns'] & string)[];
  /** Used when the request has no valid sort. */
  defaultSort?: { field: keyof T['_']['columns'] & string; dir: 'asc' | 'desc' };
  /** Always applied, e.g. "not deleted". */
  where?: SQL;
}

export interface Page<R> {
  items: R[];
  total: number;
  page: number;
  pageSize: number;
  pageCount: number;
}

/** Response schema for Swagger and the generated client. */
export const pageSchema = <S extends ZodType>(item: S) =>
  z.object({ items: z.array(item), total: z.number(), page: z.number(), pageSize: z.number(), pageCount: z.number() });

const escapeLike = (s: string) => s.replace(/[\\%_]/g, '\\$&');

/** The where + order of a list request. List and export both use it, so they can never disagree on "the current view". */
export function buildQuery<T extends PgTable>(table: T, q: Pick<ListQuery, 'search' | 'sort' | 'filters'>, config: ListConfig<T>) {
  const cols = table as unknown as Record<string, AnyPgColumn>;
  const allowed = (keys: string[] | undefined, key: string) => (keys?.includes(key) ? cols[key] : undefined);
  const conditions: SQL[] = config.where ? [config.where] : [];

  if (q.search && config.searchable?.length) {
    const like = `%${escapeLike(q.search)}%`;
    conditions.push(or(...config.searchable.map((k) => ilike(cols[k], like)))!);
  }

  for (const [key, v] of Object.entries(q.filters)) {
    const col = allowed(config.filterable, key);
    if (!col) continue; // unknown filters are ignored, not an error: clients may send a superset
    // A date column given something that is not a date would reach Postgres as a 500: ignore it like an unknown filter.
    const valid = (x: unknown) => !/Timestamp|Date/.test(col.columnType) || !Number.isNaN(Date.parse(String(x)));
    if (Array.isArray(v)) {
      if (v.every(valid)) conditions.push(inArray(col, v));
    } else if (typeof v === 'object') {
      if (v.gt && valid(v.gt)) conditions.push(gt(col, v.gt));
      if (v.gte && valid(v.gte)) conditions.push(gte(col, v.gte));
      if (v.lt && valid(v.lt)) conditions.push(lt(col, v.lt));
      if (v.lte && valid(v.lte)) conditions.push(lte(col, v.lte));
    } else if (valid(v)) conditions.push(eq(col, v));
  }

  const order = q.sort.flatMap((s) => {
    const col = allowed(config.sortable, s.field);
    return col ? [s.dir === 'desc' ? desc(col) : asc(col)] : [];
  });
  if (!order.length && config.defaultSort) {
    const col = cols[config.defaultSort.field];
    order.push(config.defaultSort.dir === 'desc' ? desc(col) : asc(col));
  }
  const id = cols.id;
  if (id) order.push(asc(id)); // a stable tiebreaker, or pages can repeat or skip rows

  return { where: conditions.length ? and(...conditions) : undefined, order };
}

export async function paginate<T extends PgTable>(
  db: NodePgDatabase,
  table: T,
  q: ListQuery,
  config: ListConfig<T>,
): Promise<Page<InferSelectModel<T>>> {
  const { where, order } = buildQuery(table, q, config);
  // Drizzle's generic builder types do not survive a generic table, hence the loose handle.
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const d = db as any;
  const [items, [{ total }]] = await Promise.all([
    d.select().from(table).where(where).orderBy(...order).limit(q.pageSize).offset((q.page - 1) * q.pageSize),
    d.select({ total: count() }).from(table).where(where),
  ]);
  return { items, total, page: q.page, pageSize: q.pageSize, pageCount: Math.max(1, Math.ceil(total / q.pageSize)) };
}
