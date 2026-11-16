import { describe, expect, it } from 'vitest';
import { CsvError, isFormulaCell, parseCsv } from './csv';

describe('parseCsv (DS-032)', () => {
  it('reads plain rows with LF and CRLF', () => {
    expect(parseCsv('a,b\n1,2\n').rows).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a,b\r\n1,2\r\n3,4').rows).toEqual([
      ['a', 'b'],
      ['1', '2'],
      ['3', '4'],
    ]);
  });

  it('handles quotes, escaped quotes, commas and newlines inside quotes', () => {
    const r = parseCsv('name,note\n"Bed, queen","He said ""hi"""\n"two\nlines",x');
    expect(r.rows).toEqual([
      ['name', 'note'],
      ['Bed, queen', 'He said "hi"'],
      ['two\nlines', 'x'],
    ]);
    expect(r.lines).toEqual([1, 2, 3]);
  });

  it('keeps empty cells and ragged rows as they are', () => {
    expect(parseCsv('a,,c\n1\n,,\n').rows).toEqual([['a', '', 'c'], ['1'], ['', '', '']]);
    // A line holding only an empty quoted cell is a blank line.
    expect(parseCsv('""').rows).toEqual([]);
  });

  it('drops a byte-order mark and blank lines', () => {
    expect(parseCsv('﻿a,b\n\n1,2\n\n').rows).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
  });

  it('caps the rows', () => {
    expect(() => parseCsv('a\nb\nc', { maxRows: 2 })).toThrow(CsvError);
    expect(parseCsv('a\nb', { maxRows: 2 }).rows).toHaveLength(2);
  });

  it('refuses an unclosed or stray quote', () => {
    expect(() => parseCsv('a,"b\n1,2')).toThrow(/never closed/);
    expect(() => parseCsv('a,b"c"')).toThrow(/inside a cell/);
    expect(() => parseCsv('"a"b')).toThrow(/closing quote/);
  });

  it('spots formula cells', () => {
    for (const v of ['=SUM(A1)', '+1', '-2', '@x']) expect(isFormulaCell(v)).toBe(true);
    for (const v of ['Bed', '1200', '']) expect(isFormulaCell(v)).toBe(false);
  });
});
