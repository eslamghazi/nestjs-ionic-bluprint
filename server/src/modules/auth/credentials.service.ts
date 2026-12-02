import { Injectable } from '@nestjs/common';
import bcrypt from 'bcrypt';
import type { User } from '../../db/schema.js';
import { UsersRepository } from '../users/users.repository.js';

const ROUNDS = 12;
/** Compared against when the email is unknown, so timing does not leak existence. */
const DUMMY_HASH = '$2b$12$C6UzMDM.H6dfI/f/IKcEe.FhqK0GRjKqhJMRKmpNKXCQ3e8pCwPyK';

export type VerifyResult =
  | { ok: true; user: User }
  | { ok: false; reason: 'unknown' | 'bad_password' | 'locked'; userId?: string };

@Injectable()
export class CredentialsService {
  constructor(private readonly usersRepository: UsersRepository) {}

  static hash(plain: string): Promise<string> {
    return bcrypt.hash(plain, ROUNDS);
  }

  /**
   * Always runs one bcrypt compare. A locked account answers exactly like a wrong password
   * (the caller maps every failure to the same 401), so lockout does not reveal which emails exist;
   * `reason` is for the audit log only.
   */
  async verify(email: string, password: string): Promise<VerifyResult> {
    const user = await this.usersRepository.findByEmail(email);
    const matches = await bcrypt.compare(password, user?.passwordHash ?? DUMMY_HASH);

    if (!user) return { ok: false, reason: 'unknown' };
    if (user.lockedUntil && user.lockedUntil > new Date()) return { ok: false, reason: 'locked', userId: user.id };
    if (!matches) {
      await this.usersRepository.registerFailure(user.id);
      return { ok: false, reason: 'bad_password', userId: user.id };
    }

    await this.usersRepository.registerSuccess(user.id);
    return { ok: true, user };
  }
}
