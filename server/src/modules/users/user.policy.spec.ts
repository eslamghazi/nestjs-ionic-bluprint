import { describe, expect, it } from 'vitest';
import { can, effectivePermissions, type Permission } from '../../common/permissions.js';
import type { User } from '../../db/schema.js';
import { UserPolicy } from './user.policy.js';

const user = (id: string, roles: string[], privileges: { grant: Permission[]; deny: Permission[] } = { grant: [], deny: [] }) =>
  ({ id, roles, privileges }) as User;
const policy = new UserPolicy();

describe('UserPolicy', () => {
  const member = user('m1', ['user']);
  const other = user('m2', ['user']);
  const admin = user('a1', ['admin']);
  const support = user('s1', ['support']);
  const root = user('r1', ['superadmin']);

  it('lets a user see and edit only themselves', () => {
    expect(policy.view(member, member)).toBe(true);
    expect(policy.view(member, other)).toBe(false);
    expect(policy.update(member, other)).toBe(false);
  });

  it('lets an admin manage others but not disable them; support can', () => {
    expect(policy.create(admin)).toBe(true);
    expect(policy.update(admin, member)).toBe(true);
    expect(policy.disable(admin, member)).toBe(false);
    expect(policy.disable(support, member)).toBe(true);
  });

  it('lets only superadmin through before()', () => {
    expect(policy.before(root)).toBe(true);
    expect(policy.before(support)).toBeUndefined();
    expect(policy.before(null)).toBeUndefined();
  });

  it('denies guests everything', () => {
    expect(policy.view(null, member)).toBe(false);
    expect(policy.create(null)).toBe(false);
  });
});

describe('privilege overrides', () => {
  it('grant adds beyond the role, deny removes from it, deny wins', () => {
    const u = user('u', ['user'], { grant: ['page.reports', 'users.list'], deny: ['page.dashboard', 'users.list'] });
    expect(can(u, 'page.reports')).toBe(true);
    expect(can(u, 'page.dashboard')).toBe(false);
    expect(can(u, 'users.list')).toBe(false);
  });

  it('superadmin has every permission', () => {
    expect(effectivePermissions(user('r', ['superadmin'])).length).toBeGreaterThan(10);
  });
});
