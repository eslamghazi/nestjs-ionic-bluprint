import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { BaseRepository } from '../../common/crud/base.repository.js';
import { files } from '../../db/schema.js';

@Injectable()
export class FilesRepository extends BaseRepository<typeof files> {
  constructor(@InjectDrizzle() db: NodePgDatabase) {
    super(db, files);
  }
}
