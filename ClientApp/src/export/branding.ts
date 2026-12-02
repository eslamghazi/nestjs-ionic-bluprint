/**
 * Printed identity. Logos are raster (PNG/JPG) files from /public: PDF cannot embed SVG.
 * The first logo sits at the start edge of the header, the second (if any) at the end edge.
 */
export const branding = {
  logos: ['/pwa-192x192.png'] as string[],
  /** Accent used for table headers in both formats. */
  accent: '#4f46e5',
};

const cache = new Map<string, Promise<string | null>>();

/** Logo as a data URL, or null when it cannot be loaded (a missing logo must not block an export). */
export function loadImage(url: string): Promise<string | null> {
  let p = cache.get(url);
  if (!p) {
    p = fetch(url)
      .then((r) => (r.ok ? r.blob() : Promise.reject(new Error(String(r.status)))))
      .then(
        (b) =>
          new Promise<string>((res, rej) => {
            const fr = new FileReader();
            fr.onload = () => res(String(fr.result));
            fr.onerror = () => rej(fr.error);
            fr.readAsDataURL(b);
          }),
      )
      .catch(() => null);
    cache.set(url, p);
  }
  return p;
}
