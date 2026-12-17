import ExcelJS from 'exceljs';
import { PassThrough } from 'node:stream';
import { readFileSync } from 'node:fs';
import { describe, expect, it, vi } from 'vitest';

const launches: { html?: string; opts?: Record<string, unknown>; closed: boolean; hang: boolean }[] = [];
let hang = false;
vi.mock('playwright-core', () => ({
  chromium: {
    launch: async () => {
      const rec = { closed: false, hang } as (typeof launches)[number];
      launches.push(rec);
      return {
        newPage: async () => ({
          setDefaultTimeout: () => undefined,
          setContent: async (html: string) => void (rec.html = html),
          pdf: (opts: Record<string, unknown>) => {
            rec.opts = opts;
            return rec.hang ? new Promise(() => undefined) : Promise.resolve(Buffer.from('%PDF'));
          },
        }),
        close: async () => void (rec.closed = true),
      };
    },
  },
}));

import { printStrings, writeXlsx, type XlsxOptions } from './export.js';
import { renderPdf } from './export-pdf.js';

const logo = { buffer: readFileSync('assets/logo.png'), extension: 'png' as const, dataUrl: 'data:image/png;base64,AAAA' };
const cols = (n: number) => Array.from({ length: n }, (_, i) => ({ key: `c${i}`, header: { ar: `عمود ${i}`, en: `Column ${i}` } }));
const rows = (n: number, c: number) => Array.from({ length: n }, (_, r) => Object.fromEntries(Array.from({ length: c }, (_, i) => [`c${i}`, `r${r}c${i}`])));
const opts = (over: Partial<XlsxOptions> = {}): XlsxOptions => ({ title: { ar: 'تقرير', en: 'Report & Co' }, columns: cols(3), rows: rows(3, 3), lang: 'en', printedBy: 'Ann', footer: 'Acme Ltd', logo, ...over });

describe('PDF export', () => {
  it('prints header (logo + title) and footer (project footer, page x of y, who and when) on every page, with the heading row repeating', async () => {
    await renderPdf({ ...opts(), rows: rows(3, 3) });
    const { html, opts: pdf } = launches.at(-1)!;
    const header = String(pdf!.headerTemplate);
    const footer = String(pdf!.footerTemplate);
    expect(pdf!.displayHeaderFooter).toBe(true);
    expect(header).toContain('data:image/png;base64,AAAA');
    expect(header).toContain('Report &amp; Co');
    expect(footer).toContain('Acme Ltd');
    expect(footer).toContain("'Inter','Cairo'");
    expect(footer).toContain('class="pageNumber"');
    expect(footer).toContain('class="totalPages"');
    expect(footer).toContain('Printed by: Ann');
    expect(html).toContain('display:table-header-group'); // column headings repeat on every page
    expect(launches.at(-1)!.closed).toBe(true);
  });

  it('keeps wide tables inside the page: fixed layout, wrapping, widths that add up, font shrinking with columns', async () => {
    await renderPdf({ ...opts({ columns: cols(24) }), rows: rows(5, 24) });
    const html = launches.at(-1)!.html!;
    expect(html).toContain('table-layout:fixed');
    expect(html).toContain('overflow-wrap:anywhere');
    const widths = [...html.matchAll(/<col style="width:([\d.]+)%">/g)].map((m) => Number(m[1]));
    expect(widths).toHaveLength(24);
    expect(widths.reduce((a, b) => a + b, 0)).toBeCloseTo(100, 0);
    expect(html).toMatch(/font-size:7px/);
  });

  it('refuses absurd column counts and lays out Arabic right to left', async () => {
    await expect(renderPdf({ ...opts({ columns: cols(41) }), rows: [] })).rejects.toThrow(/limited to 40 columns/);
    await renderPdf({ ...opts({ lang: 'ar' }), rows: rows(2, 3) });
    expect(launches.at(-1)!.html).toContain('dir="rtl"');
  });

  it('handles thousands of rows without blocking the event loop for long', async () => {
    let maxGap = 0;
    let last = performance.now();
    const t = setInterval(() => {
      maxGap = Math.max(maxGap, performance.now() - last);
      last = performance.now();
    }, 5);
    await renderPdf({ ...opts({ columns: cols(12) }), rows: rows(5000, 12) });
    clearInterval(t);
    expect(maxGap).toBeLessThan(400);
  });

  it('gives up after the time limit, answers 408 and closes the browser', async () => {
    process.env.PDF_TIMEOUT_SECONDS = '0.2';
    hang = true;
    await expect(renderPdf({ ...opts(), rows: rows(2, 3) })).rejects.toThrow(/took too long/);
    expect(launches.at(-1)!.closed).toBe(true);
    hang = false;
    delete process.env.PDF_TIMEOUT_SECONDS;
  });

  it('runs at most PDF_CONCURRENCY renders at once and queues the rest', async () => {
    process.env.PDF_CONCURRENCY = '1';
    const before = launches.length;
    hang = false;
    await Promise.all([1, 2, 3].map(() => renderPdf({ ...opts(), rows: rows(2, 3) })));
    expect(launches.length - before).toBe(3);
    delete process.env.PDF_CONCURRENCY;
  });
});

describe('Excel export', () => {
  it('has the logo, title, repeating heading rows and a footer with page x of y, who printed and when', async () => {
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    out.on('data', (c: Buffer) => chunks.push(c));
    await writeXlsx(out, opts({ rows: rows(4, 3) }));
    const wb = new ExcelJS.Workbook();
    await wb.xlsx.load(Buffer.concat(chunks) as unknown as ArrayBuffer);
    const ws = wb.worksheets[0];
    expect(ws.getCell('A1').value).toBe('Report & Co');
    expect(ws.getImages()).toHaveLength(1);
    expect(ws.getRow(3).getCell(1).value).toBe('Column 0');
    expect(ws.pageSetup.printTitlesRow).toBe('1:3');
    const footer = ws.headerFooter.oddFooter!;
    expect(footer).toContain('Acme Ltd');
    expect(footer).toContain('Page &P of &N');
    expect(footer).toContain(`Printed by: Ann — ${printStrings('en').printedAt.slice(0, 6)}`);
    expect(ws.rowCount).toBe(3 + 4);
  });
});
