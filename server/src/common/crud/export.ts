import type { Writable } from 'node:stream';
import ExcelJS from 'exceljs';
import { z } from 'zod';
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
}

/** Streams a styled workbook into `out`; returns the number of data rows written. */
export async function writeXlsx(out: Writable, o: XlsxOptions): Promise<number> {
  const rtl = o.lang === 'ar';
  const wb = new ExcelJS.stream.xlsx.WorkbookWriter({ stream: out, useStyles: true });
  const ws = wb.addWorksheet(o.title[o.lang].slice(0, 31), {
    views: [{ rightToLeft: rtl, state: 'frozen', ySplit: 3 }],
    headerFooter: { oddFooter: `&C${o.footer} — &P / &N` },
    pageSetup: { orientation: 'landscape', fitToWidth: 1, fitToHeight: 0, printTitlesRow: '3:3' },
  });
  ws.columns = o.columns.map((c) => ({ key: c.key, width: c.width ?? 22 }));

  const last = o.columns.length;
  ws.addRow([o.title[o.lang]]).font = { bold: true, size: 14 };
  const printedAt = new Intl.DateTimeFormat(rtl ? 'ar-EG' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date());
  ws.addRow([`${rtl ? 'طُبع بواسطة' : 'Printed by'}: ${o.printedBy} — ${printedAt}`]);
  ws.mergeCells(1, 1, 1, last);
  ws.mergeCells(2, 1, 2, last);

  const head = ws.addRow(o.columns.map((c) => c.header[o.lang]));
  head.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  head.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF1F2937' } };
  head.alignment = { horizontal: 'center', vertical: 'middle' };
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: last } };
  head.commit();

  let n = 0;
  for await (const row of o.rows) {
    ws.addRow(o.columns.map((c) => (c.format ? c.format(row) : (row[c.key] as ExcelJS.CellValue)))).commit();
    n++;
  }
  ws.commit();
  await wb.commit();
  return n;
}

export const EXPORT_TYPE = {
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  pdf: 'application/pdf',
} as const;
