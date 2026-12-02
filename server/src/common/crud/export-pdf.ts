import { chromium } from 'playwright-core';
import type { XlsxOptions } from './export.js';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

/**
 * PDF = an HTML report printed by headless Chrome, which shapes Arabic and numbers pages "x / N" correctly.
 * Needs Chrome/Chromium: PDF_BROWSER_PATH, or the installed `chrome` channel.
 * shortcut: one browser launch per export; share a browser or queue exports if they get frequent.
 */
export async function renderPdf(o: Omit<XlsxOptions, 'rows'> & { rows: Record<string, unknown>[] }): Promise<Buffer> {
  const rtl = o.lang === 'ar';
  const dir = rtl ? 'rtl' : 'ltr';
  const printedAt = new Intl.DateTimeFormat(rtl ? 'ar-EG' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }).format(new Date());
  const cell = (c: XlsxOptions['columns'][number], r: Record<string, unknown>) => {
    const v = c.format ? c.format(r) : r[c.key];
    return v instanceof Date ? v.toISOString().slice(0, 10) : v;
  };
  const head = o.columns.map((c) => `<th>${esc(c.header[o.lang])}</th>`).join('');
  const body = o.rows.map((r) => `<tr>${o.columns.map((c) => `<td>${esc(cell(c, r))}</td>`).join('')}</tr>`).join('');
  const html = `<!doctype html><html lang="${o.lang}" dir="${dir}"><head><meta charset="utf-8"><style>
body{font-family:'Segoe UI',Tahoma,Arial,sans-serif;font-size:11px;color:#111}
h1{font-size:18px;margin:0 0 4px}.meta{color:#555;margin-bottom:10px}
table{width:100%;border-collapse:collapse}thead{display:table-header-group}tr{break-inside:avoid}
th{background:#1f2937;color:#fff;padding:5px;text-align:center}td{border-bottom:1px solid #ddd;padding:4px 5px}
</style></head><body><h1>${esc(o.title[o.lang])}</h1>
<div class="meta">${esc(rtl ? 'طُبع بواسطة' : 'Printed by')}: ${esc(o.printedBy)} — ${esc(printedAt)}</div>
<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table></body></html>`;

  const browser = await chromium.launch(process.env.PDF_BROWSER_PATH ? { executablePath: process.env.PDF_BROWSER_PATH } : { channel: 'chrome' });
  try {
    const page = await browser.newPage();
    await page.setContent(html);
    const style = 'font-size:9px;width:100%;text-align:center;color:#555;font-family:Arial,sans-serif;';
    return await page.pdf({
      format: 'A4',
      printBackground: true,
      landscape: true,
      margin: { top: '12mm', bottom: '16mm', left: '10mm', right: '10mm' },
      displayHeaderFooter: true,
      headerTemplate: '<span></span>',
      footerTemplate: `<div style="${style}" dir="${dir}">${esc(o.footer)} — <span class="pageNumber"></span> / <span class="totalPages"></span></div>`,
    });
  } finally {
    await browser.close();
  }
}
