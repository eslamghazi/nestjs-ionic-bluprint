// npm run make:module -- orders
// Creates a complete CRUD module (table, repository, service, policy, controller with list/search/sort/filter, export, trash/restore),
// adds the permissions and registers it. Then: `npm run db:generate`, review the SQL, `npm run db:migrate`.
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';

const name = process.argv[2];
if (!name || !/^[a-z][a-z0-9-]{1,40}$/.test(name)) {
  console.error('Usage: npm run make:module -- <plural-kebab-name>   e.g. orders, purchase-orders');
  process.exit(1);
}
const root = fileURLToPath(new URL('..', import.meta.url));
const src = (p) => join(root, 'src', p);
const dir = src(`modules/${name}`);
if (existsSync(dir)) {
  console.error(`modules/${name} already exists`);
  process.exit(1);
}

const Pascal = name.replace(/(^|-)(\w)/g, (_, __, c) => c.toUpperCase());
const camel = Pascal[0].toLowerCase() + Pascal.slice(1);
const table = name.replace(/-/g, '_');
const perm = (a) => `${name}.${a}`;

const edit = (file, fn) => {
  const s = readFileSync(file, 'utf8');
  const out = fn(s);
  if (out === s) throw new Error(`could not update ${file}`);
  writeFileSync(file, out);
};

// 1. schema
edit(src('db/schema.ts'), (s) =>
  s.replace(
    'export type User = typeof users.$inferSelect;',
    `export const ${camel} = pgTable('${table}', {
  id: uuid().primaryKey().defaultRandom(),
  name: text().notNull(),
  createdAt: timestamp('created_at', { withTimezone: true }).notNull().defaultNow(),
  /** Set = in the trash (soft delete); see BaseRepository. */
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

export type User = typeof users.$inferSelect;`,
  ),
);

// 2. permissions: defined once, given to admins by default (edit ROLE_PERMISSIONS to narrow)
const perms = ['list', 'create', 'update', 'delete', 'export'].map(perm);
edit(src('common/permissions.ts'), (s) =>
  s
    // PERMISSIONS (first occurrence of page.dashboard) and the ADMIN default list; files may use CRLF.
    .replace(/(\r?\n)  'page\.dashboard',(\r?\n)  'page\.users',/, (_, nl) => `${nl}${[...perms, `page.${name}`].map((p) => `  '${p}',`).join(nl)}${nl}  'page.dashboard',${nl}  'page.users',`)
    .replace(/const ADMIN: Permission\[\] = \[(\r?\n)/, (_, nl) => `const ADMIN: Permission[] = [${nl}${[...perms, `page.${name}`].map((p) => `  '${p}',`).join(nl)}${nl}`),
);

// 3. module files
mkdirSync(dir, { recursive: true });
const w = (f, body) => writeFileSync(join(dir, `${name}.${f}.ts`), body);

w('repository', `import { Injectable } from '@nestjs/common';
import { InjectDrizzle } from '@nestjs/drizzle';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import { BaseRepository } from '../../common/crud/base.repository.js';
import { ${camel} } from '../../db/schema.js';

@Injectable()
export class ${Pascal}Repository extends BaseRepository<typeof ${camel}> {
  constructor(@InjectDrizzle() db: NodePgDatabase) {
    super(db, ${camel});
  }
}
`);
w('service', `import { Injectable } from '@nestjs/common';
import { BaseService } from '../../common/crud/base.service.js';
import { ${camel} } from '../../db/schema.js';
import { ${Pascal}Repository } from './${name}.repository.js';

@Injectable()
export class ${Pascal}Service extends BaseService<typeof ${camel}, ${Pascal}Repository> {
  constructor(repo: ${Pascal}Repository) {
    super(repo, '${Pascal}');
  }
}
`);
w('policy', `import { Policy, type PolicyBefore } from '@nestjs/authorization';
import { can } from '../../common/permissions.js';
import type { User } from '../../db/schema.js';

@Policy()
export class ${Pascal}Policy implements PolicyBefore<User> {
  before(user: User | null) {
    if (user?.roles.includes('superadmin')) return true;
  }
  list = (user: User | null) => can(user, '${perm('list')}');
  create = (user: User | null) => can(user, '${perm('create')}');
  export = (user: User | null) => can(user, '${perm('export')}');
  view = (user: User | null) => can(user, '${perm('list')}');
  update = (user: User | null) => can(user, '${perm('update')}');
  delete = (user: User | null) => can(user, '${perm('delete')}');
}
`);
w('controller', `import { Controller } from '@nestjs/common';
import { z } from 'zod';
import { createCrudController } from '../../common/crud/crud.controller.js';
import { ${Pascal}Policy } from './${name}.policy.js';
import { ${Pascal}Service } from './${name}.service.js';

// The fields of one record. Add a field here, in the schema table and in \`columns\`/\`list\` below.
const createSchema = z.object({ name: z.string().trim().min(1).max(200) });
const record = z.object({ id: z.string(), name: z.string(), createdAt: z.coerce.date().transform((d) => d.toISOString()) });

@Controller('${name}')
export class ${Pascal}Controller extends createCrudController({
  route: '${name}',
  policy: ${Pascal}Policy,
  softDelete: true, // delete = move to trash; GET trash, POST :id/restore, DELETE :id/purge
  createSchema,
  updateSchema: createSchema.partial(),
  responseSchema: record,
  list: { searchable: ['name'], sortable: ['name', 'createdAt'], filterable: ['name'], defaultSort: { field: 'createdAt', dir: 'desc' } } as never,
  export: { title: { ar: '${name}', en: '${name}' }, columns: [{ key: 'name', header: { ar: 'الاسم', en: 'Name' } }] },
  // import: { id: '${name}', version: 1, title: {...}, uniqueBy: 'name', fields: [...] }  // turns on the Excel template + import (+ ?dryRun=1)
}) {
  constructor(readonly service: ${Pascal}Service) {
    super();
  }
}
`);
w('module', `import { Module } from '@nestjs/common';
import { ${Pascal}Controller } from './${name}.controller.js';
import { ${Pascal}Policy } from './${name}.policy.js';
import { ${Pascal}Repository } from './${name}.repository.js';
import { ${Pascal}Service } from './${name}.service.js';

@Module({ controllers: [${Pascal}Controller], providers: [${Pascal}Service, ${Pascal}Repository, ${Pascal}Policy] })
export class ${Pascal}Module {}
`);

// 4. register
edit(src('app.module.ts'), (s) =>
  s
    .replace('import { SettingsModule }', (m) => `import { ${Pascal}Module } from './modules/${name}/${name}.module.js';\n${m}`)
    .replace(/(\r?\n)    NotificationsModule,/, (m, nl) => `${m}${nl}    ${Pascal}Module,`),
);

console.log(`created modules/${name} and registered it.\nNext: npm run db:generate  (review drizzle/*/migration.sql)  then  npm run db:migrate\nPermissions ${perms.join(', ')} are given to admins; edit ROLE_PERMISSIONS in src/common/permissions.ts to narrow.`);
