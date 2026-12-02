import { Policy, type PolicyBefore } from '@nestjs/authorization';
import type { FileRecord, User } from '../../db/schema.js';
import { can } from '../../common/permissions.js';

@Policy()
export class FilePolicy implements PolicyBefore<User> {
  before(user: User | null) {
    if (user?.roles.includes('superadmin')) return true;
  }

  /** Owner, or anyone with files.viewAny. */
  view(user: User | null, file: FileRecord) {
    return !!user && (user.id === file.ownerId || can(user, 'files.viewAny'));
  }

  delete(user: User | null, file: FileRecord) {
    return !!user && user.id === file.ownerId;
  }
}
