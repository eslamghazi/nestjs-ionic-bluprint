import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, NotFoundException, Param, Patch, Post, Query, Req, StreamableFile, type Type } from '@nestjs/common';
import type { Readable } from 'node:stream';
import { CurrentUser } from '@nestjs/authentication';
import { UnitOfWork } from '../unit-of-work.js';
import { AuditService } from '../../modules/audit/audit.service.js';
import { SettingsService } from '../../modules/settings/settings.service.js';
import { AuthorizationService, Can } from '@nestjs/authorization';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { z, type ZodType } from 'zod';
import { RawResponse } from '../api-response.js';
import type { User } from '../../db/schema.js';
import { changes, snapshot } from '../audit-diff.js';
import { exportStream, type ExportJob } from './export-file.js';
import { exportQuerySchema, EXPORT_TYPE, type ExportQuery } from './export.js';
import { buildTemplate, IMPORT_FILE_MAX_BYTES, ImportTooLargeError, parseImport, WrongTemplateError, type ImportDef } from './import.js';
import { listQuerySchema, pageSchema, type ListConfig, type ListQuery } from './paginate.js';

const idParam = z.string().uuid();

/** A readable name for a record in the audit log: the first of name/title/email/code, else its id. */
const labelOf = (row: unknown) => {
  const r = row as Record<string, unknown>;
  const v = r.name ?? r.title ?? r.email ?? r.fullName ?? r.code ?? r.id;
  return typeof v === 'string' || typeof v === 'number' ? String(v) : null;
};

/** What the controller needs from a service. Method syntax keeps it assignable from any BaseService<Table>. */
export interface CrudService {
  page(q: ListQuery, config: never): Promise<{ items: unknown[] }>;
  exportRows(q: ListQuery, config: never, ids: string[] | undefined, cap: number): Promise<unknown[]>;
  get(id: string): Promise<unknown>;
  create(values: never): Promise<unknown>;
  createMany(values: never): Promise<number>;
  update(id: string, patch: never): Promise<unknown>;
  remove(id: string): Promise<void>;
  trash(q: ListQuery, config: never): Promise<{ items: unknown[] }>;
  getTrashed(id: string): Promise<unknown>;
  restore(id: string): Promise<void>;
  purge(id: string): Promise<void>;
}
const dryRunQuery = z.object({ dryRun: z.enum(['1', 'true']).optional() });
const langQuery = z.object({ lang: z.enum(['ar', 'en']).default('en') });
const bulkSchema = z.object({ items: z.array(z.unknown()).min(1).max(1000) });

interface CrudOptions {
  /** Route prefix, e.g. 'items' (the global `api` prefix is added on top). */
  route: string;
  /** A @Policy class with list/create/view/update/delete abilities. Deny-by-default still applies. */
  policy: Type;
  createSchema: ZodType;
  updateSchema: ZodType;
  /** Shape of one record on the wire; also feeds Swagger and the generated client. */
  responseSchema: ZodType;
  /** Which columns can be searched, sorted and filtered on the list endpoint. */
  list: ListConfig<never>;
  /** Maps a stored row to the wire shape (strip secrets, format dates). Defaults to identity. */
  serialize?: (row: never) => unknown;
  /** Turns on `GET import/template` and `POST import` (an xlsx body); rows are validated with createSchema. */
  import?: ImportDef;
  /** Tables with a `deletedAt` column: turns on `GET trash`, `POST :id/restore`, `DELETE :id/purge` (delete only stamps the row). */
  softDelete?: boolean;
  /** Turns on `GET export` (xlsx/pdf of the current view); needs an `export` ability on the policy. */
  export?: { title: ExportJob['title']; columns: ExportJob['columns'] };
}

/**
 * Builds a full CRUD controller from a service and a policy:
 *
 *   @Controller('items') class ItemsController extends createCrudController({ route: 'items', ... }) {
 *     constructor(readonly service: ItemsService) { super(); }
 *   }
 *
 * Repeat the route in @Controller(): a bare @Controller() on the subclass would reset the path.
 * Record-level abilities (view/update/delete) are checked against the loaded record.
 */
export function createCrudController(o: CrudOptions) {
  const out = (row: unknown) => (o.serialize ? o.serialize(row as never) : row);

  @ApiTags(o.route)
  @Controller(o.route)
  abstract class CrudController {
    abstract readonly service: CrudService;
    @Inject(AuthorizationService) readonly authz!: AuthorizationService;
    @Inject(SettingsService) readonly settings!: SettingsService;
    @Inject(AuditService) readonly audit!: AuditService;
    @Inject(UnitOfWork) readonly uow!: UnitOfWork;

    @Get()
    @Can(o.policy, 'list')
    @ApiOkResponse({ standardSchema: pageSchema(o.responseSchema) })
    async list(@Query({ schema: listQuerySchema }) q: ListQuery) {
      const page = await this.service.page(q, o.list as never);
      return { ...page, items: page.items.map(out) };
    }

    @Post()
    @Can(o.policy, 'create')
    @ApiCreatedResponse({ standardSchema: o.responseSchema })
    async create(@CurrentUser() actor: User, @Body({ schema: o.createSchema }) body: unknown) {
      const row = await this.uow.run(async () => {
        const created = (await this.service.create(body as never)) as Record<string, unknown>;
        await this.audit.log({ actorId: actor.id, action: `${o.route}.created`, entity: o.route, entityId: String(created.id), entityLabel: labelOf(created), before: null, after: snapshot(created) });
        return created;
      });
      return out(row);
    }

    /** Bulk create for imports. Every row is checked with the create schema first; one bad row rejects the lot. */
    @Post('bulk')
    @Can(o.policy, 'create')
    @ApiCreatedResponse({ standardSchema: z.object({ created: z.number() }) })
    async bulk(@CurrentUser() actor: User, @Body({ schema: bulkSchema }) body: z.infer<typeof bulkSchema>) {
      const items: unknown[] = [];
      const errors: { row: number; field: string; message: string }[] = [];
      body.items.forEach((raw, i) => {
        const r = o.createSchema.safeParse(raw);
        if (r.success) items.push(r.data);
        else for (const issue of r.error.issues) errors.push({ row: i + 1, field: issue.path.join('.'), message: issue.message });
      });
      if (errors.length) throw new BadRequestException(errors.slice(0, 200)); // surfaces as error.details
      const created = await this.uow.run(async () => {
        const n = await this.service.createMany(items as never);
        await this.audit.log({ actorId: actor.id, action: `${o.route}.bulk.created`, entity: o.route, payload: { count: n } });
        return n;
      });
      return { created };
    }

    /** The same query as the list minus paging: the file is exactly the current view. `ids` exports a selection. Declared before :id. */
    @Get('export')
    @Can(o.policy, 'export')
    @RawResponse()
    async export(@CurrentUser() actor: User, @Query({ schema: exportQuerySchema }) q: ExportQuery) {
      if (!o.export) throw new NotFoundException();
      const stream = await exportStream(
        q,
        (cap) => this.service.exportRows(q as never, o.list as never, q.ids, cap) as Promise<Record<string, unknown>[]>,
        { ...o.export, printedBy: actor.fullName, footer: (await this.settings.get('general.footer')) as ExportJob['footer'] },
        (rows) => this.audit.log({ actorId: actor.id, action: `${o.route}.exported`, entity: o.route, payload: { format: q.format, search: q.search, filters: q.filters, ids: q.ids, rows } }),
      );
      return new StreamableFile(stream, { type: EXPORT_TYPE[q.format], disposition: `attachment; filename="${o.route}.${q.format}"` });
    }

    /** The Excel template for this resource, generated from the same field definitions the upload is checked against. */
    @Get('import/template')
    @Can(o.policy, 'create')
    @RawResponse()
    async importTemplate(@Query({ schema: langQuery }) q: z.infer<typeof langQuery>) {
      if (!o.import) throw new NotFoundException();
      return new StreamableFile(await buildTemplate(o.import, q.lang), {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        disposition: `attachment; filename="${o.route}-template.xlsx"`,
      });
    }

    /** The request body IS the filled template. All rows are validated first; one bad row rejects the lot and every problem is listed. */
    @Post('import')
    @Can(o.policy, 'create')
    @ApiCreatedResponse({ standardSchema: z.object({ created: z.number() }) })
    async importFile(@CurrentUser() actor: User, @Req() req: Readable, @Query({ schema: dryRunQuery }) dry: z.infer<typeof dryRunQuery>) {
      if (!o.import) throw new NotFoundException();
      const chunks: Buffer[] = [];
      let size = 0;
      for await (const c of req) {
        size += (c as Buffer).length;
        if (size > IMPORT_FILE_MAX_BYTES) throw new BadRequestException({ code: 'IMPORT_TOO_LARGE', message: 'The file is too large' });
        chunks.push(c as Buffer);
      }
      let parsed;
      try {
        parsed = await parseImport(o.import, o.createSchema, Buffer.concat(chunks));
      } catch (e) {
        if (e instanceof WrongTemplateError) throw new BadRequestException({ code: 'IMPORT_WRONG_TEMPLATE', message: e.reason });
        if (e instanceof ImportTooLargeError) throw new BadRequestException({ code: 'IMPORT_TOO_LARGE', message: 'The file is too large' });
        throw e;
      }
      // `?dryRun=1`: report what an import WOULD do (problems and the first rows) and write nothing, so the screen can preview before confirming.
      if (dry.dryRun) return { dryRun: true, ok: parsed.issues.length === 0 && parsed.rows.length > 0, total: parsed.total, issues: parsed.issues.slice(0, 200), preview: parsed.rows.slice(0, 20) };
      if (parsed.issues.length) throw new BadRequestException(parsed.issues.slice(0, 200)); // surfaces as error.details
      if (!parsed.rows.length) throw new BadRequestException({ code: 'IMPORT_EMPTY', message: 'The file has no data' });
      const rows = parsed.rows;
      const created = await this.uow.run(async () => {
        const n = await this.service.createMany(rows as never);
        await this.audit.log({ actorId: actor.id, action: `${o.route}.imported`, entity: o.route, payload: { count: n, rows: parsed.total } });
        return n;
      });
      return { created };
    }

    /** Soft-delete tables: the recycle bin. Declared before :id. */
    @Get('trash')
    @Can(o.policy, 'list')
    async trash(@Query({ schema: listQuerySchema }) q: ListQuery) {
      if (!o.softDelete) throw new NotFoundException();
      const page = await this.service.trash(q, o.list as never);
      return { ...page, items: page.items.map(out) };
    }

    @Post(':id/restore')
    @Can.Anyone()
    @HttpCode(204)
    async restore(@CurrentUser() actor: User, @Param('id', { schema: idParam }) id: string) {
      if (!o.softDelete) throw new NotFoundException();
      await this.uow.run(async () => {
        await this.authz.authorize(o.policy, 'delete', actor, await this.service.getTrashed(id)); // whoever may delete a record may restore it
        await this.service.restore(id);
        await this.audit.log({ actorId: actor.id, action: `${o.route}.restored`, entity: o.route, entityId: id });
      });
    }

    /** Permanent. Only works on rows already in the trash. */
    @Delete(':id/purge')
    @Can.Anyone()
    @HttpCode(204)
    async purge(@CurrentUser() actor: User, @Param('id', { schema: idParam }) id: string) {
      if (!o.softDelete) throw new NotFoundException();
      await this.uow.run(async () => {
        await this.authz.authorize(o.policy, 'delete', actor, await this.service.getTrashed(id));
        await this.service.purge(id);
        await this.audit.log({ actorId: actor.id, action: `${o.route}.purged`, entity: o.route, entityId: id });
      });
    }

    @Get(':id')
    @Can.Anyone()
    @ApiOkResponse({ standardSchema: o.responseSchema })
    async get(@CurrentUser() actor: User, @Param('id', { schema: idParam }) id: string) {
      const row = await this.service.get(id);
      await this.authz.authorize(o.policy, 'view', actor, row);
      return out(row);
    }

    @Patch(':id')
    @Can.Anyone()
    @ApiOkResponse({ standardSchema: o.responseSchema })
    async update(@CurrentUser() actor: User, @Param('id', { schema: idParam }) id: string, @Body({ schema: o.updateSchema }) body: unknown) {
      const after = await this.uow.run(async () => {
        const before = (await this.service.get(id)) as Record<string, unknown>;
        await this.authz.authorize(o.policy, 'update', actor, before);
        const updated = (await this.service.update(id, body as never)) as Record<string, unknown>;
        await this.audit.log({ actorId: actor.id, action: `${o.route}.updated`, entity: o.route, entityId: id, entityLabel: labelOf(updated), ...changes(before, updated) });
        return updated;
      });
      return out(after);
    }

    @Delete(':id')
    @Can.Anyone()
    @HttpCode(204)
    async remove(@CurrentUser() actor: User, @Param('id', { schema: idParam }) id: string) {
      await this.uow.run(async () => {
        const row = (await this.service.get(id)) as Record<string, unknown>;
        await this.authz.authorize(o.policy, 'delete', actor, row);
        await this.service.remove(id);
        await this.audit.log({ actorId: actor.id, action: `${o.route}.deleted`, entity: o.route, entityId: id, entityLabel: labelOf(row), before: snapshot(row), after: null });
      });
    }
  }
  return CrudController;
}
