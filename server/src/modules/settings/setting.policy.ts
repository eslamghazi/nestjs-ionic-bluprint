import { Policy, type PolicyBefore } from '@nestjs/authorization';
import { can } from '../../common/permissions.js';
import type { User } from '../../db/schema.js';

@Policy()
export class SettingPolicy implements PolicyBefore<User> {
  before(user: User | null) {
    if (user?.roles.includes('superadmin')) return true;
  }

  manage(user: User | null) {
    return can(user, 'settings.manage');
  }
}
