import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { BaseRepository } from '../../common/crud/base.repository.js';
import type { ListConfig } from '../../common/crud/paginate.js';
import { auditLog } from '../../db/schema.js';

/**
 * What the audit screen can search, sort and filter. `at` takes ranges: filters={"at":{"gte":"2026-01-01","lte":"2026-01-31"}}.
 * Read-only on purpose: the log is append-only, so there is no update or delete here.
 */
export const AUDIT_LIST: ListConfig<typeof auditLog> = {
  searchable: ['action', 'entity', 'entityId', 'entityLabel', 'actorEmail', 'actorName', 'ip', 'requestId'],
  sortable: ['at', 'action', 'entity', 'entityLabel', 'actorEmail'],
  filterable: ['action', 'entity', 'entityId', 'actorId', 'ip', 'requestId', 'at'],
  defaultSort: { field: 'at', dir: 'desc' },
};

@Injectable()
export class AuditRepository extends BaseRepository<typeof auditLog> {
  constructor(@InjectDrizzle() db: NodePgDatabase) {
    super(db, auditLog);
  }
}
