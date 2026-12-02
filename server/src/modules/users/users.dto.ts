import { z } from 'zod';

import { PERMISSIONS, ROLES } from '../../common/permissions.js';

const role = z.enum(ROLES);
const locale = z.enum(['ar', 'en']);

export const createUserSchema = z.object({
  email: z.string().email().toLowerCase(),
  fullName: z.string().min(1).max(200),
  password: z.string().min(12).max(200),
  roles: z.array(role).min(1).default(['user']),
  locale: locale.default('ar'),
});
export type CreateUserDto = z.infer<typeof createUserSchema>;

export const updateUserSchema = z
  .object({
    fullName: z.string().min(1).max(200),
    locale,
    roles: z.array(role).min(1),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type UpdateUserDto = z.infer<typeof updateUserSchema>;


export const idParamSchema = z.string().uuid();

/** What the API returns: never the hash or the lockout counters. */
export const publicUserSchema = z.object({
  id: z.string(),
  email: z.string(),
  fullName: z.string(),
  roles: z.array(z.string()),
  /** Effective permissions: what the client uses to show or hide pages and actions. */
  permissions: z.array(z.string()),
  locale: z.string(),
  emailVerified: z.boolean(),
  disabled: z.boolean(),
  createdAt: z.iso.datetime(),
});
export type PublicUser = z.infer<typeof publicUserSchema>;

const permission = z.enum(PERMISSIONS);
export const privilegesSchema = z.object({
  grant: z.array(permission).default([]),
  deny: z.array(permission).default([]),
});
export type PrivilegesDto = z.infer<typeof privilegesSchema>;

export const privilegeViewSchema = z.object({
  roles: z.array(z.string()),
  rolePermissions: z.array(z.string()),
  grant: z.array(z.string()),
  deny: z.array(z.string()),
  effective: z.array(z.string()),
});
