import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { qr } from '../qr';
import { branding, loadImage } from './branding';
import { buildMeta, cellText, cellValue } from './meta';
import type { ExportOptions } from './types';

const FONT = 'Amiri';
const hex = (h: string): [number, number, number] => [1, 3, 5].map((i) => parseInt(h.slice(i, i + 2), 16)) as [number, number, number];
const ARABIC = /[؀-ۿ]/;

/** Fonts are fetched once on first export, not bundled: Amiri covers Arabic and Latin. */
let fonts: Promise<[string, string] | null> | undefined;
const b64 = async (u: string) => {
  const r = await fetch(u);
  if (!r.ok) throw new Error(u);
  let bin = '';
  new Uint8Array(await r.arrayBuffer()).forEach((c) => (bin += String.fromCharCode(c)));
  return btoa(bin);
};
async function loadFonts(doc: jsPDF) {
  // null = fall back to Helvetica: Latin still prints, Arabic would not.
  fonts ??= Promise.all([b64('/fonts/Amiri-Regular.ttf'), b64('/fonts/Amiri-Bold.ttf')]).catch(() => null);
  const data = await fonts;
  if (!data) return false;
  doc.addFileToVFS('Amiri-Regular.ttf', data[0]);
  doc.addFont('Amiri-Regular.ttf', FONT, 'normal');
  doc.addFileToVFS('Amiri-Bold.ttf', data[1]);
  doc.addFont('Amiri-Bold.ttf', FONT, 'bold');
  return true;
}

/** A print-ready PDF: logos + title on every page, styled table, footer with page x / N, print date and user. */
export async function buildPdf<T>(o: ExportOptions<T>): Promise<Blob> {
  const m = await buildMeta(o);
  const landscape = (o.orientation ?? (o.columns.length > 6 ? 'landscape' : 'portrait')) === 'landscape';
  const doc = new jsPDF({ orientation: landscape ? 'landscape' : 'portrait', unit: 'pt', format: 'a4' });
  const family = (await loadFonts(doc)) ? FONT : 'helvetica';
  const W = doc.internal.pageSize.getWidth();
  const H = doc.internal.pageSize.getHeight();
  const M = 36;
  const TOP = 96;
  const BOTTOM = 52;

  // jsPDF's Arabic shaper turns logical text into shaped, visually ordered text; Latin passes through.
  const shape = (s: string) => (ARABIC.test(s) ? (doc as unknown as { processArabic(t: string): string }).processArabic(s) : s);
  const font = (style: 'normal' | 'bold', size: number) => doc.setFont(family, style).setFontSize(size);

  // Columns run right-to-left in Arabic, so the first column sits at the right edge.
  const cols = m.rtl ? [...o.columns].reverse() : o.columns;
  const total = cols.reduce((a, c) => a + (c.width ?? 18), 0);
  const usable = W - M * 2;

  autoTable(doc, {
    startY: TOP,
    margin: { top: TOP, bottom: BOTTOM, left: M, right: M },
    head: [cols.map((c) => shape(c.header))],
    body: o.rows.map((r) => cols.map((c) => shape(cellText(cellValue(c, r), m.lang)))),
    styles: { font: family, fontSize: 9, cellPadding: 5, textColor: [15, 23, 42], lineColor: [226, 232, 240], lineWidth: 0.4 },
    headStyles: { fillColor: hex(branding.accent), textColor: 255, fontStyle: 'bold', halign: m.rtl ? 'right' : 'left' },
    alternateRowStyles: { fillColor: [244, 245, 251] },
    columnStyles: Object.fromEntries(
      cols.map((c, i) => [
        i,
        {
          cellWidth: ((c.width ?? 18) / total) * usable,
          halign: c.align === 'center' ? 'center' : c.align === 'end' ? (m.rtl ? 'left' : 'right') : m.rtl ? 'right' : 'left',
        },
      ]),
    ),
    showHead: 'everyPage', // the column header repeats on each printed page
  });

  const logos = (await Promise.all(m.logos.slice(0, 2).map(loadImage))).filter((x): x is string => !!x);
  const qrImg = o.qr ? await qr.dataUrl(o.qr, { size: 160 }) : null;
  const startX = (w: number) => (m.rtl ? W - M - w : M);
  const endX = (w: number) => (m.rtl ? M : W - M - w);
  // Draws labelled parts one after another so digits never get reordered by the Arabic shaper.
  const run = (parts: string[], y: number, align: 'start' | 'center' | 'end') => {
    const widths = parts.map((p) => doc.getTextWidth(shape(p)) + 3);
    const sum = widths.reduce((a, b) => a + b, 0);
    let cursor = align === 'center' ? (W - sum) / 2 : align === 'start' ? (m.rtl ? W - M - sum : M) : m.rtl ? M : W - M - sum;
    const order = m.rtl ? [...parts.keys()].reverse() : [...parts.keys()];
    for (const i of order) {
      doc.text(shape(parts[i]), cursor, y);
      cursor += widths[i];
    }
  };

  const pages = doc.getNumberOfPages();
  for (let p = 1; p <= pages; p++) {
    doc.setPage(p);
    // Header
    if (logos[0]) doc.addImage(logos[0], 'PNG', startX(44), 24, 44, 44);
    if (logos[1]) doc.addImage(logos[1], 'PNG', endX(44), 24, 44, 44);
    else if (qrImg) doc.addImage(qrImg, 'PNG', endX(44), 24, 44, 44);
    doc.setTextColor(...hex(branding.accent));
    font('bold', 18);
    doc.text(shape(o.title), W / 2, 44, { align: 'center' });
    if (o.subtitle) {
      doc.setTextColor(100, 116, 139);
      font('normal', 10);
      doc.text(shape(o.subtitle), W / 2, 62, { align: 'center' });
    }
    doc.setDrawColor(...hex(branding.accent)).setLineWidth(1).line(M, 76, W - M, 76);

    // Footer
    doc.setDrawColor(226, 232, 240).setLineWidth(0.6).line(M, H - BOTTOM + 6, W - M, H - BOTTOM + 6);
    doc.setTextColor(100, 116, 139);
    font('normal', 8);
    run([m.footer.line, '·', m.footer.copyright], H - 30, 'start');
    run([m.labels.page, String(p), m.labels.of, String(pages)], H - 30, 'end');
    const meta = [`${m.labels.printedAt}:`, m.printedAt];
    if (m.printedBy) meta.push('·', `${m.labels.printedBy}:`, m.printedBy);
    run(meta, H - 17, 'center');
  }

  return doc.output('blob');
}
