import ExcelJS from 'exceljs';
import { qr } from '../qr';
import { branding, loadImage } from './branding';
import { buildMeta, cellValue } from './meta';
import type { ExportOptions } from './types';

const MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
const argb = (hex: string) => `FF${hex.replace('#', '').toUpperCase()}`;
const ext = (dataUrl: string) => (/^data:image\/(jpe?g)/.test(dataUrl) ? 'jpeg' : 'png');
// In Excel header/footer codes a literal & is written &&.
const esc = (s: string) => s.replace(/&/g, '&&');

/** A print-ready workbook: logos + title on top, styled table, footer with page x / N, print date and user. */
export async function buildXlsx<T>(o: ExportOptions<T>): Promise<Blob> {
  const m = await buildMeta(o);
  const wb = new ExcelJS.Workbook();
  wb.creator = m.printedBy || m.footer.copyright;
  wb.created = new Date();

  const ws = wb.addWorksheet(o.title.slice(0, 31).replace(/[\\/?*[\]:]/g, ' ') || 'Sheet', {
    views: [{ rightToLeft: m.rtl, state: 'frozen', ySplit: 5, showGridLines: false }],
  });
  const n = o.columns.length;
  ws.columns = o.columns.map((c) => ({ width: c.width ?? 18 }));

  // Rows 1-3: header block. Row 5: table header (repeated on every printed page).
  ws.mergeCells(1, 1, 1, n);
  ws.mergeCells(2, 1, 2, n);
  ws.mergeCells(3, 1, 3, n);
  const center = { horizontal: 'center', vertical: 'middle', readingOrder: m.rtl ? 'rtl' : 'ltr' } as const;
  Object.assign(ws.getCell(1, 1), { value: o.title, font: { bold: true, size: 18, color: { argb: argb(branding.accent) } }, alignment: center });
  Object.assign(ws.getCell(2, 1), { value: o.subtitle ?? '', font: { size: 11, color: { argb: 'FF64748B' } }, alignment: center });
  const who = m.printedBy ? `${m.labels.printedBy}: ${m.printedBy}   |   ` : '';
  Object.assign(ws.getCell(3, 1), { value: `${who}${m.labels.printedAt}: ${m.printedAt}`, font: { size: 10, color: { argb: 'FF64748B' } }, alignment: center });
  ws.getRow(1).height = 46;

  const logos = (await Promise.all(m.logos.slice(0, 2).map(loadImage))).filter((x): x is string => !!x);
  const place = (data: string, col: number) =>
    ws.addImage(wb.addImage({ base64: data, extension: ext(data) }), { tl: { col, row: 0.1 }, ext: { width: 42, height: 42 } });
  // First logo on the start edge, second on the end edge (mirrored in RTL).
  if (logos[0]) place(logos[0], m.rtl ? Math.max(n - 0.9, 0) : 0.05);
  if (logos[1]) place(logos[1], m.rtl ? 0.05 : Math.max(n - 0.9, 0));
  if (o.qr) {
    const q = await qr.dataUrl(o.qr, { size: 128 });
    ws.addImage(wb.addImage({ base64: q, extension: 'png' }), { tl: { col: m.rtl ? 0.05 : Math.max(n - 0.9, 0), row: 1.1 }, ext: { width: 40, height: 40 } });
  }

  const head = ws.getRow(5);
  o.columns.forEach((c, i) => {
    const cell = head.getCell(i + 1);
    cell.value = c.header;
    cell.font = { bold: true, color: { argb: 'FFFFFFFF' } };
    cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: argb(branding.accent) } };
    cell.alignment = { ...center, wrapText: true };
    cell.border = { bottom: { style: 'thin', color: { argb: 'FFFFFFFF' } } };
  });
  head.height = 24;

  o.rows.forEach((row, r) => {
    const x = ws.addRow(o.columns.map((c) => cellValue(c, row)));
    o.columns.forEach((c, i) => {
      const cell = x.getCell(i + 1);
      cell.alignment = { vertical: 'middle', wrapText: true, readingOrder: m.rtl ? 'rtl' : 'ltr', horizontal: c.align === 'center' ? 'center' : c.align === 'end' ? (m.rtl ? 'left' : 'right') : m.rtl ? 'right' : 'left' };
      cell.border = { bottom: { style: 'hair', color: { argb: 'FFCBD5E1' } } };
      if (r % 2) cell.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FFF4F5FB' } };
      if (cell.value instanceof Date) cell.numFmt = 'yyyy-mm-dd';
    });
  });

  ws.autoFilter = { from: { row: 5, column: 1 }, to: { row: 5, column: n } };
  ws.pageSetup = {
    paperSize: 9, // A4
    orientation: o.orientation ?? (n > 6 ? 'landscape' : 'portrait'),
    fitToPage: true,
    fitToWidth: 1,
    fitToHeight: 0,
    horizontalCentered: true,
    printTitlesRow: '5:5',
    margins: { left: 0.5, right: 0.5, top: 0.6, bottom: 0.8, header: 0.3, footer: 0.35 },
  };
  ws.headerFooter = {
    oddFooter: `&L&8${esc(m.footer.line)} · ${esc(m.footer.copyright)}&C&8&P / &N&R&8${esc(m.printedAt)}${m.printedBy ? ` · ${esc(m.printedBy)}` : ''}`,
  };

  return new Blob([await wb.xlsx.writeBuffer()], { type: MIME });
}
