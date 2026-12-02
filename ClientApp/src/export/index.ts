import { fetchBlob } from '../api/fetcher';
import { toast } from '../ui/toast';
import { loader } from '../ui/loader';
import i18n from '../i18n';
import { buildMeta, fileName, saveBlob } from './meta';
import type { ExportOptions } from './types';

export type { Column, ExportOptions } from './types';

export type ExportFormat = 'xlsx' | 'pdf';

/** What the list endpoint takes, minus paging: the file is exactly the table's current view. */
export interface ExportRequest {
  /** API route of the resource, e.g. 'users'. */
  resource: string;
  query?: { search?: string; sort?: string; filters?: string };
  /** Export only these rows (the table's selection). */
  ids?: string[];
}

const saveFailed = (err: unknown) => {
  console.error(err);
  toast.error(i18n.t('export.failed'));
  return false;
};

/**
 * Data exports run on the server: `exporter.download('pdf', { resource: 'users', query: table.params })`.
 * `run` builds a small file in the browser from rows the screen already holds (e.g. the import issue report).
 */
export const exporter = {
  /** Asks the server for the file, saves it, and reports failure with a toast. Resolves true on success. */
  async download(format: ExportFormat, o: ExportRequest): Promise<boolean> {
    try {
      const qs = new URLSearchParams({ format, lang: i18n.language.slice(0, 2) });
      for (const [k, v] of Object.entries(o.query ?? {})) if (v) qs.set(k, v);
      if (o.ids?.length) qs.set('ids', o.ids.join(','));
      const blob = await loader.wrap(fetchBlob(`/api/${o.resource}/export?${qs}`));
      saveBlob(blob, `${o.resource}-${new Date().toISOString().slice(0, 10)}.${format}`);
      return true;
    } catch (err) {
      return saveFailed(err);
    }
  },

  async build<T>(o: ExportOptions<T>): Promise<Blob> {
    return (await import('./xlsx')).buildXlsx(o);
  },

  /** Local Excel file. Not for data sets: those go through `download`. */
  async run<T>(o: ExportOptions<T>): Promise<boolean> {
    try {
      const blob = await loader.wrap(this.build(o));
      const { stamp } = await buildMeta(o);
      saveBlob(blob, fileName(o, stamp, 'xlsx'));
      return true;
    } catch (err) {
      return saveFailed(err);
    }
  },
};
