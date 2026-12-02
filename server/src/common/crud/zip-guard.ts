import { inflateRawSync } from 'node:zlib';

export type ZipCheck = 'ok' | 'notZip' | 'tooLarge';

/**
 * Inflates every entry of a ZIP (xlsx files are ZIPs) with a hard output cap, counting the real bytes,
 * before ExcelJS sees it. Declared sizes are never trusted: an entry whose real size differs from what its
 * directory record says is refused too, so ExcelJS cannot read something other than what was measured.
 * Only "stored" and "deflate" entries are accepted (that is all an xlsx uses); ZIP64 is refused.
 */
export function checkZip(buf: Buffer, maxTotalBytes: number): ZipCheck {
  try {
    // End of central directory: signature 0x06054b50, within the last 64 KiB + 22 bytes.
    let eocd = -1;
    for (let i = buf.length - 22, min = Math.max(0, buf.length - 65_557); i >= min; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) return 'notZip';
    const entries = buf.readUInt16LE(eocd + 10);
    let p = buf.readUInt32LE(eocd + 16);
    let total = 0;

    for (let n = 0; n < entries; n++) {
      if (buf.readUInt32LE(p) !== 0x02014b50) return 'notZip';
      const method = buf.readUInt16LE(p + 10);
      const compressed = buf.readUInt32LE(p + 20);
      const declared = buf.readUInt32LE(p + 24);
      const local = buf.readUInt32LE(p + 42);
      if (compressed === 0xffffffff || declared === 0xffffffff || local === 0xffffffff) return 'tooLarge'; // ZIP64
      if (buf.readUInt32LE(local) !== 0x04034b50) return 'notZip';
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      const data = buf.subarray(start, start + compressed);
      if (data.length !== compressed) return 'notZip';

      const room = maxTotalBytes - total;
      let real: number;
      if (method === 0) real = data.length;
      else if (method === 8) {
        try {
          real = inflateRawSync(data, { maxOutputLength: room + 1 }).length;
        } catch (err) {
          if ((err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError) return 'tooLarge';
          return 'notZip';
        }
      } else return 'notZip';

      if (real !== declared) return 'notZip';
      total += real;
      if (total > maxTotalBytes) return 'tooLarge';
      p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    }
    return 'ok';
  } catch {
    return 'notZip'; // any out-of-range read: truncated or malformed archive
  }
}
