export type Cell = string | number | boolean | Date | null | undefined;

export interface Column<T> {
  /** Property read from the row unless `value` is given. */
  key: string;
  header: string;
  /** Excel column width in characters; PDF columns share the page width by this weight. */
  width?: number;
  value?: (row: T) => Cell;
  align?: 'start' | 'center' | 'end';
}

export interface ExportOptions<T> {
  /** Shown in the file's header and used for the file name. */
  title: string;
  subtitle?: string;
  filename?: string;
  columns: Column<T>[];
  rows: T[];
  orientation?: 'portrait' | 'landscape';
  /** Defaults to the signed-in user's name. */
  printedBy?: string;
  /** Optional text (e.g. a verification URL) printed as a QR code in the header. */
  qr?: string;
  /** Overrides branding.logos for this file. */
  logos?: string[];
}
