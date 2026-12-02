import { Policy, type PolicyBefore } from '@nestjs/authorization';
import { can } from '../../common/permissions.js';
import type { User } from '../../db/schema.js';

@Policy()
export class UserPolicy implements PolicyBefore<User> {
  /** Superadmins pass every ability, including ones added later. */
  before(user: User | null) {
    if (user?.roles.includes('superadmin')) return true;
  }

  /** Anyone may read their own record; others need users.list. */
  view(user: User | null, target: User) {
    return user?.id === target.id || can(user, 'users.list');
  }

  list(user: User | null) {
    return can(user, 'users.list');
  }

  export(user: User | null) {
    return can(user, 'users.export');
  }

  create(user: User | null) {
    return can(user, 'users.create');
  }

  update(user: User | null, target: User) {
    return user?.id === target.id || can(user, 'users.update');
  }

  disable(user: User | null, _target: User) {
    return can(user, 'users.disable');
  }
}
