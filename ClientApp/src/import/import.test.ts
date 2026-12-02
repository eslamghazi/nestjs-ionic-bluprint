import { beforeEach, describe, expect, it, vi } from 'vitest';
import '../i18n';
import { importer } from './index';

const modals = vi.hoisted(() => ({ warning: vi.fn(async () => undefined), confirm: vi.fn(async () => false) }));
vi.mock('../ui/modal', async (orig) => ({ ...(await orig<typeof import('../ui/modal')>()), modal: modals }));
vi.mock('../export/meta', async (orig) => ({ ...(await orig<typeof import('../export/meta')>()), saveBlob: vi.fn() }));

const reply = (status: number, body: unknown) =>
  vi.spyOn(globalThis, 'fetch').mockResolvedValue({ ok: status < 400, status, text: async () => JSON.stringify(body), json: async () => body, blob: async () => new Blob(['x']) } as Response);

const file = new File(['xlsx'], 'users.xlsx');
const target = { route: 'users', title: 'Users' };

beforeEach(() => vi.clearAllMocks());

describe('importer (server-side)', () => {
  it('posts the raw file to the resource and reports the created count', async () => {
    const spy = reply(201, { success: true, data: { created: 3 } });
    const done = vi.fn();
    expect(await importer.run(target, file, { onDone: done })).toBe(3);
    expect(String(spy.mock.calls[0][0])).toContain('/api/users/import');
    expect(spy.mock.calls[0][1]).toMatchObject({ method: 'POST', body: file });
    expect(done).toHaveBeenCalledWith(3);
  });

  it('explains a wrong template and offers the issue report for bad rows, importing nothing', async () => {
    reply(400, { error: { code: 'IMPORT_WRONG_TEMPLATE', message: 'oldVersion' } });
    expect(await importer.run(target, file)).toBe(0);
    expect(modals.warning).toHaveBeenCalled();

    reply(400, { error: { message: 'Bad Request', details: [{ row: 3, field: 'email', message: 'Invalid email' }] } });
    expect(await importer.run(target, file)).toBe(0);
    expect(modals.confirm).toHaveBeenCalledOnce();
  });

  it('downloads the template from the server', async () => {
    const spy = reply(200, {});
    await importer.template(target);
    expect(String(spy.mock.calls[0][0])).toContain('/api/users/import/template?lang=');
  });
});
