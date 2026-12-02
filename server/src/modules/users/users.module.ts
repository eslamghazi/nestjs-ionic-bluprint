import { Module } from '@nestjs/common';
import { UsersController } from './users.controller.js';
import { UsersRepository } from './users.repository.js';
import { UsersService } from './users.service.js';
import { UserPolicy } from './user.policy.js';

@Module({
  controllers: [UsersController],
  providers: [UsersRepository, UsersService, UserPolicy],
  exports: [UsersRepository],
})
export class UsersModule {}
