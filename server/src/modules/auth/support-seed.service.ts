import { Injectable, Logger, type OnApplicationBootstrap } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { randomBytes } from 'node:crypto';
import type { Env } from '../../config/env.js';
import { UsersRepository } from '../users/users.repository.js';
import { CredentialsService } from './credentials.service.js';

/**
 * The one support account. Its email comes from SUPPORT_EMAIL; its password is generated the first
 * time the app boots with no such user, printed once, and never again. `npm run support:reset` makes a new one.
 */
@Injectable()
export class SupportSeedService implements OnApplicationBootstrap {
  private readonly logger = new Logger('Support');
  private readonly email?: string;
  private readonly name: string;

  constructor(
    config: ConfigService<Env, true>,
    private readonly users: UsersRepository,
  ) {
    this.email = config.get('SUPPORT_EMAIL', { infer: true })?.toLowerCase();
    this.name = config.get('SUPPORT_NAME', { infer: true });
  }

  async onApplicationBootstrap() {
    if (!this.email || (await this.users.findAnyByEmail(this.email))) return;
    try {
      const password = randomBytes(18).toString('base64url');
      await this.users.create({
        email: this.email,
        fullName: this.name,
        roles: ['support'],
        emailVerified: true,
        passwordHash: await CredentialsService.hash(password),
      });
      // The only time this password exists in plain text. Another instance racing us hits the unique email and stays silent.
      this.logger.warn(`Support account created: ${this.email}  password: ${password}  (shown once; reset with "npm run support:reset")`);
    } catch (err) {
      if (!(await this.users.findAnyByEmail(this.email))) throw err;
    }
  }
}
