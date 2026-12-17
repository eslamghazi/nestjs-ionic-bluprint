import { UnitOfWork } from '../../common/unit-of-work.js';
import { BadRequestException, ConflictException, ForbiddenException, Injectable, NotFoundException } from '@nestjs/common';
import { AuthorizationService } from '@nestjs/authorization';
import { can, effectivePermissions, rankOf, rolePermissions, RANK, type Permission, type Role } from '../../common/permissions.js';
import type { User } from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import { CredentialsService } from '../auth/credentials.service.js';
import type { Readable } from 'node:stream';
import { changes, snapshot } from '../../common/audit-diff.js';
import { exportStream } from '../../common/crud/export-file.js';
import type { ExportColumn, ExportQuery } from '../../common/crud/export.js';
import type { ListQuery } from '../../common/crud/paginate.js';
import type { CreateUserDto, PrivilegesDto, PublicUser, UpdateUserDto } from './users.dto.js';
import { SettingsService } from '../settings/settings.service.js';
import { UserPolicy } from './user.policy.js';
import { UsersRepository } from './users.repository.js';

const EXPORT_COLUMNS: ExportColumn[] = [
  { key: 'email', header: { ar: 'البريد الإلكتروني', en: 'Email' }, width: 32 },
  { key: 'fullName', header: { ar: 'الاسم', en: 'Name' }, width: 28 },
  { key: 'roles', header: { ar: 'الأدوار', en: 'Roles' }, format: (r) => (r.roles as string[]).join(', ') },
  { key: 'locale', header: { ar: 'اللغة', en: 'Language' }, width: 10 },
  { key: 'createdAt', header: { ar: 'تاريخ الإنشاء', en: 'Created' }, format: (r) => (r.createdAt as Date).toISOString().slice(0, 10), width: 14 },
];

export const toPublic = (u: User): PublicUser => ({
  id: u.id,
  email: u.email,
  fullName: u.fullName,
  roles: u.roles,
  permissions: effectivePermissions(u),
  locale: u.locale,
  emailVerified: u.emailVerified,
  disabled: u.disabledAt !== null,
  createdAt: u.createdAt.toISOString(),
});

const isSuper = (u: User) => u.roles.includes('superadmin');

/** Superadmin edits anyone; everyone else only users strictly below their own rank. */
function assertOutranks(actor: User, target: User) {
  if (!isSuper(actor) && rankOf(actor) <= rankOf(target)) throw new ForbiddenException('You cannot manage a user of equal or higher rank');
}

/** Assigning roles needs users.roles, and never above your own rank (superadmin only by a superadmin). */
function assertMayAssign(actor: User, roles: readonly string[]) {
  if (!can(actor, 'users.roles')) throw new ForbiddenException('You cannot assign roles');
  for (const r of roles) {
    if (r === 'support') throw new ForbiddenException('The support account is managed through the environment');
    if (r === 'superadmin' ? !isSuper(actor) : RANK[r as Role] > rankOf(actor)) throw new ForbiddenException(`You cannot assign the ${r} role`);
  }
}

@Injectable()
export class UsersService {
  constructor(
    private readonly repo: UsersRepository,
    private readonly authz: AuthorizationService,
    private readonly audit: AuditService,
    private readonly settings: SettingsService,
    private readonly uow: UnitOfWork,
  ) {}

  async list(query: ListQuery) {
    const page = await this.repo.page(query);
    return { ...page, items: page.items.map(toPublic) };
  }

  /** The current view (same search/sort/filters as the list, no paging) as a file stream. Audited. */
  async exportFile(actor: User, q: ExportQuery): Promise<Readable> {
    return exportStream(
      q,
      (cap) => this.repo.export(q, q.ids, cap),
      { title: { ar: 'المستخدمون', en: 'Users' }, columns: EXPORT_COLUMNS, printedBy: actor.fullName, footer: (await this.settings.get('general.footer')) as { ar: string; en: string } },
      (n) => this.audit.log({ actorId: actor.id, action: 'user.exported', entity: 'user', payload: { format: q.format, search: q.search, filters: q.filters, ids: q.ids, rows: n } }),
    );
  }

  async get(actor: User, id: string) {
    const target = await this.mustFind(id);
    await this.authz.authorize(UserPolicy, 'view', actor, target);
    return toPublic(target);
  }

  async create(actor: User, dto: CreateUserDto) {
    // Anyone with users.create may add plain users; any other role is a role assignment.
    if (dto.roles.some((r) => r !== 'user')) assertMayAssign(actor, dto.roles);
    if (await this.repo.findByEmail(dto.email)) throw new ConflictException('Email already in use');

    const passwordHash = await CredentialsService.hash(dto.password);
    const user = await this.uow.run(async () => {
      const created = await this.repo.create({ email: dto.email, fullName: dto.fullName, roles: dto.roles, locale: dto.locale, passwordHash });
      await this.audit.log({ actorId: actor.id, action: 'user.created', entity: 'user', entityId: created.id, entityLabel: created.email, before: null, after: snapshot(created) });
      return created;
    });
    return toPublic(user);
  }

  async update(actor: User, id: string, dto: UpdateUserDto) {
    const target = await this.mustFind(id);
    await this.authz.authorize(UserPolicy, 'update', actor, target);
    if (actor.id !== id) assertOutranks(actor, target);
    if (dto.roles) {
      if (actor.id === id) throw new ForbiddenException('You cannot change your own roles');
      assertMayAssign(actor, dto.roles);
    }

    const updated = await this.uow.run(async () => {
      const row = await this.repo.update(id, dto);
      await this.audit.log({ actorId: actor.id, action: 'user.updated', entity: 'user', entityId: id, entityLabel: target.email, ...changes(target, row!) });
      return row!;
    });
    return toPublic(updated);
  }

  async setDisabled(actor: User, id: string, disabled: boolean) {
    if (disabled && actor.id === id) throw new BadRequestException('You cannot disable your own account');
    const target = await this.mustFind(id);
    await this.authz.authorize(UserPolicy, 'disable', actor, target);
    assertOutranks(actor, target);

    const updated = await this.uow.run(async () => {
      const row = await this.repo.update(id, { disabledAt: disabled ? new Date() : null });
      await this.audit.log({ actorId: actor.id, action: disabled ? 'user.disabled' : 'user.enabled', entity: 'user', entityId: id, entityLabel: target.email, ...changes({ disabledAt: target.disabledAt }, { disabledAt: row!.disabledAt }) });
      return row!;
    });
    return toPublic(updated);
  }

  async getPrivileges(actor: User, id: string) {
    const target = await this.mustFind(id);
    if (actor.id !== id && !can(actor, 'privileges.manage')) throw new ForbiddenException('You cannot view privileges');
    return this.privilegeView(target);
  }

  /** Replaces the user's overrides. The actor can only hand out what the actor holds. */
  async setPrivileges(actor: User, id: string, dto: PrivilegesDto) {
    if (!can(actor, 'privileges.manage')) throw new ForbiddenException('You cannot manage privileges');
    if (actor.id === id) throw new ForbiddenException('You cannot change your own privileges');
    const target = await this.mustFind(id);
    assertOutranks(actor, target);

    const mine = new Set(effectivePermissions(actor));
    const missing = dto.grant.filter((p) => !mine.has(p));
    if (missing.length) throw new ForbiddenException(`You cannot grant what you do not have: ${missing.join(', ')}`);
    if (dto.grant.some((p) => dto.deny.includes(p))) throw new BadRequestException('A permission cannot be both granted and denied');

    // Overrides that merely repeat the role's defaults are noise: store only the difference.
    const base = rolePermissions(target.roles);
    const privileges = {
      grant: [...new Set(dto.grant)].filter((p) => !base.has(p)),
      deny: [...new Set(dto.deny)].filter((p) => base.has(p)),
    };
    const updated = await this.uow.run(async () => {
      const row = await this.repo.update(id, { privileges });
      await this.audit.log({ actorId: actor.id, action: 'user.privileges.changed', entity: 'user', entityId: id, entityLabel: target.email, ...changes({ privileges: target.privileges }, { privileges }) });
      return row!;
    });
    return this.privilegeView(updated);
  }

  private privilegeView(u: User) {
    return {
      roles: u.roles,
      rolePermissions: [...rolePermissions(u.roles)] as Permission[],
      grant: u.privileges.grant,
      deny: u.privileges.deny,
      effective: effectivePermissions(u),
    };
  }

  private async mustFind(id: string) {
    const user = await this.repo.findAnyById(id);
    if (!user) throw new NotFoundException('User not found');
    return user;
  }
}
