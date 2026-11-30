// Tab- or comma-separated values as spreadsheets write them: a field holding the delimiter, a line break or a
// quote is quoted, with its quotes doubled. Shared by the questions table's copy and paste and the event file.

export type Delimiter = '\t' | ',' | ';';

export function encodeDelimited(rows: string[][], delimiter: Delimiter) {
  const needsQuotes = new RegExp(`[${delimiter === '\t' ? '\\t' : delimiter}\\n\\r"]`);
  const field = (value: string) => (needsQuotes.test(value) ? `"${value.replace(/"/g, '""')}"` : value);

  return rows.map((row) => row.map(field).join(delimiter)).join('\n');
}

export function parseDelimited(text: string, delimiter: Delimiter): string[][] {
  const rows: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  let i = 0;

  const source = text.replace(/\r\n?/g, '\n').replace(/\n$/, '');

  while (i < source.length) {
    const char = source[i];

    if (quoted) {
      if (char === '"' && source[i + 1] === '"') {
        field += '"';
        i += 2;
        continue;
      }

      if (char === '"') {
        quoted = false;
      } else {
        field += char;
      }
    } else if (char === '"' && field === '') {
      quoted = true;
    } else if (char === delimiter) {
      row.push(field);
      field = '';
    } else if (char === '\n') {
      row.push(field);
      rows.push(row);
      row = [];
      field = '';
    } else {
      field += char;
    }

    i++;
  }

  row.push(field);
  rows.push(row);

  return rows;
}

export const encodeTsv = (rows: string[][]) => encodeDelimited(rows, '\t');
export const parseTsv = (text: string) => parseDelimited(text, '\t');
