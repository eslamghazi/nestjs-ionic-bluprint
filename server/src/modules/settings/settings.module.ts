import { Global, Module } from '@nestjs/common';
import { SettingPolicy } from './setting.policy.js';
import { SettingsController } from './settings.controller.js';
import { SettingsService } from './settings.service.js';

@Global()
@Module({ controllers: [SettingsController], providers: [SettingsService, SettingPolicy], exports: [SettingsService] })
export class SettingsModule {}
