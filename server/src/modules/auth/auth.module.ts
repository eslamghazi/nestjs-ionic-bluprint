import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { CredentialsService } from './credentials.service.js';
import { DrizzleRefreshTokenStore } from './drizzle-refresh-token.store.js';
import { JwtAuth } from './jwt-auth.provider.js';
import { DrizzleMfaStore } from './mfa.store.js';
import { MfaController } from './mfa.controller.js';
import { PasswordResetService } from './password-reset.service.js';
import { SupportSeedService } from './support-seed.service.js';
import { TokensController } from './tokens.controller.js';

@Module({
  imports: [UsersModule],
  controllers: [TokensController, MfaController],
  providers: [CredentialsService, JwtAuth, DrizzleRefreshTokenStore, DrizzleMfaStore, SupportSeedService, PasswordResetService],
  exports: [CredentialsService],
})
export class AuthModule {}
