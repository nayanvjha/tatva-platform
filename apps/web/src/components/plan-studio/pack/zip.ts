/**
 * BF-160 (D-BF-1600, REVIEW): a small store-only ZIP writer, so the architect pack needs no ZIP
 * library. Every entry is stored without compression (method 0) with its CRC-32 and a UTF-8 file
 * name (general purpose flag bit 11), which every system unzip tool, Windows Explorer and macOS
 * Archive Utility open. No ZIP64: the pack stays far below 65,535 entries and 4 GB, and the writer
 * refuses anything bigger rather than writing a broken file. Pure: no DOM, no clock (the caller
 * passes the date written on every entry).
 *
 * `readZip` reads back what `zipStore` writes (stored entries only), for tests and checks.
 */

export interface ZipEntry {
  /** A relative path with forward slashes: `drawings/home-ground-floor.svg`. */
  path: string;
  data: Uint8Array | string;
}

const LOCAL_SIG = 0x04034b50;
const CENTRAL_SIG = 0x02014b50;
const END_SIG = 0x06054b50;
const VERSION = 20;
/** General purpose bit 11: the file name is UTF-8. */
const UTF8_FLAG = 0x0800;
const MAX_ENTRIES = 0xffff;
const MAX_BYTES = 0xffffffff;

let table: Uint32Array | null = null;
function crcTable(): Uint32Array {
  if (table) return table;
  table = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
}

/** CRC-32 (IEEE 802.3, the ZIP checksum) of `data`, as an unsigned number. */
export function crc32(data: Uint8Array): number {
  const t = crcTable();
  let c = 0xffffffff;
  for (let i = 0; i < data.length; i++) c = t[(c ^ data[i]!) & 0xff]! ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

/**
 * True when `path` is safe inside a ZIP: relative, forward slashes only, no empty, `.` or `..`
 * part, no drive letter and no control characters. The writer refuses any other path.
 */
export function isSafeZipPath(path: string): boolean {
  if (!path || path.length > 240) return false;
  if (path.startsWith('/') || path.includes('\\') || path.includes(':')) return false;
  // eslint-disable-next-line no-control-regex
  if (/[\u0000-\u001f\u007f]/.test(path)) return false;
  return path.split('/').every((part) => part !== '' && part !== '.' && part !== '..');
}

/** MS-DOS time and date words for `d` (local time; 2-second steps; 1980 at the earliest). */
export function dosDateTime(d: Date): { time: number; date: number } {
  const year = Math.max(1980, d.getFullYear());
  return {
    time: (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2),
    date: ((year - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate(),
  };
}

const utf8 = (s: string) => new TextEncoder().encode(s);

/** The ZIP of `entries`, in the order given. Throws on an unsafe or repeated path. */
export function zipStore(entries: readonly ZipEntry[], when: Date): Uint8Array {
  if (entries.length > MAX_ENTRIES) throw new Error('Too many files for one ZIP.');
  const { time, date } = dosDateTime(when);
  const seen = new Set<string>();
  const locals: Uint8Array[] = [];
  const centrals: Uint8Array[] = [];
  let offset = 0;
  for (const e of entries) {
    if (!isSafeZipPath(e.path)) throw new Error(`Unsafe path in ZIP: ${JSON.stringify(e.path)}`);
    if (seen.has(e.path)) throw new Error(`Repeated path in ZIP: ${e.path}`);
    seen.add(e.path);
    const name = utf8(e.path);
    const data = typeof e.data === 'string' ? utf8(e.data) : e.data;
    if (data.length > MAX_BYTES || offset > MAX_BYTES) throw new Error('ZIP too large.');
    const crc = crc32(data);

    const local = new Uint8Array(30 + name.length + data.length);
    const lv = new DataView(local.buffer);
    lv.setUint32(0, LOCAL_SIG, true);
    lv.setUint16(4, VERSION, true);
    lv.setUint16(6, UTF8_FLAG, true);
    lv.setUint16(8, 0, true);
    lv.setUint16(10, time, true);
    lv.setUint16(12, date, true);
    lv.setUint32(14, crc, true);
    lv.setUint32(18, data.length, true);
    lv.setUint32(22, data.length, true);
    lv.setUint16(26, name.length, true);
    lv.setUint16(28, 0, true);
    local.set(name, 30);
    local.set(data, 30 + name.length);
    locals.push(local);

    const central = new Uint8Array(46 + name.length);
    const cv = new DataView(central.buffer);
    cv.setUint32(0, CENTRAL_SIG, true);
    cv.setUint16(4, VERSION, true);
    cv.setUint16(6, VERSION, true);
    cv.setUint16(8, UTF8_FLAG, true);
    cv.setUint16(10, 0, true);
    cv.setUint16(12, time, true);
    cv.setUint16(14, date, true);
    cv.setUint32(16, crc, true);
    cv.setUint32(20, data.length, true);
    cv.setUint32(24, data.length, true);
    cv.setUint16(28, name.length, true);
    // Extra field, comment, disk number, internal and external attributes: all zero.
    cv.setUint32(42, offset, true);
    central.set(name, 46);
    centrals.push(central);
    offset += local.length;
  }
  const cdSize = centrals.reduce((n, c) => n + c.length, 0);
  if (offset + cdSize > MAX_BYTES) throw new Error('ZIP too large.');
  const end = new Uint8Array(22);
  const ev = new DataView(end.buffer);
  ev.setUint32(0, END_SIG, true);
  ev.setUint16(8, entries.length, true);
  ev.setUint16(10, entries.length, true);
  ev.setUint32(12, cdSize, true);
  ev.setUint32(16, offset, true);
  const out = new Uint8Array(offset + cdSize + end.length);
  let at = 0;
  for (const part of [...locals, ...centrals, end]) {
    out.set(part, at);
    at += part.length;
  }
  return out;
}

export interface ReadZipEntry {
  path: string;
  data: Uint8Array;
  crc: number;
  utf8: boolean;
}

/** Reads a stored-only ZIP (as `zipStore` writes it). Throws on a bad signature or CRC. */
export function readZip(bytes: Uint8Array): ReadZipEntry[] {
  const v = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  let end = -1;
  for (let i = bytes.length - 22; i >= 0; i--) {
    if (v.getUint32(i, true) === END_SIG) {
      end = i;
      break;
    }
  }
  if (end < 0) throw new Error('Not a ZIP: no end record.');
  const count = v.getUint16(end + 10, true);
  let p = v.getUint32(end + 16, true);
  const out: ReadZipEntry[] = [];
  const dec = new TextDecoder('utf-8', { fatal: true });
  for (let i = 0; i < count; i++) {
    if (v.getUint32(p, true) !== CENTRAL_SIG) throw new Error('Bad central directory.');
    const flags = v.getUint16(p + 8, true);
    const method = v.getUint16(p + 10, true);
    const crc = v.getUint32(p + 16, true);
    const size = v.getUint32(p + 20, true);
    const nameLen = v.getUint16(p + 28, true);
    const extraLen = v.getUint16(p + 30, true);
    const commentLen = v.getUint16(p + 32, true);
    const localAt = v.getUint32(p + 42, true);
    const path = dec.decode(bytes.subarray(p + 46, p + 46 + nameLen));
    if (method !== 0) throw new Error('Only stored entries are read.');
    if (v.getUint32(localAt, true) !== LOCAL_SIG) throw new Error('Bad local header.');
    const lName = v.getUint16(localAt + 26, true);
    const lExtra = v.getUint16(localAt + 28, true);
    const start = localAt + 30 + lName + lExtra;
    const data = bytes.slice(start, start + size);
    if (crc32(data) !== crc) throw new Error(`CRC mismatch for ${path}.`);
    out.push({ path, data, crc, utf8: (flags & UTF8_FLAG) !== 0 });
    p += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}
