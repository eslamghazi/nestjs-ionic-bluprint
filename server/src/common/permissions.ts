/**
 * One place that says who may do what.
 *
 * Roles give a default set of permissions; a user can then be given extra permissions (`grant`)
 * or lose some (`deny`) by someone with `privileges.manage`. Effective = (role ∪ grant) − deny.
 * Pages in the client are permissions too (`page.*`): hiding a menu item and guarding its API
 * use the same key.
 *
 * To add a permission: add it to PERMISSIONS and to the roles that should have it by default.
 */
export const PERMISSIONS = [
  'users.list',
  'users.create',
  'users.update',
  'users.export',
  'users.disable',
  'users.roles', // assign roles
  'privileges.manage', // grant/deny permissions on other users
  'files.viewAny', // see other people's files
  'settings.manage', // application settings
  'audit.view', // read the audit log
  'audit.export', // export the audit log
  'webhooks.manage', // outgoing webhooks and the job queue
  'comments.moderate', // delete other people's comments
  'page.dashboard',
  'page.users',
  'page.settings',
  'page.reports',
  'page.audit',
] as const;
export type Permission = (typeof PERMISSIONS)[number];

export const ROLES = ['superadmin', 'support', 'admin', 'user'] as const;
export type Role = (typeof ROLES)[number];

/** Higher outranks lower: nobody edits a user of equal or higher rank (superadmin excepted). */
export const RANK: Record<Role, number> = { superadmin: 4, support: 3, admin: 2, user: 1 };

const ADMIN: Permission[] = [
  'users.list',
  'users.create',
  'users.update',
  'users.export',
  'files.viewAny',
  'page.dashboard',
  'page.users',
];

export const ROLE_PERMISSIONS: Record<Role, readonly Permission[] | '*'> = {
  superadmin: '*',
  support: [...ADMIN, 'users.disable', 'users.roles', 'privileges.manage', 'settings.manage', 'page.settings', 'page.reports', 'audit.view', 'audit.export', 'page.audit', 'webhooks.manage', 'comments.moderate'],
  admin: ADMIN,
  user: ['page.dashboard'],
};

export interface PrivilegeOverrides {
  grant: Permission[];
  deny: Permission[];
}

interface Subject {
  roles: string[];
  privileges?: Partial<PrivilegeOverrides> | null;
}

const isRole = (r: string): r is Role => (ROLES as readonly string[]).includes(r);

export const rankOf = (u: Pick<Subject, 'roles'>) => Math.max(0, ...u.roles.filter(isRole).map((r) => RANK[r]));

export const rolePermissions = (roles: string[]): Set<Permission> => {
  const out = new Set<Permission>();
  for (const r of roles.filter(isRole)) {
    const p = ROLE_PERMISSIONS[r];
    for (const x of p === '*' ? PERMISSIONS : p) out.add(x);
  }
  return out;
};

export function effectivePermissions(u: Subject): Permission[] {
  const set = rolePermissions(u.roles);
  u.privileges?.grant?.forEach((p) => set.add(p));
  u.privileges?.deny?.forEach((p) => set.delete(p));
  return [...set];
}

export const can = (u: Subject | null | undefined, p: Permission) => !!u && effectivePermissions(u).includes(p);
