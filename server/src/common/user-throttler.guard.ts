import { Injectable, Module } from '@nestjs/common';
import { APP_GUARD } from '@nestjs/core';
import { ThrottlerGuard } from '@nestjs/throttler';

/** Signed-in callers are counted per account, so one office behind a NAT doesn't share a bucket; anonymous ones per IP. */
@Injectable()
export class UserThrottlerGuard extends ThrottlerGuard {
  protected override async getTracker(req: Record<string, any>): Promise<string> {
    const id = req.user?.id;
    return typeof id === 'string' ? `user:${id}` : (req.ip ?? 'unknown');
  }
}

/**
 * Its own module on purpose: global guards run in registration order and the root module's come first,
 * which would count requests before authentication has set `request.user`. Import this after AuthenticationModule.
 */
@Module({ providers: [{ provide: APP_GUARD, useClass: UserThrottlerGuard }] })
export class UserThrottlerModule {}
