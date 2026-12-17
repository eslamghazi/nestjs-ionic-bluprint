import { UnitOfWork } from '../../common/unit-of-work.js';
import { BadRequestException, Inject, Injectable } from '@nestjs/common';
import { CACHE_MANAGER, type Cache } from '@nestjs/cache-manager';
import { InjectDrizzle } from '@nestjs/drizzle';
import { eq, inArray } from 'drizzle-orm';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { changes } from '../../common/audit-diff.js';
import { can } from '../../common/permissions.js';
import { settings, type User } from '../../db/schema.js';
import { AuditService } from '../audit/audit.service.js';
import { SETTINGS, SETTING_KEYS, type SettingKey } from './settings.registry.js';

const cacheKey = (k: string) => `setting:${k}`;

@Injectable()
export class SettingsService {
  constructor(
    @InjectDrizzle() private readonly db: NodePgDatabase,
    @Inject(CACHE_MANAGER) private readonly cache: Cache,
    private readonly audit: AuditService,
    private readonly uow: UnitOfWork,
  ) {}

  /** The stored value, or the declared default. Cached; `set` evicts. For server code that needs a setting. */
  async get(key: SettingKey): Promise<unknown> {
    const hit = await this.cache.get<{ v: unknown }>(cacheKey(key));
    if (hit) return hit.v;
    const [row] = await this.db.select().from(settings).where(eq(settings.key, key)).limit(1);
    const value = row ? row.value : SETTINGS[key].default;
    await this.cache.set(cacheKey(key), { v: value });
    return value;
  }

  /** Public settings for everyone; with `settings.manage`, every setting. Missing rows read as defaults. */
  async all(actor: User | null): Promise<Record<string, unknown>> {
    const everything = !!actor && (actor.roles.includes('superadmin') || can(actor, 'settings.manage'));
    const keys = SETTING_KEYS.filter((k) => everything || SETTINGS[k].public);
    const rows = await this.db.select().from(settings).where(inArray(settings.key, keys));
    const stored = new Map(rows.map((r) => [r.key, r.value]));
    return Object.fromEntries(keys.map((k) => [k, stored.has(k) ? stored.get(k) : SETTINGS[k].default]));
  }

  async set(actor: User, key: SettingKey, raw: unknown) {
    const parsed = SETTINGS[key].schema.safeParse(raw);
    if (!parsed.success) {
      throw new BadRequestException(parsed.error.issues.map((i) => ({ field: i.path.join('.') || 'value', message: i.message })));
    }
    const previous = await this.get(key);
    await this.uow.run(async () => {
      await this.db
        .insert(settings)
        .values({ key, value: parsed.data, updatedBy: actor.id })
        .onConflictDoUpdate({ target: settings.key, set: { value: parsed.data, updatedBy: actor.id, updatedAt: new Date() } });
      await this.audit.log({ actorId: actor.id, action: 'setting.changed', entity: 'setting', entityId: key, entityLabel: key, ...changes({ value: previous }, { value: parsed.data }) });
    });
    await this.cache.del(cacheKey(key)); // after the commit, so nobody re-caches the old value in between
    return parsed.data;
  }
}
