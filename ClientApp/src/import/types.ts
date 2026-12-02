import type { ZodType } from 'zod';

export interface ImportField {
  /** Property name on the row object. Part of the template's signature: renaming it invalidates old templates. */
  key: string;
  /** Column title shown in the template (in the language it was downloaded in). */
  header: string;
  type?: 'text' | 'number' | 'date' | 'boolean' | 'list';
  required?: boolean;
  /** Turns the column into a dropdown in Excel and is checked again on upload. */
  options?: string[];
  /** Shown as a note on the header cell. */
  example?: string | number;
  width?: number;
}

/**
 * One import type = one definition = one template.
 * `schema` is the same Zod schema the server uses to create the row, so the file is checked
 * here for a fast, row-by-row report and again on the server for safety.
 */
export interface ImportDef<Row = unknown> {
  /** Stable id stamped into the template, e.g. 'users'. A file from another import type is refused. */
  id: string;
  /** Bump when the columns change: older templates are then refused with a clear message. */
  version: number;
  title: string;
  /** Short instructions printed on the template's first row. */
  instructions?: string;
  fields: ImportField[];
  schema: ZodType<Row>;
  /** A field that must be unique inside the file (e.g. 'email'). */
  uniqueBy?: string;
  /** Default 1000, which is also the server's limit per request. */
  maxRows?: number;
}

export interface ImportIssue {
  /** Spreadsheet row number, as the user sees it. */
  row: number;
  field: string;
  message: string;
}

export interface ParseResult<Row> {
  rows: Row[];
  issues: ImportIssue[];
  /** Non-empty data rows read. */
  total: number;
}
