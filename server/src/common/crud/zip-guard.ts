/**
 * Reads a ZIP's central directory (xlsx files are ZIPs) and returns the declared uncompressed sizes,
 * without inflating anything. Used to refuse "zip bombs" before ExcelJS expands them in memory.
 * Returns null when the buffer is not a readable ZIP.
 */
export function zipUncompressedSizes(buf: Buffer): number[] | null {
  // End of central directory: signature 0x06054b50, within the last 64 KiB + 22 bytes.
  const min = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--) {
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  }
  if (eocd < 0) return null;
  const entries = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);
  const sizes: number[] = [];
  for (let n = 0; n < entries; n++) {
    if (p + 46 > buf.length || buf.readUInt32LE(p) !== 0x02014b50) return null;
    const size = buf.readUInt32LE(p + 24);
    // 0xFFFFFFFF means ZIP64: the real size is elsewhere and can be anything; treat it as too big.
    sizes.push(size === 0xffffffff ? Number.MAX_SAFE_INTEGER : size);
    p += 46 + buf.readUInt16LE(p + 28) + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
  }
  return sizes;
}
