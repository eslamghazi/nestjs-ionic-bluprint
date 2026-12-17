import { Controller, Injectable, Module } from '@nestjs/common';
import { TokenService } from '@nestjs/authentication';
import { Policy, type PolicyBefore } from '@nestjs/authorization';
import { getDrizzleToken, InjectDrizzle } from '@nestjs/drizzle';
import { NodeAdapter, type NestNodeApplication } from '@nestjs/platform-node';
import { Test } from '@nestjs/testing';
import { pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';
import type { NodePgDatabase } from 'drizzle-orm/node-postgres';
import ExcelJS from 'exceljs';
import { deflateRawSync } from 'node:zlib';
import { IMPORT_FILE_MAX_BYTES } from '../src/common/crud/import.js';
import request from 'supertest';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { z } from 'zod';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BaseRepository } from '../src/common/crud/base.repository.js';
import { BaseService } from '../src/common/crud/base.service.js';
import { createCrudController } from '../src/common/crud/crud.controller.js';
import { can } from '../src/common/permissions.js';
import type { User } from '../src/db/schema.js';
import { configureApp } from '../src/setup.js';
import { startPg } from './pg.js';

// A tiny test-only resource that exercises createCrudController end to end.
const widgets = pgTable('widgets', {
  id: uuid('id').primaryKey().defaultRandom(),
  name: text('name').notNull(),
  ownerId: uuid('owner_id'),
  deletedAt: timestamp('deleted_at', { withTimezone: true }),
});

@Policy()
class WidgetPolicy implements PolicyBefore<User> {
  before(user: User | null) {
    if (user?.roles.includes('superadmin')) return true;
  }
  list(user: User | null) {
    return can(user, 'users.list');
  }
  create(user: User | null) {
    return can(user, 'users.create');
  }
  export(user: User | null) {
    return can(user, 'users.list');
  }
  view(user: User | null, w: { ownerId: string | null }) {
    return !!user && (user.id === w.ownerId || can(user, 'users.list'));
  }
  update(user: User | null, w: { ownerId: string | null }) {
    return !!user && user.id === w.ownerId;
  }
  delete(user: User | null, w: { ownerId: string | null }) {
    return !!user && user.id === w.ownerId;
  }
}

@Injectable()
class WidgetsRepository extends BaseRepository<typeof widgets> {
  constructor(@InjectDrizzle() db: NodePgDatabase) {
    super(db, widgets);
  }
}

@Injectable()
class WidgetsService extends BaseService<typeof widgets> {
  constructor(repo: WidgetsRepository) {
    super(repo, 'Widget');
  }
}

const createSchema = z.object({ name: z.string().min(2), ownerId: z.string().uuid().optional() });

@Controller('widgets')
class WidgetsController extends createCrudController({
  route: 'widgets',
  policy: WidgetPolicy,
  createSchema,
  softDelete: true,
  updateSchema: createSchema.partial(),
  responseSchema: z.object({ id: z.string(), name: z.string(), ownerId: z.string().nullable() }),
  import: { id: 'widgets', version: 1, title: { ar: 'عناصر', en: 'Widgets' }, uniqueBy: 'name', fields: [{ key: 'name', header: { ar: 'الاسم', en: 'Name' }, required: true }] },
  export: { title: { ar: 'عناصر', en: 'Widgets' }, columns: [{ key: 'name', header: { ar: 'الاسم', en: 'Name' } }] },
  list: { searchable: ['name'], sortable: ['name'], filterable: ['name'], defaultSort: { field: 'name', dir: 'asc' } } as never,
}) {
  constructor(readonly service: WidgetsService) {
    super();
  }
}

@Module({ controllers: [WidgetsController], providers: [WidgetsService, WidgetsRepository, WidgetPolicy] })
class WidgetsModule {}

describe('createCrudController + /bulk', () => {
  let pg: Awaited<ReturnType<typeof startPg>>;
  let app: NestNodeApplication;
  let http: ReturnType<typeof request>;
  const auth: Record<string, string> = {};
  const ids: Record<string, string> = {};

  const seed = async (key: string, roles: string[], tokens: TokenService) => {
    const { rows } = await pg.db.query<{ id: string }>(
      `insert into users (email, password_hash, full_name, roles) values ($1, 'x', $1, $2::jsonb) returning id`,
      [`${key}@crud.io`, JSON.stringify(roles)],
    );
    ids[key] = rows[0].id;
    auth[key] = `Bearer ${(await tokens.issue(ids[key])).accessToken}`;
  };

  beforeAll(async () => {
    pg = await startPg(5603);
    await pg.db.exec('create table widgets (id uuid primary key default gen_random_uuid(), name text not null, owner_id uuid, deleted_at timestamptz)');
    Object.assign(process.env, {
      NODE_ENV: 'test',
      DATABASE_URL: pg.url,
      JWT_SECRET: 'e2e-secret-e2e-secret-e2e-secret-0123',
      SUPPORT_EMAIL: 'support-crud@test.io',
      STORAGE_ROOT: mkdtempSync(join(tmpdir(), 'crud-storage-')),
    });
    const { AppModule } = await import('../src/app.module.js');
    const mod = await Test.createTestingModule({ imports: [AppModule, WidgetsModule] }).compile();
    app = mod.createNestApplication<NestNodeApplication>(new NodeAdapter());
    configureApp(app);
    await app.init();
    http = request(app.getHttpServer());
    const tokens = app.get(TokenService, { strict: false });
    await seed('admin', ['admin'], tokens);
    await seed('owner', ['user'], tokens);
    await seed('other', ['user'], tokens);
  }, 120_000);

  afterAll(async () => {
    await app?.close();
    await pg?.stop();
  });

  it('lists with paging, search and sort through the controller, and guards the list', async () => {
    await http.get('/api/widgets').set('Authorization', auth.owner).expect(403);
    for (const name of ['delta', 'alpha', 'charlie', 'bravo', 'alpine']) {
      await http.post('/api/widgets').set('Authorization', auth.admin).send({ name, ownerId: ids.owner }).expect(201);
    }
    const page = await http.get('/api/widgets?pageSize=2&sort=name:desc').set('Authorization', auth.admin).expect(200);
    expect(page.body.data).toMatchObject({ total: 5, pageSize: 2, pageCount: 3 });
    expect(page.body.data.items.map((w: { name: string }) => w.name)).toEqual(['delta', 'charlie']);
    const found = await http.get('/api/widgets?search=alp').set('Authorization', auth.admin).expect(200);
    expect(found.body.data.items.map((w: { name: string }) => w.name)).toEqual(['alpha', 'alpine']);
  });

  it('unit of work: commits everything or nothing, joins nested runs, and rolls the audit row back with the action', async () => {
    const { UnitOfWork } = await import('../src/common/unit-of-work.js');
    const { AuditService } = await import('../src/modules/audit/audit.service.js');
    const uow = app.get(UnitOfWork, { strict: false });
    const audit = app.get(AuditService, { strict: false });
    const db = app.get(getDrizzleToken(), { strict: false }) as NodePgDatabase;
    const count = async (name: string) => (await pg.db.query('select 1 from widgets where name = $1', [name])).rows.length;
    const audited = async (action: string) => (await pg.db.query('select 1 from audit_log where action = $1', [action])).rows.length;

    await expect(
      uow.run(async () => {
        await db.insert(widgets).values({ name: 'uow-rolled-back' });
        await audit.log({ action: 'uow.rolled_back', entity: 'widget' });
        throw new Error('boom');
      }),
    ).rejects.toThrow('boom');
    expect(await count('uow-rolled-back')).toBe(0);
    expect(await audited('uow.rolled_back')).toBe(0);

    await uow.run(async () => {
      await db.insert(widgets).values({ name: 'uow-kept' });
      await uow.run(async () => audit.log({ action: 'uow.kept', entity: 'widget' })); // nested: same transaction
    });
    expect(await count('uow-kept')).toBe(1);
    expect(await audited('uow.kept')).toBe(1);

    // afterCommit: skipped on rollback, run once on commit.
    const { afterCommit } = await import('../src/common/unit-of-work.js');
    const ran: string[] = [];
    await uow.run(async () => { await afterCommit(() => ran.push('rolled-back')); throw new Error('x'); }).catch(() => undefined);
    expect(ran).toEqual([]);
    await uow.run(async () => { await afterCommit(() => ran.push('committed')); expect(ran).toEqual([]); });
    expect(ran).toEqual(['committed']);
  });

  it('checks view/update/delete against the loaded record', async () => {
    const created = await http.post('/api/widgets').set('Authorization', auth.admin).send({ name: 'mine', ownerId: ids.owner }).expect(201);
    const id = created.body.data.id;
    await http.get(`/api/widgets/${id}`).set('Authorization', auth.other).expect(403);
    await http.get(`/api/widgets/${id}`).set('Authorization', auth.owner).expect(200);
    await http.patch(`/api/widgets/${id}`).set('Authorization', auth.other).send({ name: 'hijack' }).expect(403);
    await http.patch(`/api/widgets/${id}`).set('Authorization', auth.owner).send({ name: 'renamed' }).expect(200);
    await http.delete(`/api/widgets/${id}`).set('Authorization', auth.other).expect(403);
    await http.delete(`/api/widgets/${id}`).set('Authorization', auth.owner).expect(204);
    await http.get(`/api/widgets/${id}`).set('Authorization', auth.admin).expect(404);

    // Every write through the generic controller is audited, with before/after and a readable record name.
    const { rows } = await pg.db.query<{ action: string; entity_label: string; before: Record<string, string> | null; after: Record<string, string> | null }>(
      "select action, entity_label, before, after from audit_log where entity = 'widgets' and entity_id = $1 order by at, action desc",
      [id],
    );
    expect(rows.map((r) => r.action).sort()).toEqual(['widgets.created', 'widgets.deleted', 'widgets.updated']);
    const updated = rows.find((r) => r.action === 'widgets.updated')!;
    expect(updated).toMatchObject({ entity_label: 'renamed', before: { name: 'mine' }, after: { name: 'renamed' } });
    expect(rows.find((r) => r.action === 'widgets.deleted')!.after).toBeNull();
  });

  it('bulk is all-or-nothing, reports every bad row, and caps at 1000', async () => {
    const before = (await http.get('/api/widgets').set('Authorization', auth.admin)).body.data.total;
    const bad = await http
      .post('/api/widgets/bulk')
      .set('Authorization', auth.admin)
      .send({ items: [{ name: 'fine-one' }, { name: 'x' }, { name: 'fine-two' }, {}] })
      .expect(400);
    const rows = (bad.body.error.details as { row: number; field: string }[]).map((d) => `${d.row}:${d.field}`);
    expect(rows).toEqual(['2:name', '4:name']);
    expect((await http.get('/api/widgets').set('Authorization', auth.admin)).body.data.total).toBe(before);

    await http.post('/api/widgets/bulk').set('Authorization', auth.owner).send({ items: [{ name: 'nope' }] }).expect(403);
    const ok = await http.post('/api/widgets/bulk').set('Authorization', auth.admin).send({ items: [{ name: 'bulk-a' }, { name: 'bulk-b' }] }).expect(201);
    expect(ok.body.data).toEqual({ created: 2 });

    const tooMany = Array.from({ length: 1001 }, (_, i) => ({ name: `w${i}` }));
    await http.post('/api/widgets/bulk').set('Authorization', auth.admin).send({ items: tooMany }).expect(400);
  });

  it('soft delete: hides the row, lists it in the trash, restores it, purges it only from the trash', async () => {
    const mine = (await http.post('/api/widgets').set('Authorization', auth.admin).send({ name: 'soft-one', ownerId: ids.owner }).expect(201)).body.data.id;
    await http.delete(`/api/widgets/${mine}`).set('Authorization', auth.owner).expect(204);
    await http.get(`/api/widgets/${mine}`).set('Authorization', auth.owner).expect(404);
    expect((await http.get('/api/widgets?search=soft-one').set('Authorization', auth.admin)).body.data.total).toBe(0);
    expect((await http.get('/api/widgets/trash?search=soft-one').set('Authorization', auth.admin)).body.data.total).toBe(1);

    await http.post(`/api/widgets/${mine}/restore`).set('Authorization', auth.other).expect(403); // not the owner
    await http.post(`/api/widgets/${mine}/restore`).set('Authorization', auth.owner).expect(204);
    await http.get(`/api/widgets/${mine}`).set('Authorization', auth.owner).expect(200);
    await http.delete(`/api/widgets/${mine}/purge`).set('Authorization', auth.owner).expect(404); // purge needs it in the trash first

    await http.delete(`/api/widgets/${mine}`).set('Authorization', auth.owner).expect(204);
    await http.delete(`/api/widgets/${mine}/purge`).set('Authorization', auth.owner).expect(204);
    const { rows } = await pg.db.query('select 1 from widgets where id = $1', [mine]);
    expect(rows).toHaveLength(0);
  });

  describe('import', () => {
    const binary = (r: { on: (e: string, cb: (c: Buffer) => void) => unknown }, cb: (e: Error | null, b: Buffer) => void) => {
      const chunks: Buffer[] = [];
      r.on('data', (c: Buffer) => chunks.push(c));
      r.on('end', () => cb(null, Buffer.concat(chunks)));
    };
    const template = async () =>
      (await http.get('/api/widgets/import/template?lang=ar').set('Authorization', auth.admin).buffer(true).parse(binary as never).expect(200)).body as Buffer;
    const filled = async (names: string[]) => {
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load((await template()) as unknown as ArrayBuffer);
      const ws = wb.worksheets.find((w) => w.name !== '__import')!;
      names.forEach((n, i) => (ws.getCell(3 + i, 1).value = n));
      return Buffer.from(await wb.xlsx.writeBuffer());
    };
    const upload = (who: string, body: Buffer) =>
      http.post('/api/widgets/import').set('Authorization', auth[who]).set('Content-Type', 'application/octet-stream').send(body);

    it('serves the template from the field definitions, only to those who may create', async () => {
      await http.get('/api/widgets/import/template').set('Authorization', auth.owner).expect(403);
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load((await template()) as unknown as ArrayBuffer);
      expect(wb.getWorksheet('__import')!.getCell('A1').value).toBe('widgets');
      expect(wb.worksheets[0].getCell('A2').value).toBe('الاسم *');
    });

    it('imports a filled template all-or-nothing and lists every bad row', async () => {
      const total = async () => (await http.get('/api/widgets').set('Authorization', auth.admin)).body.data.total;
      const before = await total();
      const bad = await upload('admin', await filled(['import-ok', 'x', 'import-ok'])).expect(400);
      expect((bad.body.error.details as { row: number; field: string }[]).map((d) => `${d.row}:${d.field}`)).toEqual(['4:name', '5:name']);
      expect(await total()).toBe(before);

      await upload('owner', await filled(['nope-x'])).expect(403);
      const ok = await upload('admin', await filled(['import-one', 'import-two'])).expect(201);
      expect(ok.body.data).toEqual({ created: 2 });
      expect(await total()).toBe(before + 2);
    });

    it('previews with ?dryRun=1: reports problems and the first rows, writes nothing', async () => {
      const total = async () => (await http.get('/api/widgets').set('Authorization', auth.admin)).body.data.total;
      const before = await total();
      const bad = await upload('admin', await filled(['dry-a', 'x'])).query({ dryRun: '1' }).expect(201);
      expect(bad.body.data).toMatchObject({ dryRun: true, ok: false, total: 2 });
      expect(bad.body.data.issues).toHaveLength(1);
      const good = await upload('admin', await filled(['dry-a', 'dry-b'])).query({ dryRun: '1' }).expect(201);
      expect(good.body.data).toMatchObject({ ok: true, preview: [{ name: 'dry-a' }, { name: 'dry-b' }] });
      expect(await total()).toBe(before);
    });

    it('refuses a zip bomb whatever sizes it claims, and a sheet that claims far more rows than allowed', async () => {
      // A real bomb: 60 MB of zeros deflate to ~60 KB, and the directory lies that it inflates to 10 bytes.
      const zeros = deflateRawSync(Buffer.alloc(60 * 1024 * 1024));
      const name = Buffer.from('xl/worksheets/sheet1.xml');
      const localHeader = Buffer.alloc(30);
      localHeader.writeUInt32LE(0x04034b50, 0);
      localHeader.writeUInt16LE(8, 8);
      localHeader.writeUInt32LE(zeros.length, 18);
      localHeader.writeUInt32LE(10, 22);
      localHeader.writeUInt16LE(name.length, 26);
      const central = Buffer.alloc(46);
      central.writeUInt32LE(0x02014b50, 0);
      central.writeUInt16LE(8, 10);
      central.writeUInt32LE(zeros.length, 20);
      central.writeUInt32LE(10, 24); // the lie
      central.writeUInt16LE(name.length, 28);
      central.writeUInt32LE(0, 42);
      const dirStart = 30 + name.length + zeros.length;
      const eocd = Buffer.alloc(22);
      eocd.writeUInt32LE(0x06054b50, 0);
      eocd.writeUInt16LE(1, 8);
      eocd.writeUInt16LE(1, 10);
      eocd.writeUInt32LE(46 + name.length, 12);
      eocd.writeUInt32LE(dirStart, 16);
      const bomb = Buffer.concat([localHeader, name, zeros, central, name, eocd]);
      expect(bomb.length).toBeLessThan(IMPORT_FILE_MAX_BYTES);
      const res = await upload('admin', bomb).expect(400);
      expect(res.body.error.code).toBe('IMPORT_TOO_LARGE');

      // A genuine template whose directory understates one entry: refused as not-the-template (size mismatch).
      const lying = await filled(['ok-row']);
      const p = lying.readUInt32LE(lying.lastIndexOf(Buffer.from([0x50, 0x4b, 0x05, 0x06])) + 16);
      lying.writeUInt32LE(lying.readUInt32LE(p + 24) - 1, p + 24);
      expect((await upload('admin', lying).expect(400)).body.error.code).toBe('IMPORT_WRONG_TEMPLATE');

      // Anything ambiguous to a ZIP parser is refused: bytes after the end record, or a bomb glued in front.
      const good = await filled(['ok-row']);
      expect((await upload('admin', Buffer.concat([good, Buffer.from('trailing')])).expect(400)).body.error.code).toBe('IMPORT_WRONG_TEMPLATE');
      expect((await upload('admin', Buffer.concat([bomb, good])).expect(400)).body.error.code).toBe('IMPORT_WRONG_TEMPLATE');

      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load((await template()) as unknown as ArrayBuffer);
      wb.worksheets.find((w) => w.name !== '__import')!.getCell(50_000, 1).value = 'far away';
      const far = await upload('admin', Buffer.from(await wb.xlsx.writeBuffer())).expect(400);
      expect(far.body.error.code).toBe('IMPORT_TOO_LARGE');
    });

    it('refuses a file that is not the template, and an empty one', async () => {
      const plain = new ExcelJS.Workbook();
      plain.addWorksheet('Sheet1').addRow(['name']);
      const res = await upload('admin', Buffer.from(await plain.xlsx.writeBuffer())).expect(400);
      expect(res.body.error).toMatchObject({ code: 'IMPORT_WRONG_TEMPLATE', message: 'notTemplate' });
      await upload('admin', Buffer.from('not a spreadsheet')).expect(400);
      expect((await upload('admin', await filled([])).expect(400)).body.error.code).toBe('IMPORT_EMPTY');
    });
  });

  describe('export', () => {
    const file = (qs: string, who = 'admin') =>
      http
        .get('/api/widgets/export' + qs)
        .set('Authorization', auth[who])
        .buffer(true)
        .parse((r, cb) => {
          const chunks: Buffer[] = [];
          r.on('data', (c: Buffer) => chunks.push(c));
          r.on('end', () => cb(null, Buffer.concat(chunks)));
        });
    const rowsIn = async (qs: string) => {
      const res = await file(qs).expect(200);
      expect(res.headers['content-disposition']).toContain('widgets.xlsx');
      const wb = new ExcelJS.Workbook();
      await wb.xlsx.load(res.body as ArrayBuffer);
      return wb.worksheets[0].rowCount - 3;
    };

    it('writes exactly the list view for any resource, honours search/ids, needs the export ability, and is audited', async () => {
      await file('', 'owner').expect(403);
      const total = (await http.get('/api/widgets').set('Authorization', auth.admin)).body.data.total;
      expect(await rowsIn('')).toBe(total);
      expect(await rowsIn('?search=alp')).toBe(2);
      const one = (await http.get('/api/widgets?search=alpha').set('Authorization', auth.admin)).body.data.items[0].id;
      expect(await rowsIn('?ids=' + one)).toBe(1);
      const { rows } = await pg.db.query<{ n: string }>("select count(*)::text as n from audit_log where action = 'widgets.exported'");
      expect(Number(rows[0].n)).toBeGreaterThanOrEqual(3);
    });
  });
});
