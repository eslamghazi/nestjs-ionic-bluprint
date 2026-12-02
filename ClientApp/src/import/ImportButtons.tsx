import { useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { importer, type ImportDef } from '.';

const btn =
  'rounded-xl border border-line bg-surface px-3 py-2 text-sm font-medium text-fg hover:bg-surface-2 focus-visible:outline-2 focus-visible:outline-brand-500';

/** Template download + file picker for one import type. Drop it in a table toolbar. */
export function ImportButtons<Row>({ def, route, onDone }: { def: ImportDef<Row>; route: string; onDone?: (created: number) => void }) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  return (
    <>
      <button type="button" className={btn} onClick={() => void importer.template(def)}>
        {t('import.template')}
      </button>
      <button type="button" className={btn} onClick={() => input.current?.click()}>
        {t('import.upload')}
      </button>
      <input
        ref={input}
        type="file"
        hidden
        accept=".xlsx,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = ''; // picking the same file again must still fire
          if (file) void importer.run(def, file, { route, onDone });
        }}
      />
    </>
  );
}
