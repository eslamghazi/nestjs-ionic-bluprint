import { BadRequestException, RequestTimeoutException, ServiceUnavailableException } from '@nestjs/common';
import { chromium } from 'playwright-core';
import { FONT_STACK, loadFontCss } from './export-brand.js';
import { printStrings, type XlsxOptions } from './export.js';

const ESC: Record<string, string> = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const esc = (v: unknown) => String(v ?? '').replace(/[&<>"']/g, (c) => ESC[c]);

/**
 * PDF = an HTML report printed by headless Chrome, which shapes Arabic correctly.
 * Every page carries: a header (logo + title), the table's column headings (thead repeats), and a footer
 * (project footer, "Page x of y", who printed and when). Chrome fills the page numbers into the footer template.
 * Needs Chrome/Chromium: PDF_BROWSER_PATH, or the installed `chrome` channel.
 * Big reports stay inside the page and never hang the server:
 *  - table-layout fixed with column widths from the content, text wraps (never runs off the page), font shrinks with the column count;
 *  - the HTML is built in slices that yield to the event loop, so other requests keep being served;
 *  - at most PDF_CONCURRENCY (default 2) renders at once, a short queue behind them, then 503 "busy";
 *  - a hard time limit (PDF_TIMEOUT_SECONDS, default 90) closes the browser and answers 408.
 * shortcut: one browser launch per export; share a browser if exports get frequent.
 */
export const MAX_PDF_COLUMNS = 40;
const TIMEOUT_MS = () => Number(process.env.PDF_TIMEOUT_SECONDS ?? 90) * 1000;

// A tiny semaphore: Chrome uses hundreds of MB per render, so a burst of exports must wait its turn instead of exhausting memory.
let running = 0;
const waiting: (() => void)[] = [];
async function slot<T>(fn: () => Promise<T>): Promise<T> {
  const max = Number(process.env.PDF_CONCURRENCY ?? 2);
  if (running >= max) {
    if (waiting.length >= max * 5) throw new ServiceUnavailableException('Too many PDF exports at the moment: try again in a minute');
    await new Promise<void>((ok) => waiting.push(ok));
  } else running++;
  try {
    return await fn();
  } finally {
    const next = waiting.shift();
    if (next) next(); // hands the slot over without releasing it
    else running--;
  }
}

const tick = () => new Promise<void>((ok) => setImmediate(ok));
const fontFor = (cols: number) => (cols <= 8 ? 11 : cols <= 14 ? 9.5 : cols <= 20 ? 8 : cols <= 30 ? 7 : 6);

export async function renderPdf(o: Omit<XlsxOptions, 'rows'> & { rows: Record<string, unknown>[] }): Promise<Buffer> {
  if (o.columns.length > MAX_PDF_COLUMNS) throw new BadRequestException(`PDF export is limited to ${MAX_PDF_COLUMNS} columns: export Excel instead`);
  const rtl = o.lang === 'ar';
  const dir = rtl ? 'rtl' : 'ltr';
  const s = printStrings(o.lang);
  const cell = (c: XlsxOptions['columns'][number], r: Record<string, unknown>) => {
    const v = c.format ? c.format(r) : r[c.key];
    return v instanceof Date ? v.toISOString().slice(0, 10) : v;
  };

  // Column widths follow the content (header and a sample of values), within limits, so short columns don't waste space.
  const sample = o.rows.slice(0, 200);
  const weights = o.columns.map((c) => Math.min(40, Math.max(4, c.header[o.lang].length, ...sample.map((r) => String(cell(c, r) ?? '').length * 0.8))));
  const total = weights.reduce((a, b) => a + b, 0);
  const cols = weights.map((w) => `<col style="width:${((w / total) * 100).toFixed(2)}%">`).join('');
  const head = o.columns.map((c) => `<th>${esc(c.header[o.lang])}</th>`).join('');

  const fonts = await loadFontCss();
  const parts: string[] = [];
  for (let i = 0; i < o.rows.length; i += 250) {
    for (const r of o.rows.slice(i, i + 250)) parts.push(`<tr>${o.columns.map((c) => `<td>${esc(cell(c, r))}</td>`).join('')}</tr>`);
    await tick(); // let other requests run between slices
  }
  const html = `<!doctype html><html lang="${o.lang}" dir="${dir}"><head><meta charset="utf-8"><style>${fonts}
body{font-family:${FONT_STACK};font-size:${fontFor(o.columns.length)}px;color:#111;margin:0}
table{width:100%;border-collapse:collapse;table-layout:fixed}thead{display:table-header-group}tr{break-inside:avoid}
th{background:#1f2937;color:#fff;padding:4px;text-align:center;overflow-wrap:anywhere}
td{border-bottom:1px solid #ddd;padding:3px 4px;overflow-wrap:anywhere;word-break:break-word;vertical-align:top}
</style></head><body>
<table><colgroup>${cols}</colgroup><thead><tr>${head}</tr></thead><tbody>${parts.join('')}</tbody></table></body></html>`;

  // Chrome renders these two templates on every page; they cannot see the page's CSS, so everything is inline.
  const base = `width:100%;box-sizing:border-box;padding:0 10mm;font-family:${FONT_STACK};direction:${dir};-webkit-print-color-adjust:exact;`;
  const headerTemplate = `<style>${fonts}</style><div style="${base}display:flex;align-items:center;gap:10px;font-size:10px;border-bottom:1px solid #d1d5db;padding-bottom:4px">
${o.logo ? `<img src="${o.logo.dataUrl}" style="height:30px;width:30px;object-fit:contain"/>` : ''}
<span style="font-size:15px;font-weight:700;color:#111">${esc(o.title[o.lang])}</span></div>`;
  const footerTemplate = `<style>${fonts}</style><div style="${base}display:flex;align-items:center;justify-content:space-between;gap:8px;font-size:9px;color:#444;border-top:1px solid #d1d5db;padding-top:4px">
<span style="flex:1;text-align:start">${esc(o.footer)}${o.credit ? `<br/><span style="font-size:8px;color:#777">${esc(o.credit)}</span>` : ''}</span>
${o.mark ? `<img src="${o.mark}" style="height:14px;width:auto"/>` : ''}
<span style="flex:0 0 auto;font-weight:600">${esc(s.page)} <span class="pageNumber"></span> ${esc(s.of)} <span class="totalPages"></span></span>
<span style="flex:1;text-align:end">${esc(s.printedBy)}: ${esc(o.printedBy)} — ${esc(s.printedAt)}</span></div>`;

  return slot(async () => {
    const limit = TIMEOUT_MS();
    // /dev/shm is tiny in Docker and Chrome crashes on big pages without this flag.
    const browser = await chromium.launch({ args: ['--disable-dev-shm-usage'], ...(process.env.PDF_BROWSER_PATH ? { executablePath: process.env.PDF_BROWSER_PATH } : { channel: 'chrome' }) });
    let timer: NodeJS.Timeout | undefined;
    try {
      const work = (async () => {
        const page = await browser.newPage();
        page.setDefaultTimeout(limit);
        await page.setContent(html, { waitUntil: 'load', timeout: limit });
        return page.pdf({
          format: 'A4',
          printBackground: true,
          landscape: true,
          margin: { top: '22mm', bottom: '18mm', left: '10mm', right: '10mm' },
          displayHeaderFooter: true,
          headerTemplate,
          footerTemplate,
        });
      })();
      work.catch(() => undefined); // if the timeout wins, closing the browser rejects this: that is expected
      const deadline = new Promise<never>((_, reject) => {
        timer = setTimeout(() => reject(new RequestTimeoutException('The PDF took too long to build: narrow the filters or export Excel')), limit);
      });
      return await Promise.race([work, deadline]);
    } finally {
      clearTimeout(timer);
      await browser.close().catch(() => undefined); // also kills a render that is still running
    }
  });
}
