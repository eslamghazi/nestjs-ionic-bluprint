import { Body, Controller, Get, Param, Put } from '@nestjs/common';
import { CurrentUser, Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { z } from 'zod';
import type { User } from '../../db/schema.js';
import { SettingPolicy } from './setting.policy.js';
import { SETTING_KEYS } from './settings.registry.js';
import { SettingsService } from './settings.service.js';

const keyParam = z.enum(SETTING_KEYS);
const putBody = z.object({ value: z.unknown() });
const mapSchema = z.record(z.string(), z.unknown());

@ApiTags('settings')
@Controller('settings')
export class SettingsController {
  constructor(private readonly settings: SettingsService) {}

  /** For screens shown before sign-in (the login page's app name, a maintenance banner). */
  @Public()
  @Can.Anyone()
  @Get('public')
  @ApiOkResponse({ standardSchema: mapSchema })
  publicOnly() {
    return this.settings.all(null);
  }

  /** Public settings for any signed-in user; every setting for `settings.manage`. */
  @Can.Anyone()
  @Get()
  @ApiOkResponse({ standardSchema: mapSchema })
  list(@CurrentUser() actor: User) {
    return this.settings.all(actor);
  }

  @Can(SettingPolicy, 'manage')
  @Put(':key')
  @ApiOkResponse({ standardSchema: z.object({ value: z.unknown() }) })
  async set(
    @CurrentUser() actor: User,
    @Param('key', { schema: keyParam }) key: z.infer<typeof keyParam>,
    @Body({ schema: putBody }) body: z.infer<typeof putBody>,
  ) {
    return { value: await this.settings.set(actor, key, body.value) };
  }
}
