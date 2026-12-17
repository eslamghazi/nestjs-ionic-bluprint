import { UnitOfWork } from '../../common/unit-of-work.js';
import { Body, Controller, Delete, Get, HttpCode, NotFoundException, Param, Post, Req, UnauthorizedException } from '@nestjs/common';
import { AuthenticationError, CurrentUser, MfaService, Public, TokenService } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { ApiOkResponse, ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import type { User } from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import { UsersRepository } from '../users/users.repository.js';
import {
  changePasswordSchema,
  forgotPasswordSchema,
  resetPasswordSchema,
  type ForgotPasswordDto,
  type ResetPasswordDto,
  refreshSchema,
  signInSchema,
  tokenPairSchema,
  type ChangePasswordDto,
  type RefreshDto,
  type SignInDto,
} from './auth.dto.js';
import { CredentialsService } from './credentials.service.js';
import { DrizzleRefreshTokenStore } from './drizzle-refresh-token.store.js';
import { PasswordResetService } from './password-reset.service.js';

const sessionSchema = z.object({
  id: z.string(),
  startedAt: z.string(),
  lastUsedAt: z.string(),
  expiresAt: z.string(),
  userAgent: z.string().nullable(),
  ip: z.string().nullable(),
});

@ApiTags('auth')
@Controller('auth')
export class TokensController {
  constructor(
    private readonly credentials: CredentialsService,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly usersRepository: UsersRepository,
    private readonly store: DrizzleRefreshTokenStore,
    private readonly passwordReset: PasswordResetService,
    private readonly mfa: MfaService,
    private readonly uow: UnitOfWork,
  ) {}

  /** 10 attempts/min/IP on top of the per-account lockout. */
  @Public()
  @Can.Anyone()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  @Post('token')
  @ApiOkResponse({ standardSchema: tokenPairSchema })
  @HttpCode(200)
  async issue(@Body({ schema: signInSchema }) body: SignInDto, @Req() req: { ip?: string; headers: Record<string, string | string[] | undefined> }) {
    const result = await this.credentials.verify(body.email, body.password);

    if (!result.ok) {
      await this.audit.log({
        actorId: result.userId,
        action: 'auth.login.failed',
        entity: 'user',
        entityId: result.userId,
        // The email that was tried (never the password): repeated failures on one address are what an attack looks like.
        entityLabel: body.email,
        payload: { reason: result.reason, email: body.email },
        ip: req.ip,
      });
      throw new UnauthorizedException('Invalid email or password');
    }

    // ua/ip ride in the refresh-token claims so the sessions list can show which device a sign-in is. shortcut: they also appear in the access token.
    const ua = String(req.headers['user-agent'] ?? '').slice(0, 200);
    // Two-factor: the password alone is not enough for an enrolled account; the client repeats the request with `code`
    // (6 digits = authenticator, anything else = a recovery code). TokenService verifies it and spends it.
    const enrolled = await this.mfa.isEnrolled(result.user.id);
    if (enrolled && !body.code) throw new UnauthorizedException({ code: 'MFA_REQUIRED', message: 'Enter the code from your authenticator app' });
    try {
      const pair = await this.tokens.issue(result.user.id, {
        method: 'password',
        claims: { amr: ['pwd'], ua, ip: req.ip },
        secondFactor: enrolled ? (/^\d{6}$/.test(body.code!) ? { code: body.code } : { recoveryCode: body.code }) : undefined,
      });
      await this.audit.log({ actorId: result.user.id, action: 'auth.login', entity: 'user', entityId: result.user.id, ip: req.ip });
      return pair;
    } catch (err) {
      if (!enrolled || !(err instanceof AuthenticationError)) throw err;
      await this.audit.log({ actorId: result.user.id, action: 'auth.login.failed', entity: 'user', entityId: result.user.id, entityLabel: body.email, payload: { reason: 'bad_mfa_code', email: body.email }, ip: req.ip });
      throw new UnauthorizedException({ code: 'MFA_BAD_CODE', message: 'Invalid code' });
    }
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
    await this.uow.run(async () => {
      await this.tokens.revokeAll(user.id);
      await this.audit.log({ actorId: user.id, action: 'auth.logout', entity: 'user', entityId: user.id, ip: req.ip });
    });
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
    await this.uow.run(async () => {
      await this.store.revokeRefreshTokenFamily(id);
      await this.audit.log({ actorId: user.id, action: 'auth.session.ended', entity: 'user', entityId: user.id, ip: req.ip });
    });
  }

  /** Emails a one-hour reset link. Answers 204 whether or not the email is registered. */
  @Public()
  @Can.Anyone()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('password/forgot')
  @HttpCode(204)
  forgotPassword(@Body({ schema: forgotPasswordSchema }) body: ForgotPasswordDto, @Req() req: { ip?: string }) {
    // Not awaited on purpose: for a registered email the work (token, mail) takes longer than for an unknown one,
    // and that difference would tell an attacker which emails exist. request() never throws (it logs).
    void this.passwordReset.request(body.email, req.ip);
  }

  /** Sets a new password with the emailed token (single use) and signs the user out everywhere. */
  @Public()
  @Can.Anyone()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @Post('password/reset')
  @HttpCode(204)
  async resetPassword(@Body({ schema: resetPasswordSchema }) body: ResetPasswordDto, @Req() req: { ip?: string }) {
    await this.passwordReset.reset(body.token, body.newPassword, req.ip);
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

    const passwordHash = await CredentialsService.hash(body.newPassword);
    // New password, every session ended and the audit entry: all of it or none.
    await this.uow.run(async () => {
      await this.usersRepository.update(user.id, { passwordHash });
      await this.tokens.revokeAll(user.id);
      await this.audit.log({ actorId: user.id, action: 'auth.password.changed', entity: 'user', entityId: user.id, ip: req.ip });
    });
  }
}
