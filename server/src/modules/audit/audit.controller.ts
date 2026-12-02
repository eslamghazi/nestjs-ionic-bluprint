import { Controller, Get, NotFoundException, Param, Query, StreamableFile } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import { RawResponse } from '../../common/api-response.js';
import { exportStream } from '../../common/crud/export-file.js';
import { exportQuerySchema, EXPORT_TYPE, type ExportColumn, type ExportQuery } from '../../common/crud/export.js';
import { listQuerySchema, pageSchema, type ListQuery } from '../../common/crud/paginate.js';
import type { AuditRecord, User } from '../../db/schema.js';
import { SettingsService } from '../settings/settings.service.js';
import { AuditPolicy } from './audit.policy.js';
import { AUDIT_LIST, AuditRepository } from './audit.repository.js';
import { AuditService } from './audit.service.js';

const entrySchema = z.object({
  id: z.string(),
  at: z.string(),
  actorId: z.string().nullable(),
  actorEmail: z.string().nullable(),
  actorName: z.string().nullable(),
  action: z.string(),
  entity: z.string(),
  entityId: z.string().nullable(),
  entityLabel: z.string().nullable(),
  before: z.record(z.string(), z.unknown()).nullable(),
  after: z.record(z.string(), z.unknown()).nullable(),
  payload: z.record(z.string(), z.unknown()).nullable(),
  ip: z.string().nullable(),
  userAgent: z.string().nullable(),
  requestId: z.string().nullable(),
});

const toWire = (r: AuditRecord) => ({ ...r, at: r.at.toISOString() });

/** "field: old → new" for each changed field, as one cell for Excel/PDF. */
const summary = (r: Record<string, unknown>) => {
  const before = (r.before ?? {}) as Record<string, unknown>;
  const after = (r.after ?? {}) as Record<string, unknown>;
  const text = (v: unknown) => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : String(v as string));
  return [...new Set([...Object.keys(before), ...Object.keys(after)])].map((k) => `${k}: ${text(before[k])} → ${text(after[k])}`).join('; ');
};

const EXPORT_COLUMNS: ExportColumn[] = [
  { key: 'at', header: { ar: 'الوقت', en: 'Time' }, width: 20, format: (r) => (r.at as Date).toISOString().replace('T', ' ').slice(0, 19) },
  { key: 'actorEmail', header: { ar: 'المستخدم', en: 'User' }, width: 28 },
  { key: 'action', header: { ar: 'الإجراء', en: 'Action' }, width: 24 },
  { key: 'entity', header: { ar: 'النوع', en: 'Entity' }, width: 14 },
  { key: 'entityLabel', header: { ar: 'السجل', en: 'Record' }, width: 28 },
  { key: 'entityId', header: { ar: 'المعرّف', en: 'Record id' }, width: 36 },
  { key: 'ip', header: { ar: 'IP', en: 'IP' }, width: 16 },
  { key: 'changes', header: { ar: 'التغييرات', en: 'Changes' }, width: 60, format: summary },
  { key: 'requestId', header: { ar: 'معرّف الطلب', en: 'Request id' }, width: 36 },
];

@ApiTags('audit')
@Controller('audit')
export class AuditController {
  constructor(
    private readonly repo: AuditRepository,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
  ) {}

  /** Search, sort, filter and page the log with the same contract as every list. */
  @Get()
  @Can(AuditPolicy, 'view')
  @ApiOkResponse({ standardSchema: pageSchema(entrySchema) })
  async list(@Query({ schema: listQuerySchema }) q: ListQuery) {
    const page = await this.repo.page(q, AUDIT_LIST);
    return { ...page, items: page.items.map(toWire) };
  }

  /** The current view as xlsx or pdf. Exporting the log is itself logged. Declared before :id. */
  @Get('export')
  @Can(AuditPolicy, 'export')
  @RawResponse()
  async export(@CurrentUser() actor: User, @Query({ schema: exportQuerySchema }) q: ExportQuery) {
    const stream = await exportStream(
      q,
      (cap) => this.repo.exportRows(q, AUDIT_LIST, q.ids, cap) as Promise<Record<string, unknown>[]>,
      {
        title: { ar: 'سجل التدقيق', en: 'Audit log' },
        columns: EXPORT_COLUMNS,
        printedBy: actor.fullName,
        footer: (await this.settings.get('general.footer')) as { ar: string; en: string },
      },
      (rows) => this.audit.log({ actorId: actor.id, action: 'audit.exported', entity: 'audit', payload: { format: q.format, search: q.search, filters: q.filters, ids: q.ids, rows } }),
    );
    return new StreamableFile(stream, { type: EXPORT_TYPE[q.format], disposition: `attachment; filename="audit.${q.format}"` });
  }

  /** One entry in full: who, what changed (before/after), from where, in which request. */
  @Get(':id')
  @Can(AuditPolicy, 'view')
  @ApiOkResponse({ standardSchema: entrySchema })
  async get(@Param('id', { schema: z.string().uuid() }) id: string) {
    const row = await this.repo.findById(id);
    if (!row) throw new NotFoundException('Audit entry not found');
    return toWire(row);
  }
}
