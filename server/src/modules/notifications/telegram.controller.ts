import { Body, Controller, Headers, HttpCode, Post, UnauthorizedException } from '@nestjs/common';
import { Public } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiExcludeController } from '@nestjs/swagger';
import { SkipThrottle } from '@nestjs/throttler';
import { timingSafeEqual } from 'node:crypto';
import { TelegramService } from './telegram.service.js';

/** Called by Telegram, not by browsers: authenticated by the secret token registered with setWebhook. */
@ApiExcludeController()
@Controller('telegram')
export class TelegramController {
  constructor(private readonly telegram: TelegramService) {}

  @Post('webhook')
  @Public()
  @Can.Anyone()
  @SkipThrottle() // Telegram delivers from a few IPs and bursts; the secret is the gate
  @HttpCode(200)
  async webhook(@Headers('x-telegram-bot-api-secret-token') given: string | undefined, @Body() update: unknown) {
    const secret = this.telegram.webhookSecret;
    const a = Buffer.from(given ?? '');
    const b = Buffer.from(secret ?? '');
    if (!this.telegram.enabled || !secret || a.length !== b.length || !timingSafeEqual(a, b)) throw new UnauthorizedException();
    await this.telegram.handleUpdate(update);
    return { ok: true };
  }
}
