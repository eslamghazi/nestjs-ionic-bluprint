import { UnitOfWork } from '../../common/unit-of-work.js';
import { BadRequestException, Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectDrizzle } from '@nestjs/drizzle';
import { TokenService } from '@nestjs/authentication';
import { and, eq, gt, isNull } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { createHash, randomBytes } from 'node:crypto';
import { MAILER, type Mailer } from '../../common/mail/mailer.js';
import type { Env } from '../../config/env.js';
import { passwordResetTokens } from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import { UsersRepository } from '../users/users.repository.js';
import { CredentialsService } from './credentials.service.js';

const TTL_MS = 60 * 60 * 1000;
const sha256 = (s: string) => createHash('sha256').update(s).digest('hex');

const TEXT = {
  ar: (link: string) => `طلبت إعادة تعيين كلمة المرور. افتح الرابط خلال ساعة:\n${link}\nإن لم تطلب ذلك فتجاهل هذه الرسالة.`,
  en: (link: string) => `You asked to reset your password. Open this link within one hour:\n${link}\nIf you did not ask, ignore this message.`,
};
const SUBJECT = { ar: 'إعادة تعيين كلمة المرور', en: 'Reset your password' };

@Injectable()
export class PasswordResetService {
  private readonly logger = new Logger(PasswordResetService.name);

  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    @Inject(MAILER) private readonly mailer: Mailer,
    private readonly users: UsersRepository,
    private readonly tokens: TokenService,
    private readonly audit: AuditService,
    private readonly config: ConfigService<Env, true>,
    private readonly uow: UnitOfWork,
  ) {}

  /**
   * Always resolves the same way, whether the email exists or not, so it cannot be used to find accounts.
   * Only the SHA-256 of the token is stored; the token itself exists only in the email.
   */
  async request(email: string, ip?: string) {
    try {
      await this.requestUnsafe(email, ip);
    } catch (err) {
      this.logger.error('password reset request failed', err instanceof Error ? err.stack : err);
    }
  }

  private async requestUnsafe(email: string, ip?: string) {
    const user = await this.users.findByEmail(email);
    if (!user) return;

    const token = randomBytes(32).toString('base64url');
    // Swap the old link for the new one atomically: a failure must not leave the user with no valid link.
    await this.uow.run(async () => {
      await this.db.delete(passwordResetTokens).where(and(eq(passwordResetTokens.userId, user.id), isNull(passwordResetTokens.usedAt)));
      await this.db.insert(passwordResetTokens).values({ id: sha256(token), userId: user.id, expiresAt: new Date(Date.now() + TTL_MS) });
    });

    const lang = user.locale === 'en' ? 'en' : 'ar';
    const link = `${this.config.get('APP_URL', { infer: true })}/reset-password?token=${token}`;
    try {
      await this.mailer.send({ to: user.email, subject: SUBJECT[lang], text: TEXT[lang](link) });
    } catch (err) {
      // Same 204 as for an unknown email: a delivery error must not reveal that the account exists.
      this.logger.error(`could not send the reset email to a registered user (id ${user.id})`, err instanceof Error ? err.stack : err);
    }
    await this.audit.log({ actorId: user.id, action: 'auth.password.reset.requested', entity: 'user', entityId: user.id, ip });
  }

  /** One use only: the update that marks the token used is the check, so two parallel requests cannot both win. */
  async reset(token: string, newPassword: string, ip?: string) {
    // The token is spent, the password changed and the sessions ended together, or not at all: a failure midway must not burn the link.
    await this.uow.run(async () => {
      const [row] = await this.db
        .update(passwordResetTokens)
        .set({ usedAt: new Date() })
        .where(and(eq(passwordResetTokens.id, sha256(token)), isNull(passwordResetTokens.usedAt), gt(passwordResetTokens.expiresAt, new Date())))
        .returning({ userId: passwordResetTokens.userId });
      if (!row) throw new BadRequestException({ code: 'RESET_TOKEN_INVALID', message: 'The reset link is invalid or has expired' });

      // registerSuccess clears the failed-attempt counter and any lock: a reset is also how a locked-out user gets back in.
      await this.users.update(row.userId, { passwordHash: await CredentialsService.hash(newPassword) });
      await this.users.registerSuccess(row.userId);
      await this.tokens.revokeAll(row.userId);
      await this.audit.log({ actorId: row.userId, action: 'auth.password.reset', entity: 'user', entityId: row.userId, ip });
    });
  }
}
