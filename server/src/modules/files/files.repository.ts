import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { inArray } from 'drizzle-orm';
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
}
