/** CSV as Excel and Google Sheets write and read it (RFC 4180). */

/** Excel runs cells that start like a formula; an apostrophe in front makes them plain text. */
const FORMULA = /^'*[=+\-@\t\r]/;
const protect = (text: string) => (FORMULA.test(text) ? `'${text}` : text);
const unprotect = (text: string) =>
  text.startsWith("'") && FORMULA.test(text) ? text.slice(1) : text;

const BOM = '\uFEFF';

/** With a byte order mark, without which Excel shows Bangla as nonsense. */
export function toCsv(rows: readonly (readonly (string | number | null)[])[]): string {
  const cell = (v: string | number | null) => {
    const text = typeof v === 'string' ? protect(v) : String(v ?? '');
    return /[",;\t\r\n]/.test(text) || text !== text.trim()
      ? `"${text.replaceAll('"', '""')}"`
      : text;
  };
  return BOM + rows.map((r) => r.map(cell).join(',') + '\r\n').join('');
}

export class CsvError extends Error {}

/** Bytes of a file → text. Only UTF-8 (and Excel's UTF-16 "Unicode text") can hold Bangla. */
export function decodeCsv(data: Buffer): string {
  if (data.subarray(0, 2).toString('latin1') === 'PK') {
    throw new CsvError('This is an Excel file. In Excel choose Save as → CSV UTF-8');
  }
  const utf16 = data[0] === 0xff && data[1] === 0xfe;
  let text: string;
  try {
    text = new TextDecoder(utf16 ? 'utf-16le' : 'utf-8', { fatal: true }).decode(data);
  } catch {
    throw new CsvError('The file is not saved as UTF-8. In Excel choose Save as → CSV UTF-8');
  }
  if (text.includes('\0')) throw new CsvError('This is not a CSV file');
  return text;
}

/** Comma, semicolon (Excel in some countries) or tab, whichever the first line uses most. */
function separatorOf(text: string): string {
  const line = (/^[^\r\n]*/.exec(text)?.[0] ?? '').replace(/"[^"]*"/g, '');
  const count = (s: string) => line.split(s).length;
  return [',', ';', '\t'].reduce((best, s) => (count(s) > count(best) ? s : best));
}

/** Text → rows of cells, so that rows[0] is row 1 of the spreadsheet. Cells are trimmed. */
export function parseCsv(input: string): string[][] {
  const text = input.startsWith(BOM) ? input.slice(1) : input;
  const separator = separatorOf(text);
  const rows: string[][] = [];
  let row: string[] = [];
  let cell = '';
  let quoted = false;
  const endCell = () => {
    row.push(unprotect(cell.trim()));
    cell = '';
  };
  const endRow = () => {
    endCell();
    rows.push(row);
    row = [];
  };
  for (let i = 0; i < text.length; i++) {
    const c = text[i] ?? '';
    if (quoted) {
      if (c !== '"') cell += c;
      else if (text[i + 1] === '"') {
        cell += '"';
        i++;
      } else quoted = false;
    } else if (c === '"' && cell.trim() === '') {
      cell = '';
      quoted = true;
    } else if (c === separator) endCell();
    else if (c === '\n' || c === '\r') {
      if (c === '\r' && text[i + 1] === '\n') i++;
      endRow();
    } else cell += c;
  }
  if (quoted)
    throw new CsvError(`A quotation mark is not closed in row ${String(rows.length + 1)}`);
  if (cell !== '' || row.length) endRow();
  return rows;
}
