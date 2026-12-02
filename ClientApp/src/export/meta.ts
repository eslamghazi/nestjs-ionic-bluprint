import { getUsersControllerMeQueryKey } from '../api/generated';
import { footerText } from '../components/footerText';
import i18n from '../i18n';
import { queryClient } from '../queryClient';
import { branding } from './branding';
import type { Cell, ExportOptions } from './types';

/** Everything both formats print around the data, resolved once so Excel and PDF cannot drift apart. */
export async function buildMeta<T>(o: ExportOptions<T>) {
  const lang = i18n.language;
  const me = queryClient.getQueryData<{ fullName?: string }>(getUsersControllerMeQueryKey());
  const now = new Date();
  return {
    title: o.title,
    subtitle: o.subtitle,
    lang,
    rtl: i18n.dir(lang) === 'rtl',
    footer: footerText(),
    printedBy: o.printedBy ?? me?.fullName ?? '',
    printedAt: now.toLocaleString(lang === 'ar' ? 'ar-EG' : 'en-GB', { dateStyle: 'medium', timeStyle: 'short' }),
    stamp: now.toISOString().slice(0, 10),
    labels: {
      printedAt: i18n.t('export.printedAt'),
      printedBy: i18n.t('export.printedBy'),
      page: i18n.t('export.page'),
      of: i18n.t('export.of'),
    },
    logos: o.logos ?? branding.logos,
  };
}
export type Meta = Awaited<ReturnType<typeof buildMeta>>;

export const cellValue = <T>(col: ExportOptions<T>['columns'][number], row: T): Cell =>
  col.value ? col.value(row) : ((row as Record<string, Cell>)[col.key] ?? '');

/** Text form of a cell, for PDF (Excel keeps real numbers and dates). */
export const cellText = (v: Cell, lang: string): string =>
  v instanceof Date ? v.toLocaleDateString(lang === 'ar' ? 'ar-EG' : 'en-GB') : v === null || v === undefined ? '' : String(v);

export const fileName = (o: { title: string; filename?: string }, stamp: string, ext: string) =>
  `${(o.filename ?? o.title).replace(/[\\/:*?"<>|]+/g, '_').trim() || 'export'}-${stamp}.${ext}`;

/** Saves a Blob through the browser. shortcut: on a native Capacitor build this should go through @capacitor/filesystem + share. */
export function saveBlob(blob: Blob, name: string) {
  const url = URL.createObjectURL(blob);
  const a = Object.assign(document.createElement('a'), { href: url, download: name });
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
}
