import { inflateRawSync } from 'node:zlib';

/**
 * EC-005 (TATVA-DOCS/36 Prompt 005): reading a supplier's sheet, shared by the API (preview) and
 * the worker (the import job). No dependency: an Excel file (.xlsx) is a zip of XML parts, read
 * here with Node's own inflate; only the first sheet's cell text is taken. Formulas are never
 * evaluated (the cached value is read as text), macros and external links are ignored, and a zip
 * that would grow past `MAX_INFLATED_BYTES` is refused (a "zip bomb").
 *
 * CSV is parsed by the caller's reader (`parseCsv` in `@tatva/core`), passed in, so this package
 * keeps no dependency on it. A JSON feed is an array of objects, or `{ "products": [...] }`.
 */

export type SheetFormat = 'csv' | 'xlsx' | 'json';

export class SheetError extends Error {
  constructor(
    readonly reason: 'format' | 'unreadable' | 'empty' | 'too_many_rows',
    message: string,
  ) {
    super(message);
    this.name = 'SheetError';
  }
}

export interface SheetRows {
  /** Every row, header first, as cell text. */
  rows: string[][];
  /** The row number staff see in the spreadsheet, for each row. */
  lines: number[];
}

/** Uncompressed size the reader will ever produce for one sheet part (64 MiB). */
export const MAX_INFLATED_BYTES = 64 * 1024 * 1024;
const MAX_CELL = 2_000;

/** The format by the file's first bytes, then its name; null when neither fits. */
export function sheetFormat(fileName: string, bytes: Uint8Array): SheetFormat | null {
  if (bytes.length >= 4 && bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03)
    return /\.xlsx$/i.test(fileName) ? 'xlsx' : null;
  const head = Buffer.from(bytes.subarray(0, 64))
    .toString('utf8')
    .replace(/^\uFEFF/, '')
    .trimStart();
  if (head.startsWith('[') || head.startsWith('{'))
    return /\.json$/i.test(fileName) ? 'json' : null;
  // Text with no NUL byte in the first 4 KiB reads as CSV (a .csv or .txt file).
  if (bytes.subarray(0, 4096).includes(0)) return null;
  return /\.(csv|txt)$/i.test(fileName) ? 'csv' : null;
}

// ---------------------------------------------------------------------------------------------
// Zip

interface ZipEntry {
  name: string;
  method: number;
  compressedSize: number;
  size: number;
  offset: number;
}

function zipEntries(buf: Buffer): ZipEntry[] {
  const min = Math.max(0, buf.length - 65_557);
  let eocd = -1;
  for (let i = buf.length - 22; i >= min; i--)
    if (buf.readUInt32LE(i) === 0x06054b50) {
      eocd = i;
      break;
    }
  if (eocd < 0) throw new SheetError('unreadable', 'This is not a readable Excel file.');
  const count = buf.readUInt16LE(eocd + 10);
  let at = buf.readUInt32LE(eocd + 16);
  if (count === 0xffff || at === 0xffffffff)
    throw new SheetError('unreadable', 'This Excel file is too large to read (Zip64).');
  const out: ZipEntry[] = [];
  for (let n = 0; n < count && n < 2_000; n++) {
    if (at + 46 > buf.length || buf.readUInt32LE(at) !== 0x02014b50)
      throw new SheetError('unreadable', 'This Excel file is damaged.');
    const method = buf.readUInt16LE(at + 10);
    const compressedSize = buf.readUInt32LE(at + 20);
    const size = buf.readUInt32LE(at + 24);
    const nameLen = buf.readUInt16LE(at + 28);
    const extraLen = buf.readUInt16LE(at + 30);
    const commentLen = buf.readUInt16LE(at + 32);
    const offset = buf.readUInt32LE(at + 42);
    const name = buf.toString('utf8', at + 46, at + 46 + nameLen);
    out.push({ name, method, compressedSize, size, offset });
    at += 46 + nameLen + extraLen + commentLen;
  }
  return out;
}

function zipRead(buf: Buffer, e: ZipEntry): string {
  if (e.offset + 30 > buf.length || buf.readUInt32LE(e.offset) !== 0x04034b50)
    throw new SheetError('unreadable', 'This Excel file is damaged.');
  if (e.size > MAX_INFLATED_BYTES)
    throw new SheetError('too_many_rows', 'This Excel file is too large to read.');
  const start = e.offset + 30 + buf.readUInt16LE(e.offset + 26) + buf.readUInt16LE(e.offset + 28);
  const data = buf.subarray(start, start + e.compressedSize);
  if (e.method === 0) return data.toString('utf8');
  if (e.method !== 8)
    throw new SheetError('unreadable', 'This Excel file uses an unknown packing.');
  try {
    return inflateRawSync(data, { maxOutputLength: MAX_INFLATED_BYTES }).toString('utf8');
  } catch {
    throw new SheetError('unreadable', 'This Excel file could not be unpacked.');
  }
}

// ---------------------------------------------------------------------------------------------
// XML (the small part of SpreadsheetML a sheet needs)

function unescapeXml(s: string): string {
  return s.replace(/&(#x[0-9a-f]+|#[0-9]+|lt|gt|amp|quot|apos);/gi, (_, code: string) => {
    const c = code.toLowerCase();
    if (c === 'lt') return '<';
    if (c === 'gt') return '>';
    if (c === 'amp') return '&';
    if (c === 'quot') return '"';
    if (c === 'apos') return "'";
    const n = c.startsWith('#x') ? parseInt(c.slice(2), 16) : parseInt(c.slice(1), 10);
    return Number.isFinite(n) && n > 0 && n < 0x110000 ? String.fromCodePoint(n) : '';
  });
}

/** The text of every `<t>` inside a fragment (rich text runs joined; phonetic runs left out). */
function textOf(fragment: string): string {
  const noPhonetic = fragment.replace(/<rPh\b[\s\S]*?<\/rPh>/g, '');
  let out = '';
  for (const m of noPhonetic.matchAll(/<t(?:\s[^>]*)?>([\s\S]*?)<\/t>/g)) out += m[1];
  return unescapeXml(out);
}

function attr(tag: string, name: string): string | null {
  const m = new RegExp(`\\s${name}="([^"]*)"`).exec(tag);
  return m ? unescapeXml(m[1]!) : null;
}

/** Column letters to a 0-based index ("A" is 0, "AA" is 26). */
function columnIndex(ref: string): number {
  const letters = /^[A-Z]+/.exec(ref)?.[0] ?? 'A';
  let n = 0;
  for (const ch of letters) n = n * 26 + (ch.charCodeAt(0) - 64);
  return n - 1;
}

/** The first sheet of an .xlsx file as rows of cell text. */
export function readXlsx(bytes: Uint8Array, opts: { maxRows?: number } = {}): SheetRows {
  const max = opts.maxRows ?? Number.POSITIVE_INFINITY;
  const buf = Buffer.from(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const entries = zipEntries(buf);
  const byName = new Map(entries.map((e) => [e.name, e]));
  const read = (name: string) => {
    const e = byName.get(name);
    return e ? zipRead(buf, e) : null;
  };

  // The first sheet in the workbook's order, through its relationship id.
  let sheetPath = 'xl/worksheets/sheet1.xml';
  const workbook = read('xl/workbook.xml');
  const rels = read('xl/_rels/workbook.xml.rels');
  if (workbook && rels) {
    const first = /<sheet\b[^>]*>/.exec(workbook)?.[0];
    const rid = first ? attr(first, 'r:id') : null;
    if (rid) {
      const rel = [...rels.matchAll(/<Relationship\b[^>]*>/g)]
        .map((m) => m[0])
        .find((r) => attr(r, 'Id') === rid);
      const target = rel ? attr(rel, 'Target') : null;
      if (target)
        sheetPath = target.startsWith('/') ? target.slice(1) : `xl/${target.replace(/^\.\//, '')}`;
    }
  }
  const sheet = read(sheetPath);
  if (!sheet) throw new SheetError('unreadable', 'This Excel file has no sheet.');

  const shared: string[] = [];
  const sst = read('xl/sharedStrings.xml');
  if (sst) for (const m of sst.matchAll(/<si\b[^>]*>([\s\S]*?)<\/si>/g)) shared.push(textOf(m[1]!));

  const rows: string[][] = [];
  const lines: number[] = [];
  let nextLine = 1;
  for (const r of sheet.matchAll(/<row\b([^>]*?)(?:\/>|>([\s\S]*?)<\/row>)/g)) {
    const rAttr = attr(`<row${r[1]}>`, 'r');
    const line = rAttr ? Number(rAttr) : nextLine;
    nextLine = line + 1;
    const cells: string[] = [];
    for (const c of (r[2] ?? '').matchAll(/<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g)) {
      const open = `<c${c[1]}>`;
      const ref = attr(open, 'r');
      const idx = ref ? columnIndex(ref) : cells.length;
      if (idx > 200) continue;
      const type = attr(open, 't');
      const inner = c[2] ?? '';
      const v = /<v>([\s\S]*?)<\/v>/.exec(inner)?.[1];
      let text = '';
      if (type === 's') text = shared[Number(v)] ?? '';
      else if (type === 'inlineStr') text = textOf(inner);
      else if (type === 'b') text = v === '1' ? 'TRUE' : v === '0' ? 'FALSE' : '';
      else if (type === 'e') text = '';
      else text = v !== undefined ? unescapeXml(v) : '';
      while (cells.length < idx) cells.push('');
      cells[idx] = text.slice(0, MAX_CELL);
    }
    while (cells.length && cells[cells.length - 1] === '') cells.pop();
    if (cells.length === 0) continue;
    if (rows.length >= max)
      throw new SheetError('too_many_rows', `This sheet has more than ${max - 1} rows.`);
    rows.push(cells);
    lines.push(line);
  }
  return { rows, lines };
}

// ---------------------------------------------------------------------------------------------
// JSON feed

function cellText(v: unknown): string {
  if (v === null || v === undefined) return '';
  if (Array.isArray(v)) return v.map(cellText).filter(Boolean).join(' ');
  if (typeof v === 'object') return '';
  return (typeof v === 'string' ? v : JSON.stringify(v)).slice(0, MAX_CELL);
}

/** A JSON feed (array of flat objects, or `{ products: [...] }`) as rows, keys as the header. */
export function readJsonFeed(text: string, opts: { maxRows?: number } = {}): SheetRows {
  const max = opts.maxRows ?? Number.POSITIVE_INFINITY;
  let data: unknown;
  try {
    data = JSON.parse(text.replace(/^\uFEFF/, ''));
  } catch {
    throw new SheetError('unreadable', 'This feed is not valid JSON.');
  }
  const list: unknown[] | null = Array.isArray(data)
    ? (data as unknown[])
    : data && typeof data === 'object' && Array.isArray((data as { products?: unknown }).products)
      ? (data as { products: unknown[] }).products
      : null;
  if (!list) throw new SheetError('unreadable', 'The feed must be a list of products.');
  if (list.length + 1 > max)
    throw new SheetError('too_many_rows', `This feed has more than ${max - 1} products.`);
  const header: string[] = [];
  for (const item of list.slice(0, 50))
    if (item && typeof item === 'object' && !Array.isArray(item))
      for (const k of Object.keys(item))
        if (!header.includes(k) && header.length < 80) header.push(k);
  const rows = [header];
  const lines = [1];
  list.forEach((item, i) => {
    const o = item && typeof item === 'object' ? (item as Record<string, unknown>) : {};
    rows.push(header.map((k) => cellText(o[k])));
    lines.push(i + 2);
  });
  return { rows, lines };
}

/** Any of the three formats as rows. `parseCsv` is the caller's CSV reader. */
export function readSheet(
  format: SheetFormat,
  bytes: Uint8Array,
  opts: {
    maxRows: number;
    parseCsv: (text: string, o: { maxRows: number }) => { rows: string[][]; lines: number[] };
  },
): SheetRows {
  let out: SheetRows;
  if (format === 'xlsx') out = readXlsx(bytes, { maxRows: opts.maxRows });
  else {
    const text = Buffer.from(bytes).toString('utf8');
    if (format === 'json') out = readJsonFeed(text, { maxRows: opts.maxRows });
    else {
      try {
        out = opts.parseCsv(text, { maxRows: opts.maxRows });
      } catch (err) {
        const code = (err as { code?: string }).code;
        throw new SheetError(
          code === 'TOO_MANY_ROWS' ? 'too_many_rows' : 'unreadable',
          err instanceof Error ? err.message : 'This file could not be read.',
        );
      }
    }
  }
  if (out.rows.length < 2) throw new SheetError('empty', 'The file has no rows under its header.');
  return out;
}
