import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Req, UnauthorizedException } from '@nestjs/common';
import { CurrentUser, Public, TokenService } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import type { User } from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import { UsersRepository } from '../users/users.repository.js';
import {
  changePasswordSchema,
  refreshSchema,
  signInSchema,
  tokenPairSchema,
  type ChangePasswordDto,
  type RefreshDto,
  type SignInDto,
} from './auth.dto.js';
import { CredentialsService } from './credentials.service.js';
import { DrizzleRefreshTokenStore } from './drizzle-refresh-token.store.js';

const sessionSchema = z.object({ id: z.string(), startedAt: z.string(), lastUsedAt: z.string(), expiresAt: z.string() });

@ApiTags('auth')
@Controller('auth')
export class TokensController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly usersRepository: UsersRepository,
    private readonly store: DrizzleRefreshTokenStore,
  ) {}

  /** 10 attempts/min/IP on top of the per-account lockout. */
  @Public()
  @Can.Anyone()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('token')
  @ApiOkResponse({ standardSchema: tokenPairSchema })
  @HttpCode(200)
  async issue(@Body({ schema: signInSchema }) body: SignInDto, @Req() req: { ip?: string }) {
    const result = await this.credentials.verify(body.email, body.password);

    if (!result.ok) {
      await this.audit.log({
        actorId: result.userId,
        action: 'auth.login.failed',
        entity: 'user',
        entityId: result.userId,
        payload: { reason: result.reason },
        ip: req.ip,
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    await this.audit.log({ actorId: result.user.id, action: 'auth.login', entity: 'user', entityId: result.user.id, ip: req.ip });
    return this.tokens.issue(result.user.id, { method: 'password', claims: { amr: ['pwd'] } });
  }

  /** Each refresh token works once; reusing a spent one revokes its family. */
  @Public()
  @Can.Anyone()
  @Throttle({ default: { limit: 30, ttl: 60_000 } })
  @Post('token/refresh')
  @ApiOkResponse({ standardSchema: tokenPairSchema })
  @HttpCode(200)
  refresh(@Body({ schema: refreshSchema }) body: RefreshDto) {
    return this.tokens.refresh(body.refreshToken);
  }

  /** Signs out everywhere: every refresh-token family of the user is revoked. */
  @Can.Anyone()
  @Post('logout')
  @HttpCode(204)
  async logout(@CurrentUser() user: User, @Req() req: { ip?: string }) {
    await this.tokens.revokeAll(user.id);
    await this.audit.log({ actorId: user.id, action: 'auth.logout', entity: 'user', entityId: user.id, ip: req.ip });
  }

  /** The caller's active sign-ins (devices). */
  @Can.Anyone()
  @Get('sessions')
  @ApiOkResponse({ standardSchema: z.array(sessionSchema) })
  sessions(@CurrentUser() user: User) {
    return this.store.listSessions(user.id);
  }

  /** Ends one session; its refresh token stops working, its access token expires within minutes. */
  @Can.Anyone()
  @Delete('sessions/:id')
  @HttpCode(204)
  async endSession(@CurrentUser() user: User, @Param('id') id: string, @Req() req: { ip?: string }) {
    if (!(await this.store.ownsFamily(user.id, id))) throw new NotFoundException('Session not found');
    await this.store.revokeRefreshTokenFamily(id);
    await this.audit.log({ actorId: user.id, action: 'auth.session.ended', entity: 'user', entityId: user.id, ip: req.ip });
  }

  @Can.Anyone()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('password')
  @HttpCode(204)
  async changePassword(
    @CurrentUser() user: User,
    @Body({ schema: changePasswordSchema }) body: ChangePasswordDto,
    @Req() req: { ip?: string },
  ) {
    const check = await this.credentials.verify(user.email, body.currentPassword);
    if (!check.ok) throw new UnauthorizedException('Current password is incorrect');

    await this.usersRepository.update(user.id, { passwordHash: await CredentialsService.hash(body.newPassword) });
    await this.tokens.revokeAll(user.id);
    await this.audit.log({ actorId: user.id, action: 'auth.password.changed', entity: 'user', entityId: user.id, ip: req.ip });
  }
}
