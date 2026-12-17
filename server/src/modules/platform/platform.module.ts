import { Global, Module } from '@nestjs/common';
import { ApiKeyAuth, ApiKeysController } from './api-keys.js';
import { CommentsController } from './comments.controller.js';
import { JobsService } from './jobs.service.js';
import { SavedFiltersController } from './saved-filters.controller.js';
import { WebhookPolicy, WebhooksController } from './webhooks.controller.js';
import { WebhooksService } from './webhooks.service.js';

/** Cross-cutting building blocks: job queue, outgoing webhooks, API keys, comments + attachments, saved filters. */
@Global()
@Module({
  controllers: [WebhooksController, ApiKeysController, CommentsController, SavedFiltersController],
  providers: [JobsService, WebhooksService, WebhookPolicy, ApiKeyAuth],
  exports: [JobsService, WebhooksService],
})
export class PlatformModule {}
