import { Controller, Delete, Get, Headers, HttpCode, Param, Post, Query, Req, StreamableFile } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { AuthorizationService, Can } from '@nestjs/authorization';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Readable } from 'node:stream';
import { z } from 'zod';
import { RawResponse } from '../../common/api-response.js';
import type { FileRecord, User } from '../../db/schema.js';
import { listQuerySchema, pageSchema, type ListQuery } from '../../common/crud/paginate.js';
import { can } from '../../common/permissions.js';
import { CATEGORY_NAMES, EXT_BY_MIME, FILE_CATEGORIES } from './file-categories.js';
import { AuditService } from '../audit/audit.service.js';
import { FilePolicy } from './file.policy.js';
import { FilesService } from './files.service.js';

const categoryParam = z.enum(CATEGORY_NAMES);
const idParam = z.string().uuid();
const downloadQuery = z.object({ download: z.enum(['1', 'true']).optional() });
// Shown in the browser only when it cannot run script; anything else is always saved to disk.
const INLINE_SAFE = /^(image\/(png|jpeg|webp|gif)|application\/pdf|text\/plain)$/;
const nameQuery = z.object({ name: z.string().min(1).max(255).default('file') });

export const fileSchema = z.object({
  id: z.string(),
  category: z.string(),
  originalName: z.string(),
  mime: z.string(),
  size: z.number(),
  createdAt: z.string(),
});

const toPublic = (f: FileRecord) => ({
  id: f.id,
  category: f.category,
  originalName: f.originalName,
  mime: f.mime,
  size: f.size,
  createdAt: f.createdAt.toISOString(),
});

@ApiTags('files')
@Controller('files')
export class FilesController {
  constructor(
    private readonly files: FilesService,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
  ) {}

  /** The limits, so a client can refuse a file before sending it. The server enforces them regardless. */
  @Get('rules')
  @Can.Anyone()
  rules() {
    return Object.fromEntries(
      Object.entries(FILE_CATEGORIES).map(([name, r]) => [name, { maxBytes: r.maxBytes, mimes: r.mimes, extensions: r.mimes.map((m) => EXT_BY_MIME[m]) }]),
    );
  }

  /** Your own files; with files.viewAny, everyone's. Filters: category, mime. */
  @Get()
  @Can.Anyone()
  @ApiOkResponse({ standardSchema: pageSchema(fileSchema) })
  async list(@CurrentUser() actor: User, @Query({ schema: listQuerySchema }) q: ListQuery) {
    const page = await this.files.listFor(q, can(actor, 'files.viewAny') ? undefined : actor.id);
    return { ...page, items: page.items.map(toPublic) };
  }

  /**
   * Raw upload: the request body IS the file (`fetch(url, { method: 'POST', body: file })`),
   * its Content-Type is the type and `?name=` is the original name.
   */
  @Post(':category')
  @Can.Anyone()
  @ApiOkResponse({ standardSchema: fileSchema })
  async upload(
    @CurrentUser() actor: User,
    @Param('category', { schema: categoryParam }) category: z.infer<typeof categoryParam>,
    @Query({ schema: nameQuery }) q: z.infer<typeof nameQuery>,
    @Headers('content-type') mime = '',
    @Headers('content-length') length: string | undefined,
    @Req() req: Readable,
  ) {
    const saved = await this.files.save({
      category,
      ownerId: actor.id,
      name: q.name,
      mime,
      length: length ? Number(length) : undefined,
      body: req,
      onSaved: (row) => this.audit.log({ actorId: actor.id, action: 'file.uploaded', entity: 'file', entityId: row.id, entityLabel: row.originalName, after: { ...toPublic(row) } }),
    });
    return toPublic(saved);
  }

  @Get(':id/meta')
  @Can.Anyone()
  @ApiOkResponse({ standardSchema: fileSchema })
  async meta(@CurrentUser() actor: User, @Param('id', { schema: idParam }) id: string) {
    const file = await this.files.get(id);
    await this.authz.authorize(FilePolicy, 'view', actor, file);
    return toPublic(file);
  }

  /** Streams the bytes; not wrapped in the JSON envelope. */
  @Get(':id')
  @Can.Anyone()
  @RawResponse()
  async download(@CurrentUser() actor: User, @Param('id', { schema: idParam }) id: string, @Query({ schema: downloadQuery }) q: z.infer<typeof downloadQuery>) {
    const file = await this.files.get(id);
    await this.authz.authorize(FilePolicy, 'view', actor, file);
    return new StreamableFile(this.files.open(file), {
      type: file.mime,
      length: file.size,
      disposition: `${q.download || !INLINE_SAFE.test(file.mime) ? 'attachment' : 'inline'}; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
    });
  }

  @Delete(':id')
  @Can.Anyone()
  @HttpCode(204)
  async remove(@CurrentUser() actor: User, @Param('id', { schema: idParam }) id: string) {
    const file = await this.files.get(id);
    await this.authz.authorize(FilePolicy, 'delete', actor, file);
    await this.files.removeWithData(file, () => this.audit.log({ actorId: actor.id, action: 'file.deleted', entity: 'file', entityId: file.id, entityLabel: file.originalName, before: { ...toPublic(file) } }));
  }
}
