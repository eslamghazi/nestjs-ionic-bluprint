import { toast } from '../ui/toast';
import { loader } from '../ui/loader';
import i18n from '../i18n';
import { buildMeta, fileName, saveBlob } from './meta';
import type { ExportOptions } from './types';

export type { Column, ExportOptions } from './types';

export type ExportFormat = 'xlsx' | 'pdf';

/**
 * The only way to export in this app: `exporter.run('pdf', { title, columns, rows })`.
 * exceljs and jsPDF load on first use, so they cost nothing until someone exports.
 */
export const exporter = {
  async build<T>(format: ExportFormat, o: ExportOptions<T>): Promise<Blob> {
    return format === 'xlsx' ? (await import('./xlsx')).buildXlsx(o) : (await import('./pdf')).buildPdf(o);
  },

  /** Builds, downloads, and reports failure with a toast. Resolves true on success. */
  async run<T>(format: ExportFormat, o: ExportOptions<T>): Promise<boolean> {
    try {
      const blob = await loader.wrap(this.build(format, o));
      const { stamp } = await buildMeta(o);
      saveBlob(blob, fileName(o, stamp, format));
      return true;
    } catch (err) {
      console.error(err);
      toast.error(i18n.t('export.failed'));
      return false;
    }
  },
};
