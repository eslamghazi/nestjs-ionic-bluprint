import type { Writable } from 'node:stream';
import ExcelJS from 'exceljs';
import { z } from 'zod';
import type { Logo } from './export-brand.js';
import { listQuerySchema } from './paginate.js';

/** Same params as the list (paging is ignored: every matching row is written), plus the file options. */
export const exportQuerySchema = listQuerySchema.extend({
  format: z.enum(['xlsx', 'pdf']).default('xlsx'),
  lang: z.enum(['ar', 'en']).default('en'),
  ids: z
    .string()
    .max(4000)
    .optional()
    .transform((s) => (s ? s.split(',').filter(Boolean).slice(0, 100) : undefined)),
});
export type ExportQuery = z.infer<typeof exportQuerySchema>;

export const EXPORT_ROW_CAP = 100_000;
export const PDF_ROW_CAP = 5_000;

export interface ExportColumn {
  key: string;
  header: { ar: string; en: string };
  width?: number;
  format?: (row: Record<string, unknown>) => string | number | boolean | Date | null;
}

export interface XlsxOptions {
  title: { ar: string; en: string };
  columns: ExportColumn[];
  rows: AsyncIterable<Record<string, unknown>> | Iterable<Record<string, unknown>>;
  lang: 'ar' | 'en';
  printedBy: string;
  footer: string;
  /** Project logo for the header (see export-brand.ts); omitted = none. */
  logo?: Logo | null;
  /** The maker's credit line and wordmark, printed under the project footer (see export-brand.ts). */
  credit?: string;
  mark?: string | null;
}

/** One place for the words and date that both formats print, so Excel and PDF always agree. */
export const printStrings = (lang: 'ar' | 'en') => ({
  printedBy: lang === 'ar' ? 'طُبع بواسطة' : 'Printed by',
  page: lang === 'ar' ? 'صفحة' : 'Page',
  of: lang === 'ar' ? 'من' : 'of',
  printedAt: new Intl.DateTimeFormat(lang === 'ar' ? 'ar-EG' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date()),
});

/** Excel header/footer text treats & as a code: a literal one is written &&, and the field is capped at 255 characters. */
const xl = (s: string) => s.replace(/&/g, '&&').slice(0, 80);

/**
 * ExcelJS can only place a picture on a sheet when it holds the whole workbook in memory (its streaming writer has no images).
 * Up to this many rows the file gets the logo; bigger exports stream without it and stay small in memory.
 */
const LOGO_ROW_LIMIT = 20_000;

/** Writes a styled workbook into `out` and ends it; returns the number of data rows written. */
export async function writeXlsx(out: Writable, o: XlsxOptions): Promise<number> {
  const rtl = o.lang === 'ar';
  const s = printStrings(o.lang);
  const inMemory = !!o.logo && Array.isArray(o.rows) && o.rows.length <= LOGO_ROW_LIMIT;
  const stream = inMemory ? undefined : new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true });
  const wb = (stream ?? new ExcelJS.Workbook()) as ExcelJS.Workbook;
  const ws = wb.addWorksheet(o.title[o.lang].slice(0, 31), {
    views: [{ rightToLeft: rtl, state: 'frozen', ySplit: 3 }],
    // Printed on every page: project footer on the start side, "Page x of y" in the middle, who printed and when on the end side.
    headerFooter: { oddFooter: `&${rtl ? 'R' : 'L'}${xl(o.footer)}${o.credit ? `\n${xl(o.credit)}` : ''}&C${s.page} &P ${s.of} &N&${rtl ? 'L' : 'R'}${xl(`${s.printedBy}: ${o.printedBy} — ${s.printedAt}`)}` },
    // Rows 1-3 (logo + title, printed by, column headings) repeat at the top of every printed page.
    pageSetup: { orientation: 'landscape', fitToWidth: 1, fitToHeight: 0, printTitlesRow: '1:3' },
  });
  // Inter for Latin, Cairo for Arabic (the viewer needs them installed; otherwise Excel substitutes its default).
  const fontName = rtl ? 'Cairo' : 'Inter';
  ws.columns = o.columns.map((c) => ({ key: c.key, width: c.width ?? 22, style: { font: { name: fontName } } }));

  const last = o.columns.length;
  const titleRow = ws.addRow([o.title[o.lang]]);
  titleRow.font = { name: fontName, bold: true, size: 16 };
  titleRow.height = 40;
  titleRow.alignment = { vertical: 'middle', horizontal: 'left', indent: o.logo ? 6 : 0 }; // leaves room for the logo; flips with the sheet in RTL
  if (o.logo && inMemory) {
    const id = wb.addImage({ buffer: o.logo.buffer as unknown as ExcelJS.Buffer, extension: o.logo.extension });
    ws.addImage(id, { tl: { col: 0.15, row: 0.1 }, ext: { width: 44, height: 44 } });
  }
  ws.addRow([`${s.printedBy}: ${o.printedBy} — ${s.printedAt}`]);
  ws.mergeCells(1, 1, 1, last);
  ws.mergeCells(2, 1, 2, last);

  const head = ws.addRow(o.columns.map((c) => c.header[o.lang]));
  head.font = { name: fontName, bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };
  head.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: last } };
  if (stream) head.commit();

  let n = 0;
  for await (const row of o.rows) {
    const added = ws.addRow(o.columns.map((c) => (c.format ? c.format(row) : (row[c.key] as ExcelJS.CellValue))));
    if (stream) added.commit();
    n++;
  }
  if (stream) {
    ws.commit();
    await (stream as unknown as { commit(): Promise<void> }).commit();
  } else {
    await wb.xlsx.write(out);
    out.end();
  }
  return n;
}

export const EXPORT_TYPE = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
} as const;
