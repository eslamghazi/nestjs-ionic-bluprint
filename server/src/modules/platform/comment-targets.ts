import { ForbiddenException } from '@nestjs/common';
import { can, type Permission } from '../../common/permissions.js';
import type { User } from '../../db/schema.js';

export interface CommentTarget {
  /** Permission needed to read comments/attachments of this entity. Omit = any signed-in user. */
  read?: Permission;
  /** Permission needed to add them. Omit = any signed-in user. */
  write?: Permission;
  /** Per-record rule (an order's owner, a project's members). Runs after the permission check. */
  check?: (user: User, entityId: string, mode: 'read' | 'write') => boolean | Promise<boolean>;
}

const targets = new Map<string, CommentTarget>();

/**
 * Comments and attachments only work on entities registered here: an unknown name is refused, so nobody can
 * hang data on records they could not see. Call it from the module that owns the entity:
 *   registerCommentTarget('orders', { read: 'orders.list', write: 'orders.update' });
 */
export const registerCommentTarget = (entity: string, rule: CommentTarget = {}) => void targets.set(entity, rule);

export async function assertTarget(user: User, entity: string, entityId: string, mode: 'read' | 'write') {
  const t = targets.get(entity);
  const needed = mode === 'read' ? t?.read : t?.write;
  if (!t || (needed && !can(user, needed)) || (t.check && !(await t.check(user, entityId, mode)))) throw new ForbiddenException('You cannot use comments on this record');
}
