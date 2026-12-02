import { Body, Controller, Get, Param, Patch, Post, Put, Query, StreamableFile } from '@nestjs/common';
import { RawResponse } from '../../common/api-response.js';
import { exportQuerySchema, EXPORT_TYPE, type ExportQuery } from '../../common/crud/export.js';
import { CurrentUser } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiCreatedResponse, ApiOkResponse, ApiTags } from '@nestjs/swagger';
import type { User } from '../../db/schema.js';
import {
  createUserSchema,
  idParamSchema,
  privilegesSchema,
  privilegeViewSchema,
  type PrivilegesDto,
  publicUserSchema,
  updateUserSchema,
  type CreateUserDto,
  type UpdateUserDto,
} from './users.dto.js';
import { listQuerySchema, pageSchema, type ListQuery } from '../../common/crud/paginate.js';
import { UserPolicy } from './user.policy.js';
import { toPublic, UsersService } from './users.service.js';

@ApiTags('users')
@Controller('users')
export class UsersController {
  constructor(private readonly users: UsersService) {}

  /** Any signed-in user; the global authentication guard already rejects guests. */
  @Get('me')
  @Can.Anyone()
  @ApiOkResponse({ standardSchema: publicUserSchema })
  me(@CurrentUser() user: User) {
    return toPublic(user);
  }

  @Get()
  @Can(UserPolicy, 'list')
  @ApiOkResponse({ standardSchema: pageSchema(publicUserSchema) })
  list(@Query({ schema: listQuerySchema }) query: ListQuery) {
    return this.users.list(query);
  }

  /** Same query as the list, minus paging: the file is exactly the current view. Declared before :id. */
  @Get('export')
  @Can(UserPolicy, 'export')
  @RawResponse()
  async export(@CurrentUser() actor: User, @Query({ schema: exportQuerySchema }) q: ExportQuery) {
    return new StreamableFile(await this.users.exportFile(actor, q), {
      type: EXPORT_TYPE[q.format],
      disposition: `attachment; filename="users.${q.format}"`,
    });
  }

  @Post()
  @Can(UserPolicy, 'create')
  @ApiCreatedResponse({ standardSchema: publicUserSchema })
  create(@CurrentUser() actor: User, @Body({ schema: createUserSchema }) body: CreateUserDto) {
    return this.users.create(actor, body);
  }

  // Record-level checks (own record vs. any) happen in UsersService via AuthorizationService.
  @Get(':id')
  @Can.Anyone()
  @ApiOkResponse({ standardSchema: publicUserSchema })
  get(@CurrentUser() actor: User, @Param('id', { schema: idParamSchema }) id: string) {
    return this.users.get(actor, id);
  }

  @Patch(':id')
  @Can.Anyone()
  @ApiOkResponse({ standardSchema: publicUserSchema })
  update(
    @CurrentUser() actor: User,
    @Param('id', { schema: idParamSchema }) id: string,
    @Body({ schema: updateUserSchema }) body: UpdateUserDto,
  ) {
    return this.users.update(actor, id, body);
  }

  @Get(':id/privileges')
  @Can.Anyone()
  @ApiOkResponse({ standardSchema: privilegeViewSchema })
  privileges(@CurrentUser() actor: User, @Param('id', { schema: idParamSchema }) id: string) {
    return this.users.getPrivileges(actor, id);
  }

  /** Replaces the user's grant/deny lists (changes on top of their role). */
  @Put(':id/privileges')
  @Can.Anyone()
  @ApiOkResponse({ standardSchema: privilegeViewSchema })
  setPrivileges(
    @CurrentUser() actor: User,
    @Param('id', { schema: idParamSchema }) id: string,
    @Body({ schema: privilegesSchema }) body: PrivilegesDto,
  ) {
    return this.users.setPrivileges(actor, id, body);
  }

  @Post(':id/disable')
  @Can.Anyone()
  @ApiCreatedResponse({ standardSchema: publicUserSchema })
  disable(@CurrentUser() actor: User, @Param('id', { schema: idParamSchema }) id: string) {
    return this.users.setDisabled(actor, id, true);
  }

  @Post(':id/enable')
  @Can.Anyone()
  @ApiCreatedResponse({ standardSchema: publicUserSchema })
  enable(@CurrentUser() actor: User, @Param('id', { schema: idParamSchema }) id: string) {
    return this.users.setDisabled(actor, id, false);
  }
}
