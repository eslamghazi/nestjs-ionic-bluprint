import { BadRequestException, Body, Controller, Delete, Get, HttpCode, Inject, Param, Patch, Post, Query, type Type } from '@nestjs/common';
import { CurrentUser } from '@nestjs/authentication';
import { AuthorizationService, Can } from '@nestjs/authorization';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { z, type ZodType } from 'zod';
import type { User } from '../../db/schema.js';
import type { BaseService } from './base.service.js';
import { listQuerySchema, pageSchema, type ListConfig, type ListQuery } from './paginate.js';

const idParam = z.string().uuid();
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
}

/**
 * Builds a full CRUD controller from a service and a policy:
 *
 *   @Controller() class ItemsController extends createCrudController({ route: 'items', ... }) {
 *     constructor(readonly service: ItemsService) { super(); }
 *   }
 *
 * Record-level abilities (view/update/delete) are checked against the loaded record.
 */
export function createCrudController(o: CrudOptions) {
  const out = (row: unknown) => (o.serialize ? o.serialize(row as never) : row);

  @ApiTags(o.route)
  @Controller(o.route)
  abstract class CrudController {
    abstract readonly service: BaseService<never>;
    @Inject(AuthorizationService) readonly authz!: AuthorizationService;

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
    async create(@Body({ schema: o.createSchema }) body: unknown) {
      return out(await this.service.create(body as never));
    }

    /** Bulk create for imports. Every row is checked with the create schema first; one bad row rejects the lot. */
    @Post('bulk')
    @Can(o.policy, 'create')
    @ApiCreatedResponse({ standardSchema: z.object({ created: z.number() }) })
    async bulk(@Body({ schema: bulkSchema }) body: z.infer<typeof bulkSchema>) {
      const items: unknown[] = [];
      const errors: { row: number; field: string; message: string }[] = [];
      body.items.forEach((raw, i) => {
        const r = o.createSchema.safeParse(raw);
        if (r.success) items.push(r.data);
        else for (const issue of r.error.issues) errors.push({ row: i + 1, field: issue.path.join('.'), message: issue.message });
      });
      if (errors.length) throw new BadRequestException(errors.slice(0, 200)); // surfaces as error.details
      return { created: await this.service.createMany(items as never) };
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
      await this.authz.authorize(o.policy, 'update', actor, await this.service.get(id));
      return out(await this.service.update(id, body as never));
    }

    @Delete(':id')
    @Can.Anyone()
    @HttpCode(204)
    async remove(@CurrentUser() actor: User, @Param('id', { schema: idParam }) id: string) {
      await this.authz.authorize(o.policy, 'delete', actor, await this.service.get(id));
      await this.service.remove(id);
    }
  }
  return CrudController;
}
