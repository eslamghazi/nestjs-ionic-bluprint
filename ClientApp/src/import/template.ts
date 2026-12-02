import ExcelJS from 'exceljs';
import { branding } from '../export/branding';
import type { ImportDef } from './types';

export const META_SHEET = '__import';
export const HEADER_ROW = 2;
export const FIRST_DATA_ROW = 3;
const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Excel's list validation holds ~255 characters. */
const listFormula = (options: string[]) => `"${options.join(',').replace(/"/g, '')}"`;

/** The workbook users fill in: styled headers, dropdowns, type checks, and a hidden stamp saying which import it is for. */
export async function buildTemplate(def: ImportDef, rtl: boolean): Promise<Blob> {
  const wb = new ExcelJS.Workbook();
  const ws = wb.addWorksheet(def.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' ') || 'Template', {
    views: [{ rightToLeft: rtl, state: 'frozen', ySplit: HEADER_ROW }],
  });
  const n = def.fields.length;
  ws.columns = def.fields.map((f) => ({ width: f.width ?? 20 }));

  ws.mergeCells(1, 1, 1, n);
  Object.assign(ws.getCell(1, 1), {
    value: def.instructions ?? def.title,
    font: { size: 10, color: { argb: 'FF64748B' } },
    alignment: { wrapText: true, vertical: 'middle', readingOrder: rtl ? 'rtl' : 'ltr' },
  });
  ws.getRow(1).height = 36;

  const head = ws.getRow(HEADER_ROW);
  const rows = def.maxRows ?? 1000;
  def.fields.forEach((f, i) => {
    const c = head.getCell(i + 1);
    c.value = f.required ? `${f.header} *` : f.header;
    c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: `FF${branding.accent.slice(1).toUpperCase()}` } };
    c.alignment = { horizontal: 'center', vertical: 'middle', wrapText: true };
    if (f.example !== undefined) c.note = String(f.example);

    // Rules on the data range, so Excel itself refuses the common mistakes.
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

  // The stamp: which import, which version, and the column keys in order. Parsing trusts this, not the visible titles.
  const meta = wb.addWorksheet(META_SHEET, { state: 'veryHidden' });
  meta.addRows([[def.id], [def.version], def.fields.map((f) => f.key)]);

  return new Blob([await wb.xlsx.writeBuffer()], { type: MIME });
}
