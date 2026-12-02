import { Injectable } from '@nestjs/common';
import {
  AuthenticationRegistry,
  JwtBearerProvider,
  type JwtClaims,
} from '@nestjs/authentication';
import type { User } from '../../db/schema.js';
import { UsersRepository } from '../users/users.repository.js';

/**
 * Resolves the bearer token's `sub` to a live user row on every request, so a
 * disabled account stops working immediately instead of at token expiry.
 * Key, issuer and audience come from AuthenticationModule's `accessToken`.
 */
@Injectable()
export class JwtAuth extends JwtBearerProvider<User> {
  constructor(
    private readonly usersRepository: UsersRepository,
    registry: AuthenticationRegistry,
  ) {
    super({ realm: 'app' });
    registry.registerProvider(this, { order: 1 });
  }

  validate({ sub }: JwtClaims) {
    return sub ? this.usersRepository.findById(sub) : null;
  }
}
