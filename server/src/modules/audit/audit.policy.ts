import { Policy, type PolicyBefore } from '@nestjs/authorization';
import { can } from '../../common/permissions.js';
import type { User } from '../../db/schema.js';

@Policy()
export class AuditPolicy implements PolicyBefore<User> {
  before(user: User | null) {
    if (user?.roles.includes('superadmin')) return true;
  }

  view(user: User | null) {
    return can(user, 'audit.view');
  }

  export(user: User | null) {
    return can(user, 'audit.export');
  }
}
