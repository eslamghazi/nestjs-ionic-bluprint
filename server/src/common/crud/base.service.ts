import { NotFoundException } from '@nestjs/common';
import type { InferInsertModel, InferSelectModel } from 'drizzle-orm';
import type { AnyPgColumn, PgTable } from 'drizzle-orm/pg-core';
import type { BaseRepository } from './base.repository.js';
import type { ListConfig, ListQuery } from './paginate.js';

type Table = PgTable & { id: AnyPgColumn };

/** Generic service: turns "missing" into 404 and gives subclasses one place to add rules. */
export abstract class BaseService<T extends Table, R extends BaseRepository<T> = BaseRepository<T>> {
  constructor(
    protected readonly repo: R,
    private readonly entityName: string,
  ) {}

  list(limit?: number, offset?: number) {
    return this.repo.list(limit, offset);
  }

  page(q: ListQuery, config: ListConfig<T>) {
    return this.repo.page(q, config);
  }

  trash(q: ListQuery, config: ListConfig<T>) {
    return this.repo.trash(q, config);
  }

  /** A row in the trash (for the permission check before restore/purge). */
  async getTrashed(id: string): Promise<InferSelectModel<T>> {
    const row = await this.repo.findDeleted(id);
    if (!row) throw new NotFoundException(`${this.entityName} not found in the trash`);
    return row;
  }

  async restore(id: string): Promise<void> {
    if (!(await this.repo.restore(id))) throw new NotFoundException(`${this.entityName} not found in the trash`);
  }

  async purge(id: string): Promise<void> {
    if (!(await this.repo.purge(id))) throw new NotFoundException(`${this.entityName} not found`);
  }

  exportRows(q: Pick<ListQuery, 'search' | 'sort' | 'filters'>, config: ListConfig<T>, ids: string[] | undefined, cap: number) {
    return this.repo.exportRows(q, config, ids, cap);
  }

  async get(id: string): Promise<InferSelectModel<T>> {
    const row = await this.repo.findById(id);
    if (!row) throw new NotFoundException(`${this.entityName} not found`);
    return row;
  }

  create(values: InferInsertModel<T>) {
    return this.repo.create(values);
  }

  createMany(values: InferInsertModel<T>[]) {
    return this.repo.createMany(values);
  }

  async update(id: string, patch: Partial<InferInsertModel<T>>) {
    const row = await this.repo.update(id, patch);
    if (!row) throw new NotFoundException(`${this.entityName} not found`);
    return row;
  }

  async remove(id: string): Promise<void> {
    if (!(await this.repo.delete(id))) throw new NotFoundException(`${this.entityName} not found`);
  }
}
