import { Global, Inject, Injectable, Module } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { AsyncLocalStorage } from 'node:async_hooks';

interface Scope {
  tx: NodePgDatabase;
  afterCommit: (() => unknown)[];
}
const current = new AsyncLocalStorage<Scope>();

/** True while code runs inside `UnitOfWork.run`: callers that normally swallow errors (audit) must rethrow, or the transaction stays half-done. */
export const inTransaction = () => current.getStore() !== undefined;

/**
 * Runs `fn` once the surrounding UnitOfWork has committed (never if it rolled back); outside one, right away.
 * For things that must not happen on a rolled-back write: cache eviction, notifications, events.
 */
export async function afterCommit(fn: () => unknown): Promise<void> {
  const scope = current.getStore();
  if (scope) scope.afterCommit.push(fn);
  else await fn();
}

/**
 * Wraps the database so every query made inside `UnitOfWork.run` goes through that transaction, without the repositories knowing:
 * they keep injecting `db` and calling it as before. Outside `run` it is the plain database.
 */
export function withUnitOfWork<T extends object>(db: T): T {
  return new Proxy(db, {
    get(target, prop) {
      const base = (current.getStore()?.tx ?? target) as Record<PropertyKey, unknown>;
      const v = base[prop];
      return typeof v === 'function' ? v.bind(base) : v;
    },
  });
}

/**
 * One transaction around several repository/service calls: all of it commits, or (on any throw) none of it.
 *
 *   await this.uow.run(async () => { const row = await this.service.create(body); await this.audit.log(...); return row; });
 *
 * Nested `run` joins the outer transaction. Do not fire-and-forget queries inside it (they could outlive the commit).
 * Side effects that cannot be rolled back (mail, push, HTTP) belong after `run` returns.
 */
@Injectable()
export class UnitOfWork {
  constructor(@InjectDrizzle() private readonly db: NodePgDatabase) {}

  run<R>(work: () => Promise<R>): Promise<R> {
    if (inTransaction()) return work();
    const scope: Scope = { tx: undefined as never, afterCommit: [] };
    return this.db
      .transaction((tx) => {
        scope.tx = tx as unknown as NodePgDatabase;
        return current.run(scope, work);
      })
      .then(async (result) => {
        for (const fn of scope.afterCommit) await Promise.resolve(fn()).catch(() => undefined); // a failed eviction must not fail a committed write
        return result;
      });
  }
}

@Global()
@Module({ providers: [UnitOfWork], exports: [UnitOfWork] })
export class UnitOfWorkModule {}
