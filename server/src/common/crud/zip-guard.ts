import { crc32, inflateRawSync } from 'node:zlib';

export type ZipRebuild = { ok: true; zip: Buffer } | { ok: false; reason: 'notZip' | 'tooLarge' };

const MAX_ENTRIES = 1000;

/**
 * Turns an uploaded xlsx (a ZIP) into a fresh, trusted ZIP before any parser sees it.
 *
 * 1. Reads the archive strictly and refuses anything ambiguous: a single disk, matching entry counts,
 *    central directory ending exactly at the end record, no data after the end record, no ZIP64.
 * 2. Inflates every entry with a hard output cap, counting real bytes (declared sizes are never trusted)
 *    and refuses entries whose real size or CRC differ from their record.
 * 3. Writes a brand-new ZIP of "stored" entries from exactly those bytes.
 *
 * ExcelJS only ever loads the rebuilt archive, so it cannot read anything other than what was measured,
 * whatever tricks the original used.
 */
export function rebuildZip(buf: Buffer, maxTotalBytes: number): ZipRebuild {
  const no = (reason: 'notZip' | 'tooLarge'): ZipRebuild => ({ ok: false, reason });
  try {
    // End of central directory record, searched backwards within the last 64 KiB + 22 bytes.
    let eocd = -1;
    for (let i = buf.length - 22, min = Math.max(0, buf.length - 65_557); i >= min; i--) {
      if (buf.readUInt32LE(i) === 0x06054b50) {
        eocd = i;
        break;
      }
    }
    if (eocd < 0) return no('notZip');
    const disk = buf.readUInt16LE(eocd + 4);
    const cdDisk = buf.readUInt16LE(eocd + 6);
    const onDisk = buf.readUInt16LE(eocd + 8);
    const entries = buf.readUInt16LE(eocd + 10);
    const cdSize = buf.readUInt32LE(eocd + 12);
    const cdOffset = buf.readUInt32LE(eocd + 16);
    const comment = buf.readUInt16LE(eocd + 20);
    if (disk !== 0 || cdDisk !== 0 || onDisk !== entries) return no('notZip');
    if (entries === 0xffff || cdSize === 0xffffffff || cdOffset === 0xffffffff) return no('tooLarge'); // ZIP64
    if (eocd >= 20 && buf.readUInt32LE(eocd - 20) === 0x07064b50) return no('tooLarge'); // ZIP64 locator
    if (cdOffset + cdSize !== eocd || eocd + 22 + comment !== buf.length) return no('notZip');
    if (entries === 0 || entries > MAX_ENTRIES) return no('notZip');

    const files: { name: Buffer; data: Buffer }[] = [];
    const seen = new Set<string>();
    let total = 0;
    let p = cdOffset;
    for (let n = 0; n < entries; n++) {
      if (buf.readUInt32LE(p) !== 0x02014b50) return no('notZip');
      const method = buf.readUInt16LE(p + 10);
      const crc = buf.readUInt32LE(p + 16);
      const compressed = buf.readUInt32LE(p + 20);
      const declared = buf.readUInt32LE(p + 24);
      const nameLen = buf.readUInt16LE(p + 28);
      const local = buf.readUInt32LE(p + 42);
      if (compressed === 0xffffffff || declared === 0xffffffff || local === 0xffffffff) return no('tooLarge');
      const name = Buffer.from(buf.subarray(p + 46, p + 46 + nameLen));
      if (seen.has(name.toString('latin1'))) return no('notZip'); // duplicate names: which one would a parser pick?
      seen.add(name.toString('latin1'));
      if (local >= cdOffset || buf.readUInt32LE(local) !== 0x04034b50) return no('notZip');
      const start = local + 30 + buf.readUInt16LE(local + 26) + buf.readUInt16LE(local + 28);
      if (start + compressed > cdOffset) return no('notZip');
      const raw = buf.subarray(start, start + compressed);

      const room = maxTotalBytes - total;
      let data: Buffer;
      if (method === 0) data = Buffer.from(raw);
      else if (method === 8) {
        try {
          data = inflateRawSync(raw, { maxOutputLength: Math.max(0, room) + 1 });
        } catch (err) {
          return (err as { code?: string }).code === 'ERR_BUFFER_TOO_LARGE' || err instanceof RangeError ? no('tooLarge') : no('notZip');
        }
      } else return no('notZip');
      if (data.length > room) return no('tooLarge');
      if (data.length !== declared || crc32(data) !== crc) return no('notZip');
      total += data.length;
      files.push({ name, data });
      p += 46 + nameLen + buf.readUInt16LE(p + 30) + buf.readUInt16LE(p + 32);
    }
    if (p !== eocd) return no('notZip');
    return { ok: true, zip: writeStoredZip(files) };
  } catch {
    return no('notZip'); // any out-of-range read: truncated or malformed archive
  }
}

/** A minimal ZIP of uncompressed entries (method 0), no comment, no extra fields. */
function writeStoredZip(files: { name: Buffer; data: Buffer }[]): Buffer {
  const parts: Buffer[] = [];
  const directory: Buffer[] = [];
  let offset = 0;
  for (const f of files) {
    const crc = crc32(f.data);
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(20, 4); // version needed
    local.writeUInt32LE(crc, 14);
    local.writeUInt32LE(f.data.length, 18);
    local.writeUInt32LE(f.data.length, 22);
    local.writeUInt16LE(f.name.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(20, 4);
    central.writeUInt16LE(20, 6);
    central.writeUInt32LE(crc, 16);
    central.writeUInt32LE(f.data.length, 20);
    central.writeUInt32LE(f.data.length, 24);
    central.writeUInt16LE(f.name.length, 28);
    central.writeUInt32LE(offset, 42);
    parts.push(local, f.name, f.data);
    directory.push(central, f.name);
    offset += 30 + f.name.length + f.data.length;
  }
  const dir = Buffer.concat(directory);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(files.length, 8);
  end.writeUInt16LE(files.length, 10);
  end.writeUInt32LE(dir.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...parts, dir, end]);
}
