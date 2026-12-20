import { describe, expect, it } from 'vitest';

import { CsvError, decodeCsv, parseCsv, toCsv } from './csv.js';

const utf8 = (s: string) => decodeCsv(Buffer.from(s));

describe('CSV', () => {
  it('what is written is read back the same', () => {
    const rows = [
      ['SKU', 'Name'],
      ['A-1', 'মরিচ গুঁড়া'],
      ['a,b', 'say "hi"\nnext line'],
      ['=1+1', '-5'],
      ["'=x", "'plain"],
      ['', '@me'],
    ];
    expect(parseCsv(utf8(toCsv(rows)))).toEqual(rows);
  });

  it('starts with a byte order mark and turns formulas into text, numbers stay numbers', () => {
    expect(toCsv([['=HYPERLINK("x")', 180.5, null]])).toBe(`\uFEFF"'=HYPERLINK(""x"")",180.5,\r\n`);
  });

  it('reads semicolons, tabs, old line ends and blank lines (rows keep their number)', () => {
    expect(parseCsv('a;b\r\n1;"2,5"\r\n')).toEqual([
      ['a', 'b'],
      ['1', '2,5'],
    ]);
    expect(parseCsv('a\tb\n1\t2')).toEqual([
      ['a', 'b'],
      ['1', '2'],
    ]);
    expect(parseCsv('a,b\r\r1, 2 ')).toEqual([['a', 'b'], [''], ['1', '2']]);
  });

  it('reads the UTF-16 text of Excel', () => {
    expect(decodeCsv(Buffer.from('\uFEFFa\tখ', 'utf16le')).replace('\uFEFF', '')).toBe('a\tখ');
  });

  it('refuses other files with a clear message', () => {
    expect(() => decodeCsv(Buffer.from('PK\x03\x04'))).toThrow(/Excel file/);
    expect(() => decodeCsv(Buffer.from([0x61, 0x2c, 0xe9, 0x0a]))).toThrow(/UTF-8/);
    expect(() => parseCsv('a,b\n"1,2')).toThrow(CsvError);
  });
});
