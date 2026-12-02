import QRCode from 'qrcode';

interface QrOptions {
  /** Pixel width of the PNG. */
  size?: number;
  margin?: number;
  dark?: string;
  light?: string;
}

const opts = (o: QrOptions) => ({
  width: o.size ?? 256,
  margin: o.margin ?? 1,
  errorCorrectionLevel: 'M' as const,
  color: { dark: o.dark ?? '#000000', light: o.light ?? '#ffffff' },
});

/** One place to make QR codes: a data URL for <img> and PDFs, or SVG markup. */
export const qr = {
  dataUrl: (text: string, o: QrOptions = {}) => QRCode.toDataURL(text, opts(o)),
  svg: (text: string, o: QrOptions = {}) => QRCode.toString(text, { ...opts(o), type: 'svg' }),
};
