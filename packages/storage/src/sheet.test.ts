import { deflateRawSync } from 'node:zlib';
import { describe, expect, it } from 'vitest';
import { readJsonFeed, readSheet, readXlsx, SheetError, sheetFormat } from './sheet';

/** A minimal .xlsx: a zip (no CRC, which the reader does not need) of the given parts. */
function zip(parts: Record<string, string>, store = false): Buffer {
  const locals: Buffer[] = [];
  const centrals: Buffer[] = [];
  let offset = 0;
  for (const [name, text] of Object.entries(parts)) {
    const raw = Buffer.from(text, 'utf8');
    const data = store ? raw : deflateRawSync(raw);
    const nameBuf = Buffer.from(name, 'utf8');
    const local = Buffer.alloc(30);
    local.writeUInt32LE(0x04034b50, 0);
    local.writeUInt16LE(store ? 0 : 8, 8);
    local.writeUInt32LE(data.length, 18);
    local.writeUInt32LE(raw.length, 22);
    local.writeUInt16LE(nameBuf.length, 26);
    const central = Buffer.alloc(46);
    central.writeUInt32LE(0x02014b50, 0);
    central.writeUInt16LE(store ? 0 : 8, 10);
    central.writeUInt32LE(data.length, 20);
    central.writeUInt32LE(raw.length, 24);
    central.writeUInt16LE(nameBuf.length, 28);
    central.writeUInt32LE(offset, 42);
    locals.push(local, nameBuf, data);
    centrals.push(central, nameBuf);
    offset += local.length + nameBuf.length + data.length;
  }
  const cd = Buffer.concat(centrals);
  const end = Buffer.alloc(22);
  end.writeUInt32LE(0x06054b50, 0);
  end.writeUInt16LE(Object.keys(parts).length, 8);
  end.writeUInt16LE(Object.keys(parts).length, 10);
  end.writeUInt32LE(cd.length, 12);
  end.writeUInt32LE(offset, 16);
  return Buffer.concat([...locals, cd, end]);
}

const WORKBOOK = `<?xml version="1.0"?><workbook xmlns:r="r"><sheets>
  <sheet name="Products" sheetId="1" r:id="rId7"/></sheets></workbook>`;
const RELS = `<Relationships><Relationship Id="rId7" Type="ws" Target="worksheets/products.xml"/></Relationships>`;
const SST = `<sst><si><t>Brand</t></si><si><t>Name</t></si><si><r><t>Fixture </t></r><r><t xml:space="preserve">Woods &amp; Co</t></r></si></sst>`;
const SHEET = `<worksheet><sheetData>
  <row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1" t="s"><v>1</v></c><c r="C1" t="inlineStr"><is><t>Width (cm)</t></is></c></row>
  <row r="2"><c r="A2" t="s"><v>2</v></c><c r="C2"><f>SUM(1,1)</f><v>180</v></c></row>
  <row r="3"/>
  <row r="4"><c r="B4" t="str"><v>Queen bed &lt;teak&gt;</v></c></row>
</sheetData></worksheet>`;

describe('readXlsx (EC-005)', () => {
  it('reads the first sheet through the workbook relationship, shared and inline text', () => {
    const file = zip({
      'xl/workbook.xml': WORKBOOK,
      'xl/_rels/workbook.xml.rels': RELS,
      'xl/sharedStrings.xml': SST,
      'xl/worksheets/products.xml': SHEET,
    });
    expect(readXlsx(file)).toEqual({
      rows: [
        ['Brand', 'Name', 'Width (cm)'],
        ['Fixture Woods & Co', '', '180'],
        ['', 'Queen bed <teak>'],
      ],
      lines: [1, 2, 4],
    });
    expect(
      readXlsx(zip({ 'xl/worksheets/sheet1.xml': SHEET, 'xl/sharedStrings.xml': SST }, true))
        .rows[0],
    ).toEqual(['Brand', 'Name', 'Width (cm)']);
  });

  it('refuses a damaged file, a missing sheet and too many rows', () => {
    expect(() => readXlsx(Buffer.from('PK\u0003\u0004 not really a zip'))).toThrow(SheetError);
    expect(() => readXlsx(zip({ 'docProps/app.xml': '<x/>' }))).toThrow(/no sheet/);
    expect(() =>
      readXlsx(zip({ 'xl/worksheets/sheet1.xml': SHEET, 'xl/sharedStrings.xml': SST }), {
        maxRows: 2,
      }),
    ).toThrow(/more than 1 rows/);
  });
});

describe('formats', () => {
  it('tells the format by the first bytes and the name', () => {
    expect(sheetFormat('a.xlsx', zip({ a: 'b' }))).toBe('xlsx');
    expect(sheetFormat('a.csv', zip({ a: 'b' }))).toBeNull();
    expect(sheetFormat('a.csv', Buffer.from('Brand,Name\n'))).toBe('csv');
    expect(sheetFormat('feed.json', Buffer.from('[{"a":1}]'))).toBe('json');
    expect(sheetFormat('a.exe', Buffer.from([0x4d, 0x5a, 0, 0]))).toBeNull();
  });

  it('reads a JSON feed as rows, nested values as text or empty', () => {
    expect(
      readJsonFeed(
        JSON.stringify({
          products: [
            { brand: 'A', images: ['x', 'y'] },
            { name: 'N', o: { p: 1 } },
          ],
        }),
      ),
    ).toEqual({
      rows: [
        ['brand', 'images', 'name', 'o'],
        ['A', 'x y', '', ''],
        ['', '', 'N', ''],
      ],
      lines: [1, 2, 3],
    });
    expect(() => readJsonFeed('{"a":1}')).toThrow(/list of products/);
  });

  it('refuses a file with only a header', () => {
    const parseCsv = (t: string) => ({
      rows: t
        .split('\n')
        .filter(Boolean)
        .map((l) => l.split(',')),
      lines: [1],
    });
    expect(() => readSheet('csv', Buffer.from('Brand,Name\n'), { maxRows: 10, parseCsv })).toThrow(
      /no rows/,
    );
  });
});
