import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { and, eq, inArray, type SQL } from 'drizzle-orm';
import { paginate, type ListQuery } from '../../common/crud/paginate.js';
import { BaseRepository } from '../../common/crud/base.repository.js';
import { files } from '../../db/schema.js';

@Injectable()
export class FilesRepository extends BaseRepository<typeof files> {
  constructor(@InjectDrizzle() db: NodePgDatabase) {
    super(db, files);
  }

  /** Which of these stored paths have a row. */
  async knownPaths(paths: string[]): Promise<Set<string>> {
    if (!paths.length) return new Set();
    const rows = await this.db.select({ path: files.path }).from(files).where(inArray(files.path, paths));
    return new Set(rows.map((x) => x.path));
  }

  /** One page of files; `ownerId` limits it to that user's own (omit for everyone's). */
  listFor(q: ListQuery, ownerId?: string) {
    const where: SQL | undefined = ownerId ? and(eq(files.ownerId, ownerId)) : undefined;
    return paginate(this.db, files, q, {
      where,
      searchable: ['originalName'],
      sortable: ['createdAt', 'size', 'originalName'],
      filterable: ['category', 'mime'],
      defaultSort: { field: 'createdAt', dir: 'desc' },
    });
  }
}
