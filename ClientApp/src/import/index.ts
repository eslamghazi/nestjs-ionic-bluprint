import { fetcher } from '../api/fetcher';
import { exporter } from '../export';
import { fileName, saveBlob } from '../export/meta';
import i18n from '../i18n';
import { loader } from '../ui/loader';
import { modal } from '../ui/modal';
import { toast } from '../ui/toast';
import type { ImportDef } from './types';

export type { ImportDef, ImportField, ImportIssue } from './types';

interface RunOptions {
  /** Server resource with a `POST /api/<route>/bulk` (every createCrudController has one). */
  route: string;
  onDone?: (created: number) => void;
}

/**
 * The only way to import: `importer.template(def)` hands out the Excel template,
 * `importer.run(def, file, { route })` checks a filled one and uploads it.
 * exceljs loads on first use.
 */
export const importer = {
  async template(def: ImportDef) {
    const { buildTemplate } = await import('./template');
    const blob = await loader.wrap(buildTemplate(def, i18n.dir() === 'rtl'));
    saveBlob(blob, fileName({ title: `${def.title}-template` }, new Date().toISOString().slice(0, 10), 'xlsx'));
  },

  /** Resolves with the number of rows created, or 0 when nothing was imported. */
  async run<Row>(def: ImportDef<Row>, file: File, { route, onDone }: RunOptions): Promise<number> {
    const { parseImport, WrongTemplateError } = await import('./parse');

    let result;
    try {
      result = await loader.wrap(parseImport(def, file));
    } catch (err) {
      if (err instanceof WrongTemplateError) {
        await modal.warning({ title: i18n.t('import.wrongTitle'), text: i18n.t(`import.wrong.${err.reason}`, { name: def.title }) });
      } else toast.error(i18n.t('import.unreadable'));
      return 0;
    }

    // All-or-nothing: a file with any bad row imports nothing, and the report says exactly where.
    if (result.issues.length) {
      const wantReport = await modal.confirm({
        kind: 'warning',
        title: i18n.t('import.issuesTitle', { count: result.issues.length }),
        text: i18n.t('import.issuesText'),
        confirmText: i18n.t('import.downloadReport'),
      });
      if (wantReport) {
        await exporter.run('xlsx', {
          title: i18n.t('import.reportTitle', { name: def.title }),
          columns: [
            { key: 'row', header: i18n.t('import.row'), width: 8 },
            { key: 'field', header: i18n.t('import.field'), width: 20 },
            { key: 'message', header: i18n.t('import.message'), width: 50 },
          ],
          rows: result.issues,
        });
      }
      return 0;
    }
    if (!result.rows.length) {
      toast.warning(i18n.t('import.empty'));
      return 0;
    }

    const ok = await modal.confirm({
      kind: 'info',
      title: i18n.t('import.confirmTitle'),
      text: i18n.t('import.confirmText', { count: result.rows.length }),
      confirmText: i18n.t('import.start'),
    });
    if (!ok) return 0;

    try {
      const { created } = await loader.wrap(
        fetcher<{ created: number }>(`/api/${route}/bulk`, { method: 'POST', body: JSON.stringify({ items: result.rows }) }),
      );
      toast.success(i18n.t('import.done', { count: created }));
      onDone?.(created);
      return created;
    } catch (err) {
      toast.fromError(err);
      return 0;
    }
  },
};
