const MB = 1024 * 1024;

/**
 * The category is the first sub-folder and says what a file IS. To add one: add a line here.
 * Extensions come from the MIME type, never from the uploaded name.
 */
export const FILE_CATEGORIES = {
  avatars: { maxBytes: 2 * MB, mimes: ['image/png', 'image/jpeg', 'image/webp'] },
  images: { maxBytes: 10 * MB, mimes: ['image/png', 'image/jpeg', 'image/webp', 'image/gif'] },
  documents: {
    maxBytes: 20 * MB,
    mimes: [
      'application/pdf',
      'text/plain',
      'text/csv',
      'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    ],
  },
} as const;

export type FileCategory = keyof typeof FILE_CATEGORIES;
export const CATEGORY_NAMES = Object.keys(FILE_CATEGORIES) as [FileCategory, ...FileCategory[]];

export const EXT_BY_MIME: Record<string, string> = {
  'image/png': '.png',
  'image/jpeg': '.jpg',
  'image/webp': '.webp',
  'image/gif': '.gif',
  'application/pdf': '.pdf',
  'text/plain': '.txt',
  'text/csv': '.csv',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
};
