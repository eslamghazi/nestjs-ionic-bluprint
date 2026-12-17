import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

export interface Logo {
  buffer: Buffer;
  extension: 'png' | 'jpeg';
  /** `data:` URL for HTML (the PDF header). */
  dataUrl: string;
}

let cached: Promise<Logo | null> | undefined;

/**
 * The project's logo for printed files: `EXPORT_LOGO_PATH` (PNG or JPG), default `assets/logo.png` next to package.json.
 * Raster only (PDF headers and Excel cannot embed SVG). A missing file just means no logo: an export must never fail for it.
 */
export function loadLogo(): Promise<Logo | null> {
  cached ??= (async () => {
    try {
      const path = resolve(process.env.EXPORT_LOGO_PATH || 'assets/logo.png');
      const buffer = await readFile(path);
      const extension = /\.jpe?g$/i.test(path) ? 'jpeg' : 'png';
      return { buffer, extension, dataUrl: `data:image/${extension};base64,${buffer.toString('base64')}` };
    } catch {
      return null;
    }
  })();
  return cached;
}

/** Who built the system: printed under the project footer on every exported file, and shown in the app's footer. */
export const MAKER_CREDIT = {
  ar: 'صُنع بواسطة م. إسلام جمال غازي · مشغل بواسطة CalaixAI',
  en: 'Built by Eng. Eslam Gamal Ghazi · Powered by CalaixAI',
} as const;

let mark: Promise<string | null> | undefined;

/** The maker's wordmark (dark lettering, for white paper) as a `data:` URL, or null if the file is missing (an export never fails for it). */
export function loadMark(): Promise<string | null> {
  mark ??= readFile(resolve('assets/brand/calaix-wordmark-light.svg')).then((b) => `data:image/svg+xml;base64,${b.toString('base64')}`, () => null);
  return mark;
}

let fontCss: Promise<string> | undefined;

/**
 * Inter (Latin) and Cairo (Arabic) as inline @font-face rules, so a PDF looks the same on every server (headless Chrome has no web access
 * and the server may have neither font installed). Inter has no Arabic glyphs, so Arabic text falls through to Cairo per character.
 * A missing file only drops that font: the stack still ends in system fonts.
 */
export function loadFontCss(): Promise<string> {
  fontCss ??= (async () => {
    const face = async (family: string, file: string) => {
      try {
        const b64 = (await readFile(resolve('assets/fonts', file))).toString('base64');
        return `@font-face{font-family:'${family}';font-weight:100 900;src:url(data:font/woff2;base64,${b64}) format('woff2')}`;
      } catch {
        return '';
      }
    };
    return (await face('Inter', 'inter-latin-wght-normal.woff2')) + (await face('Cairo', 'cairo-arabic-wght-normal.woff2'));
  })();
  return fontCss;
}

/** The one font stack every printed file uses. */
export const FONT_STACK = "'Inter','Cairo','Segoe UI',Tahoma,Arial,sans-serif";
