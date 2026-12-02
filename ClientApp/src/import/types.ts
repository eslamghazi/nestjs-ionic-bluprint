/** Which server resource to import into; `title` names it in messages and file names. */
export interface ImportTarget {
  /** Resource route with `import` enabled in createCrudController, e.g. 'users'. */
  route: string;
  title: string;
}

export interface ImportIssue {
  /** Spreadsheet row number, as the user sees it. */
  row: number;
  field: string;
  message: string;
}
