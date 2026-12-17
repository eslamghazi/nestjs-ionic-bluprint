import { BadRequestException } from '@nestjs/common';
import { PassThrough, Readable } from 'node:stream';
import { EXPORT_ROW_CAP, PDF_ROW_CAP, writeXlsx, type ExportColumn, type ExportQuery } from './export.js';
import { loadLogo, loadMark, MAKER_CREDIT } from './export-brand.js';
import { renderPdf } from './export-pdf.js';

type Text = { ar: string; en: string };

export interface ExportJob {
  title: Text;
  columns: ExportColumn[];
  printedBy: string;
  footer: Text;
}

/**
 * One export pipeline for every resource: fetch the rows of the current view (the caller's query, no paging),
 * write them as xlsx (streamed) or pdf, and call `onDone(rowCount)` once the file is complete (for the audit log).
 * The PDF cap is checked before any browser starts, so a too-big request is a clean 400.
 */
export async function exportStream(
  q: ExportQuery,
  fetchRows: (cap: number) => Promise<Record<string, unknown>[]>,
  job: ExportJob,
  onDone: (rows: number) => Promise<void>,
): Promise<Readable> {
  const pdf = q.format === 'pdf';
  const rows = await fetchRows(pdf ? PDF_ROW_CAP + 1 : EXPORT_ROW_CAP);
  if (pdf && rows.length > PDF_ROW_CAP) {
    throw new BadRequestException(`PDF export is limited to ${PDF_ROW_CAP} rows: narrow the filters or export Excel`);
  }
  const opts = { title: job.title, columns: job.columns, rows, lang: q.lang, printedBy: job.printedBy, footer: job.footer[q.lang], logo: await loadLogo(), credit: MAKER_CREDIT[q.lang], mark: await loadMark() };
  if (pdf) {
    const buf = await renderPdf(opts);
    await onDone(rows.length);
    return Readable.from(buf);
  }
  const out = new PassThrough();
  writeXlsx(out, opts).then(() => onDone(rows.length), (e) => out.destroy(e));
  return out;
}
