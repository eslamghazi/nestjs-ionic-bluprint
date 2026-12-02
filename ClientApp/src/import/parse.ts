import ExcelJS from 'exceljs';
import { FIRST_DATA_ROW, META_SHEET } from './template';
import type { ImportDef, ImportField, ImportIssue, ParseResult } from './types';

/** Thrown for a file that is not this import's template at all (as opposed to rows with bad values). */
export class WrongTemplateError extends Error {
  constructor(readonly reason: 'notTemplate' | 'otherImport' | 'oldVersion' | 'columns') {
    super(reason);
  }
}

const TRUE = new Set(['true', '1', 'yes', 'y', 'نعم']);
const FALSE = new Set(['false', '0', 'no', 'n', 'لا']);

/** Reads a cell as plain data: formulas give their result, rich text its text. */
function raw(v: ExcelJS.CellValue): unknown {
  if (v === null || v === undefined) return undefined;
  if (typeof v === 'object' && !(v instanceof Date)) {
    if ('result' in v) return raw(v.result as ExcelJS.CellValue);
    if ('richText' in v) return v.richText.map((t) => t.text).join('');
    if ('text' in v) return v.text; // hyperlinks
    if ('error' in v) return undefined;
  }
  return v;
}

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** Turns a spreadsheet value into the type the field declares; returns a message when it cannot. */
function coerce(f: ImportField, v: unknown): { value?: unknown; error?: string } {
  if (v === undefined || (typeof v === 'string' && v.trim() === '')) return {};
  const s = typeof v === 'string' ? v.trim() : v;
  switch (f.type) {
    case 'number': {
      const n = typeof s === 'number' ? s : Number(String(s).replace(/,/g, ''));
      return Number.isFinite(n) ? { value: n } : { error: 'not a number' };
    }
    case 'date': {
      const d = s instanceof Date ? s : new Date(String(s));
      return Number.isNaN(d.getTime()) ? { error: 'not a date' } : { value: iso(d) };
    }
    case 'boolean': {
      const t = String(s).toLowerCase();
      return TRUE.has(t) ? { value: true } : FALSE.has(t) ? { value: false } : { error: 'expected TRUE or FALSE' };
    }
    case 'list':
      return {
        value: String(s)
          .split(/[,،]/)
          .map((x) => x.trim())
          .filter(Boolean),
      };
    default:
      return { value: String(s instanceof Date ? iso(s) : s) };
  }
}

const read = (file: Blob) =>
  new Promise<ArrayBuffer>((res, rej) => {
    const fr = new FileReader();
    fr.onload = () => res(fr.result as ArrayBuffer);
    fr.onerror = () => rej(fr.error);
    fr.readAsArrayBuffer(file);
  });

/** Reads a filled template. Rejects any workbook that is not this import's template. */
export async function parseImport<Row>(def: ImportDef<Row>, file: Blob): Promise<ParseResult<Row>> {
  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(await read(file));
  } catch {
    throw new WrongTemplateError('notTemplate');
  }

  const meta = wb.getWorksheet(META_SHEET);
  if (!meta) throw new WrongTemplateError('notTemplate');
  if (String(raw(meta.getCell('A1').value)) !== def.id) throw new WrongTemplateError('otherImport');
  if (Number(raw(meta.getCell('A2').value)) !== def.version) throw new WrongTemplateError('oldVersion');
  const keys = (meta.getRow(3).values as ExcelJS.CellValue[]).slice(1).map((k) => String(raw(k)));
  if (keys.join('|') !== def.fields.map((f) => f.key).join('|')) throw new WrongTemplateError('columns');

  const ws = wb.worksheets.find((w) => w.name !== META_SHEET)!;
  const issues: ImportIssue[] = [];
  const rows: Row[] = [];
  const seen = new Map<string, number>();
  const max = def.maxRows ?? 1000;
  let total = 0;

  for (let r = FIRST_DATA_ROW; r <= ws.rowCount; r++) {
    const cells = def.fields.map((_, i) => raw(ws.getCell(r, i + 1).value));
    if (cells.every((c) => c === undefined || (typeof c === 'string' && !c.trim()))) continue; // blank line
    if (++total > max) {
      issues.push({ row: r, field: '', message: `more than ${max} rows` });
      break;
    }

    const obj: Record<string, unknown> = {};
    let ok = true;
    def.fields.forEach((f, i) => {
      const c = coerce(f, cells[i]);
      if (c.error) {
        issues.push({ row: r, field: f.key, message: c.error });
        ok = false;
      } else if (c.value !== undefined) {
        const picked = Array.isArray(c.value) ? c.value : [c.value];
        if (f.options && !picked.every((x) => f.options!.includes(String(x)))) {
          issues.push({ row: r, field: f.key, message: `must be one of: ${f.options.join(', ')}` });
          ok = false;
        } else obj[f.key] = c.value;
      }
    });

    if (def.uniqueBy && obj[def.uniqueBy] !== undefined) {
      const k = String(obj[def.uniqueBy]).toLowerCase();
      if (seen.has(k)) {
        issues.push({ row: r, field: def.uniqueBy, message: `duplicate of row ${seen.get(k)}` });
        ok = false;
      } else seen.set(k, r);
    }

    if (!ok) continue;
    const parsed = def.schema.safeParse(obj);
    if (parsed.success) rows.push(parsed.data);
    else for (const i of parsed.error.issues) issues.push({ row: r, field: i.path.join('.'), message: i.message });
  }

  return { rows, issues, total };
}
