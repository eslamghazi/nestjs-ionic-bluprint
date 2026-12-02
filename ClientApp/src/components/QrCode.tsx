import { useEffect, useState } from 'react';
import { qr } from '../qr';

/** `<QrCode value="https://…" size={160} label="…" />` — label is the accessible description. */
export function QrCode({ value, size = 160, label }: { value: string; size?: number; label?: string }) {
  const [src, setSrc] = useState('');
  useEffect(() => {
    let live = true;
    // Rendered at 2x so it stays sharp on dense screens.
    void qr.dataUrl(value, { size: size * 2 }).then((u) => live && setSrc(u));
    return () => {
      live = false;
    };
  }, [value, size]);
  return src ? <img src={src} width={size} height={size} alt={label ?? value} className="rounded-lg bg-white p-1" /> : null;
}
