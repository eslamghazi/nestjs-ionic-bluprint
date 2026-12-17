import { UnitOfWork } from '../../common/unit-of-work.js';
import { BadRequestException, Body, Controller, Delete, ForbiddenException, Get, HttpCode, NotFoundException, Param, Post, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { CurrentUser, MfaService } from '@nestjs/authentication';
import { Can } from '@nestjs/authorization';
import { can, rankOf } from '../../common/permissions.js';
import { UsersRepository } from '../users/users.repository.js';
import { ApiTags } from '@nestjs/swagger';
import { Throttle } from '@nestjs/throttler';
import { z } from 'zod';
import type { Env } from '../../config/env.js';
import type { User } from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import { CredentialsService } from './credentials.service.js';

const codeSchema = z.object({ code: z.string().trim().min(6).max(20) });
const disableSchema = codeSchema.extend({ password: z.string().min(1).max(200) });

/** Two-factor (authenticator app) for the signed-in account. Off entirely unless MFA_ENCRYPTION_KEY is set. */
@ApiTags('auth')
@Controller('auth/mfa')
export class MfaController {
  constructor(
    private readonly mfa: MfaService,
    private readonly credentials: CredentialsService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<Env, true>,
    private readonly users: UsersRepository,
    private readonly uow: UnitOfWork,
  ) {}

  private ensureAvailable() {
    if (!this.config.get('MFA_ENCRYPTION_KEY', { infer: true })) throw new BadRequestException({ code: 'MFA_UNAVAILABLE', message: 'Two-factor is not enabled on this server' });
  }

  @Get()
  @Can.Anyone()
  async status(@CurrentUser() u: User) {
    const available = !!this.config.get('MFA_ENCRYPTION_KEY', { infer: true });
    const enabled = available && (await this.mfa.isEnrolled(u.id));
    return { available, enabled, recoveryCodes: enabled ? await this.mfa.remainingRecoveryCodes(u.id) : 0 };
  }

  /** Step 1: returns the secret and the otpauth:// URI to show as a QR code. Not active until confirmed. */
  @Post('enroll')
  @Can.Anyone()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async enroll(@CurrentUser() u: User) {
    this.ensureAvailable();
    if (await this.mfa.isEnrolled(u.id)) throw new BadRequestException({ code: 'MFA_ALREADY_ON', message: 'Two-factor is already on' });
    return this.mfa.enroll(u.id, u.email);
  }

  /** Step 2: a valid code activates it and returns the recovery codes, shown this once. */
  @Post('confirm')
  @Can.Anyone()
  @Throttle({ default: { limit: 10, ttl: 60_000 } })
  async confirm(@CurrentUser() u: User, @Body({ schema: codeSchema }) b: z.infer<typeof codeSchema>) {
    this.ensureAvailable();
    // A wrong code returns null (not a throw) so its failure count commits; success = activation, audit entry and recovery codes together.
    const recoveryCodes = await this.uow.run(async () => {
      if (!(await this.mfa.confirm(u.id, b.code))) return null;
      await this.audit.log({ actorId: u.id, action: 'auth.mfa.enabled', entity: 'user', entityId: u.id });
      return this.mfa.generateRecoveryCodes(u.id);
    });
    if (!recoveryCodes) throw new BadRequestException({ code: 'MFA_BAD_CODE', message: 'That code is not valid' });
    return { recoveryCodes };
  }

  /** A fresh set of recovery codes (the old ones stop working). Needs a current authenticator code. */
  @Post('recovery-codes')
  @Can.Anyone()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  async newRecoveryCodes(@CurrentUser() u: User, @Body({ schema: codeSchema }) b: z.infer<typeof codeSchema>) {
    this.ensureAvailable();
    if (!(await this.mfa.isEnrolled(u.id)) || !(await this.mfa.verifyTotp(u.id, b.code))) throw new BadRequestException({ code: 'MFA_BAD_CODE', message: 'That code is not valid' });
    const recoveryCodes = await this.uow.run(async () => {
      await this.audit.log({ actorId: u.id, action: 'auth.mfa.recovery_codes_renewed', entity: 'user', entityId: u.id });
      return this.mfa.generateRecoveryCodes(u.id);
    });
    return { recoveryCodes };
  }

  /** For a user who lost their phone and recovery codes: switches their two-factor off so they can sign in and enrol again. Not for someone of equal or higher rank. */
  @Delete('user/:id')
  @Can.Anyone()
  @HttpCode(204)
  async reset(@CurrentUser() actor: User, @Param('id', { schema: z.string().uuid() }) id: string) {
    if (!can(actor, 'privileges.manage')) throw new ForbiddenException();
    const target = await this.users.findById(id);
    if (!target) throw new NotFoundException('User not found');
    if (!actor.roles.includes('superadmin') && rankOf(target) >= rankOf(actor)) throw new ForbiddenException('You cannot reset someone of equal or higher rank');
    await this.uow.run(async () => {
      await this.mfa.disable(id);
      await this.audit.log({ actorId: actor.id, action: 'auth.mfa.reset', entity: 'user', entityId: id, entityLabel: target.email });
    });
  }

  /** Needs the password and a current code, so a stolen session alone cannot switch it off. */
  @Delete()
  @Can.Anyone()
  @Throttle({ default: { limit: 5, ttl: 60_000 } })
  @HttpCode(204)
  async disable(@CurrentUser() u: User, @Body({ schema: disableSchema }) b: z.infer<typeof disableSchema>) {
    const ok = (await this.credentials.verify(u.email, b.password)).ok && ((await this.mfa.verifyTotp(u.id, b.code)) || (await this.mfa.verifyRecoveryCode(u.id, b.code)));
    if (!ok) throw new UnauthorizedException('Invalid password or code');
    await this.uow.run(async () => {
      await this.mfa.disable(u.id);
      await this.audit.log({ actorId: u.id, action: 'auth.mfa.disabled', entity: 'user', entityId: u.id });
    });
  }
}
