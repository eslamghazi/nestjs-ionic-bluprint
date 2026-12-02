import ExcelJS from 'exceljs';
import type { ZodType } from 'zod';
import { zipUncompressedSizes } from './zip-guard.js';

type Lang = 'ar' | 'en';
type Text = Record<Lang, string>;

export interface ImportField {
  /** Property on the row object. Part of the template's signature: renaming it invalidates old templates. */
  key: string;
  header: Text;
  type?: 'text' | 'number' | 'date' | 'boolean' | 'list';
  required?: boolean;
  /** Becomes a dropdown in Excel and is checked again on upload. */
  options?: string[];
  example?: string | number;
  width?: number;
}

/** One import type = one definition = one template. The row schema is the resource's create schema. */
export interface ImportDef {
  /** Stamped into the template; a file from another import type is refused. */
  id: string;
  /** Bump when the columns change: older templates are then refused. */
  version: number;
  title: Text;
  instructions?: Text;
  fields: ImportField[];
  /** A field that must be unique inside the file. */
  uniqueBy?: string;
  maxRows?: number;
}

export interface ImportIssue {
  /** Spreadsheet row number, as the user sees it. */
  row: number;
  field: string;
  message: string;
}

export type WrongTemplateReason = 'notTemplate' | 'otherImport' | 'oldVersion' | 'columns';

export const META_SHEET = '__import';
const HEADER_ROW = 2;
const FIRST_DATA_ROW = 3;
const ACCENT = 'FF1F2937';
export const DEFAULT_MAX_ROWS = 1000;
export const IMPORT_FILE_MAX_BYTES = 5 * 1024 * 1024;
/** What the upload may expand to once unzipped. A real 1,000-row template is well under 5 MB. */
export const IMPORT_UNZIPPED_MAX_BYTES = 50 * 1024 * 1024;
/** Rows looked at, blank or not: a sheet that claims a million rows is refused instead of walked. */
const SCAN_MARGIN = 1000;

/** Excel's list validation holds ~255 characters. */
const listFormula = (options: string[]) => `"${options.join(',').replace(/"/g, '')}"`;

/** The workbook users fill in: styled headers, dropdowns, type checks, and a hidden stamp saying which import it is for. */
export async function buildTemplate(def: ImportDef, lang: Lang): Promise<Buffer> {
  const rtl = lang === 'ar';
  const wb = new ExcelJS.Workbook();
  const title = def.title[lang];
  const ws = wb.addWorksheet(title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' ') || 'Template', {
    views: [{ rightToLeft: rtl, state: 'frozen', ySplit: HEADER_ROW }],
  });
  ws.columns = def.fields.map((f) => ({ width: f.width ?? 20 }));

  ws.mergeCells(1, 1, 1, def.fields.length);
  Object.assign(ws.getCell(1, 1), {
    value: def.instructions?.[lang] ?? title,
    font: { size: 10, color: { argb: 'FF64748B' } },
    alignment: { wrapText: true, vertical: 'middle', readingOrder: rtl ? 'rtl' : 'ltr' },
  });
  ws.getRow(1).height = 36;

  const head = ws.getRow(HEADER_ROW);
  const rows = def.maxRows ?? DEFAULT_MAX_ROWS;
  def.fields.forEach((f, i) => {
    const c = head.getCell(i + 1);
    c.value = f.required ? `${f.header[lang]} *` : f.header[lang];
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: ACCENT } };
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    if (f.example !== undefined) c.note = String(f.example);

    const rule = f.options
      ? { type: 'list' as const, formulae: [listFormula(f.options)] }
      : f.type === 'number'
        ? { type: 'decimal' as const, operator: 'between' as const, formulae: [-1e15, 1e15] }
        : f.type === 'boolean'
          ? { type: 'list' as const, formulae: ['"TRUE,FALSE"'] }
          : undefined;
    for (let r = FIRST_DATA_ROW; r < FIRST_DATA_ROW + rows; r++) {
      const cell = ws.getCell(r, i + 1);
      if (rule) cell.dataValidation = { ...rule, allowBlank: !f.required, showErrorMessage: true, errorStyle: 'stop' };
      if (f.type === 'date') cell.numFmt = 'yyyy-mm-dd';
      if (!f.type || f.type === 'text') cell.numFmt = '@'; // keeps leading zeros in codes and phone numbers
    }
  });
  head.height = 26;

  // The stamp: which import, which version, the column keys in order. Parsing trusts this, not the visible titles.
  const meta = wb.addWorksheet(META_SHEET, { state: 'veryHidden' });
  meta.addRows([[def.id], [def.version], def.fields.map((f) => f.key)]);

  return Buffer.from(await wb.xlsx.writeBuffer());
}

/** The upload would expand beyond what an import of `maxRows` rows can need. */
export class ImportTooLargeError extends Error {
  constructor() {
    super('too large');
  }
}

/** Thrown for a file that is not this import's template at all (as opposed to rows with bad values). */
export class WrongTemplateError extends Error {
  constructor(readonly reason: WrongTemplateReason) {
    super(reason);
  }
}

const TRUE = new Set(['true', '1', 'yes', 'y', 'نعم']);
const FALSE = new Set(['false', '0', 'no', 'n', 'لا']);

/** A cell as plain data: formulas give their result, rich text its text. */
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

/**
 * Reads a filled template and validates every row with the resource's create schema.
 * Rows are returned only when no row has a problem; `issues` lists every problem otherwise.
 */
export async function parseImport(def: ImportDef, schema: ZodType, file: Buffer): Promise<{ rows: unknown[]; issues: ImportIssue[]; total: number }> {
  // Checked on the ZIP directory first, so a small upload that inflates to gigabytes never reaches ExcelJS.
  const sizes = zipUncompressedSizes(file);
  if (!sizes) throw new WrongTemplateError('notTemplate');
  if (sizes.reduce((a, b) => a + b, 0) > IMPORT_UNZIPPED_MAX_BYTES) throw new ImportTooLargeError();

  const wb = new ExcelJS.Workbook();
  try {
    await wb.xlsx.load(file as unknown as ArrayBuffer);
  } catch {
    throw new WrongTemplateError('notTemplate');
  }

  const meta = wb.getWorksheet(META_SHEET);
  if (!meta) throw new WrongTemplateError('notTemplate');
  if (String(raw(meta.getCell('A1').value)) !== def.id) throw new WrongTemplateError('otherImport');
  if (Number(raw(meta.getCell('A2').value)) !== def.version) throw new WrongTemplateError('oldVersion');
  const keys = (meta.getRow(3).values as ExcelJS.CellValue[]).slice(1).map((k) => String(raw(k)));
  if (keys.join('|') !== def.fields.map((f) => f.key).join('|')) throw new WrongTemplateError('columns');

  const ws = wb.worksheets.find((w) => w.name !== META_SHEET);
  if (!ws) throw new WrongTemplateError('notTemplate');
  const issues: ImportIssue[] = [];
  const rows: unknown[] = [];
  const seen = new Map<string, number>();
  const max = def.maxRows ?? DEFAULT_MAX_ROWS;
  let total = 0;

  if (ws.rowCount > FIRST_DATA_ROW + max + SCAN_MARGIN) throw new ImportTooLargeError();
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
    const parsed = schema.safeParse(obj);
    if (parsed.success) rows.push(parsed.data);
    else for (const i of parsed.error.issues) issues.push({ row: r, field: i.path.join('.'), message: i.message });
  }

  return { rows, issues, total };
}
