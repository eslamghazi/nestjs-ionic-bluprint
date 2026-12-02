import { Module } from '@nestjs/common';
import { UsersModule } from '../users/users.module.js';
import { CredentialsService } from './credentials.service.js';
import { DrizzleRefreshTokenStore } from './drizzle-refresh-token.store.js';
import { JwtAuth } from './jwt-auth.provider.js';
import { SupportSeedService } from './support-seed.service.js';
import { TokensController } from './tokens.controller.js';

@Module({
  imports: [UsersModule],
  controllers: [TokensController],
  providers: [CredentialsService, JwtAuth, DrizzleRefreshTokenStore, SupportSeedService],
  exports: [CredentialsService],
})
export class AuthModule {}
