import { Controller, Delete, Get, Headers, HttpCode, Param, Post, Query, Req, StreamableFile } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { AuthorizationService, Can } from '@nestjs/authorization';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { Readable } from 'node:stream';
import { z } from 'zod';
import { RawResponse } from '../../common/api-response.js';
import type { FileRecord, User } from '../../db/schema.js';
import { CATEGORY_NAMES } from './file-categories.js';
import { FilePolicy } from './file.policy.js';
import { FilesService } from './files.service.js';

const categoryParam = z.enum(CATEGORY_NAMES);
const idParam = z.string().uuid();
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
  ) {}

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
  async download(@CurrentUser() actor: User, @Param('id', { schema: idParam }) id: string) {
    const file = await this.files.get(id);
    await this.authz.authorize(FilePolicy, 'view', actor, file);
    return new StreamableFile(this.files.open(file), {
      type: file.mime,
      length: file.size,
      disposition: `inline; filename*=UTF-8''${encodeURIComponent(file.originalName)}`,
    });
  }

  @Delete(':id')
  @Can.Anyone()
  @HttpCode(204)
  async remove(@CurrentUser() actor: User, @Param('id', { schema: idParam }) id: string) {
    const file = await this.files.get(id);
    await this.authz.authorize(FilePolicy, 'delete', actor, file);
    await this.files.removeWithData(file);
  }
}
