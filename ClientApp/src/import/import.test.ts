import ExcelJS from 'exceljs';
import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import { parseImport, WrongTemplateError } from './parse';
import { buildTemplate, FIRST_DATA_ROW } from './template';
import type { ImportDef } from './types';

const schema = z.object({ email: z.string().email(), fullName: z.string().min(1), age: z.number().int().optional(), role: z.enum(['admin', 'user']) });
const def: ImportDef<z.infer<typeof schema>> = {
  id: 'users',
  version: 1,
  title: 'Users',
  schema,
  uniqueBy: 'email',
  fields: [
    { key: 'email', header: 'Email', required: true },
    { key: 'fullName', header: 'Name', required: true },
    { key: 'age', header: 'Age', type: 'number' },
    { key: 'role', header: 'Role', required: true, options: ['admin', 'user'] },
  ],
};

const bytes = (b: Blob) =>
  new Promise<ArrayBuffer>((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result as ArrayBuffer);
    fr.onerror = () => rej(fr.error);
    fr.readAsArrayBuffer(b);
  });

/** Downloads the real template, types `rows` into it, and hands back the file a user would upload. */
async function filled(rows: (string | number)[][], d = def) {
  const wb = new ExcelJS.Workbook();
  await wb.xlsx.load(await bytes(await buildTemplate(d, false)));
  const ws = wb.worksheets.find((w) => w.name !== '__import')!;
  rows.forEach((r, i) => r.forEach((v, c) => (ws.getCell(FIRST_DATA_ROW + i, c + 1).value = v)));
  return new Blob([await wb.xlsx.writeBuffer()]);
}

describe('import', () => {
  it('reads a filled template into typed rows', async () => {
    const r = await parseImport(def, await filled([['a@x.io', 'Sara', 31, 'admin'], ['b@x.io', 'Omar', '', 'user']]));
    expect(r.issues).toEqual([]);
    expect(r.rows).toEqual([
      { email: 'a@x.io', fullName: 'Sara', age: 31, role: 'admin' },
      { email: 'b@x.io', fullName: 'Omar', role: 'user' },
    ]);
  });

  it('reports each bad row by its spreadsheet row number', async () => {
    const r = await parseImport(def, await filled([['a@x.io', 'Sara', 'abc', 'admin'], ['nope', 'Omar', 20, 'boss'], ['a@x.io', 'Dup', 5, 'user']]));
    expect(r.rows).toEqual([]);
    expect(r.issues).toEqual(
      expect.arrayContaining([
        { row: 3, field: 'age', message: 'not a number' },
        expect.objectContaining({ row: 4, field: 'role' }),
        { row: 5, field: 'email', message: 'duplicate of row 3' },
      ]),
    );
  });

  it('refuses a workbook that is not this import\'s template', async () => {
    const plain = new ExcelJS.Workbook();
    plain.addWorksheet('Sheet1').addRow(['email', 'name']);
    await expect(parseImport(def, new Blob([await plain.xlsx.writeBuffer()]))).rejects.toMatchObject({ reason: 'notTemplate' });

    const other = await filled([], { ...def, id: 'products' });
    await expect(parseImport(def, other)).rejects.toMatchObject({ reason: 'otherImport' });

    const old = await filled([], { ...def, version: 0 });
    await expect(parseImport(def, old)).rejects.toBeInstanceOf(WrongTemplateError);
    await expect(parseImport(def, old)).rejects.toMatchObject({ reason: 'oldVersion' });
  });
});
