import { Global, Module } from '@nestjs/common';
import webpush from 'web-push';
import { NotificationsController } from './notifications.controller.js';
import { NotificationsService } from './notifications.service.js';
import { PushService, WEB_PUSH } from './push.service.js';
import { TelegramController } from './telegram.controller.js';
import { TelegramService } from './telegram.service.js';

/** Global: any feature injects NotificationsService and calls `notify([userId], { title, body, url })`. */
@Global()
@Module({
  controllers: [NotificationsController, TelegramController],
  providers: [NotificationsService, TelegramService, PushService, { provide: WEB_PUSH, useValue: webpush }],
  exports: [NotificationsService],
})
export class NotificationsModule {}
