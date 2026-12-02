import { ApiError, fetchBlob, request } from '../api/fetcher';
import { exporter } from '../export';
import { saveBlob } from '../export/meta';
import i18n from '../i18n';
import { loader } from '../ui/loader';
import { modal } from '../ui/modal';
import { toast } from '../ui/toast';
import type { ImportIssue, ImportTarget } from './types';

export type { ImportIssue, ImportTarget } from './types';

/**
 * Importing runs on the server, which owns the template and the rules:
 * `importer.template(target)` downloads the Excel template, `importer.run(target, file)` uploads a filled one.
 * The server validates every row with the resource's create schema and imports all rows or none.
 */
export const importer = {
  async template({ route, title }: ImportTarget) {
    const blob = await loader.wrap(fetchBlob(`/api/${route}/import/template?lang=${i18n.language.slice(0, 2)}`));
    saveBlob(blob, `${title}-template.xlsx`);
  },

  /** Resolves with the number of rows created, or 0 when nothing was imported. */
  async run(target: ImportTarget, file: File, { onDone }: { onDone?: (created: number) => void } = {}): Promise<number> {
    try {
      const res = await loader.wrap(request(`/api/${target.route}/import`, { method: 'POST', body: file, headers: { 'Content-Type': 'application/octet-stream' } }));
      const body = (await res.json().catch(() => undefined)) as
        | { data?: { created: number }; error?: { code?: string; message?: string; details?: unknown } }
        | undefined;
      if (res.ok && body?.data) {
        toast.success(i18n.t('import.done', { count: body.data.created }));
        onDone?.(body.data.created);
        return body.data.created;
      }
      await explain(target, res.status, body?.error);
    } catch (err) {
      toast.fromError(err);
    }
    return 0;
  },
};

async function explain(target: ImportTarget, status: number, error?: { code?: string; message?: string; details?: unknown }) {
  if (error?.code === 'IMPORT_WRONG_TEMPLATE') {
    await modal.warning({ title: i18n.t('import.wrongTitle'), text: i18n.t(`import.wrong.${error.message}`, { name: target.title }) });
  } else if (error?.code === 'IMPORT_EMPTY') {
    toast.warning(i18n.t('import.empty'));
  } else if (Array.isArray(error?.details) && error.details.length) {
    const issues = error.details as ImportIssue[];
    const wantReport = await modal.confirm({
      kind: 'warning',
      title: i18n.t('import.issuesTitle', { count: issues.length }),
      text: i18n.t('import.issuesText'),
      confirmText: i18n.t('import.downloadReport'),
    });
    // A small local file built from the issues the screen already holds (not a data set).
    if (wantReport) {
      await exporter.run({
        title: i18n.t('import.reportTitle', { name: target.title }),
        columns: [
          { key: 'row', header: i18n.t('import.row'), width: 8 },
          { key: 'field', header: i18n.t('import.field'), width: 20 },
          { key: 'message', header: i18n.t('import.message'), width: 50 },
        ],
        rows: issues,
      });
    }
  } else {
    toast.fromError(new ApiError(status, error?.message ?? i18n.t('import.unreadable'), undefined, error?.code));
  }
}
