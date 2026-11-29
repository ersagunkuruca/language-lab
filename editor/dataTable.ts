// A file of records as a table (G23b, docs/design/editor/DATA-TABLES.md):
// lines that all split into the same number of fields, by commas or tabs.
// A cell changed rewrites its own line only, quoted only where it must be
// (RFC 4180), so the lines not touched stay byte for byte.

export interface Table {
  sep: "," | "\t";
  // The head's cells, and its line, when the file has one.
  head: string[] | null;
  headLine: number | null;
  // Each record: its line in the file and its cells.
  rows: { line: number; cells: string[] }[];
  columns: number;
}

// A line's fields, or null where a quote isn't closed on it.
export function splitLine(line: string, sep: string): string[] | null {
  const out: string[] = [];
  let i = 0;
  for (;;) {
    if (line[i] === '"') {
      let s = "";
      i++;
      for (;;) {
        if (i >= line.length) return null;
        if (line[i] === '"') { if (line[i + 1] === '"') { s += '"'; i += 2; continue; } i++; break; }
        s += line[i++];
      }
      out.push(s);
      if (i >= line.length) return out;
      if (line[i] !== sep) return null;
      i++;
    } else {
      const j = line.indexOf(sep, i);
      if (j < 0) { out.push(line.slice(i)); return out; }
      out.push(line.slice(i, j));
      i = j + 1;
    }
  }
}

export const quoted = (cell: string, sep: string) => (cell.includes(sep) || cell.includes('"') || cell.includes("\n") || cell.includes("\r") ? `"${cell.replace(/"/g, '""')}"` : cell);
export const joinCells = (cells: string[], sep: string) => cells.map((c) => quoted(c, sep)).join(sep);

const isNumber = (s: string) => s.trim() !== "" && Number.isFinite(Number(s.trim()));

// The file's lines, each without its line ending.
const linesOf = (text: string) => text.split(/\r?\n/);

export function tableOf(text: string, name = ""): Table | null {
  const lines = linesOf(text);
  const seps: ("," | "\t")[] = /\.tsv$/i.test(name) ? ["\t"] : /\.csv$/i.test(name) ? [","] : ["\t", ","];
  for (const sep of seps) {
    const parsed: { line: number; cells: string[] }[] = [];
    let ok = true;
    lines.forEach((l, line) => {
      if (!ok || l.trim() === "") return;
      const cells = splitLine(l.startsWith("#") ? l.replace(/^#\s*/, "") : l, sep);
      if (!cells) ok = false; else parsed.push({ line, cells });
    });
    if (!ok || parsed.length < 2) continue;
    const columns = parsed[parsed.length - 1].cells.length;
    if (columns < 2 || !parsed.every((r) => r.cells.length === columns)) continue;
    // A comment line first, or words over numbers, is the head.
    const first = parsed[0], rest = parsed.slice(1);
    const commented = lines[first.line].startsWith("#");
    const wordsOverNumbers = !first.cells.some(isNumber) && first.cells.some((_, c) => rest.every((r) => isNumber(r.cells[c])));
    const headed = commented || wordsOverNumbers;
    // Other comment lines aren't records.
    const rows = (headed ? rest : parsed).filter((r) => !lines[r.line].startsWith("#"));
    if (!rows.length) continue;
    return { sep, head: headed ? first.cells : null, headLine: headed ? first.line : null, rows, columns };
  }
  return null;
}

// Columns whose every cell is a number.
export const numberColumns = (t: Table): boolean[] => Array.from({ length: t.columns }, (_, c) => t.rows.every((r) => isNumber(r.cells[c])));

// The file with one cell changed: its line written again, the rest as it was.
export function withCell(text: string, t: Table, row: number, column: number, value: string): string {
  const r = t.rows[row];
  const cells = r.cells.slice();
  cells[column] = value;
  return withLine(text, r.line, joinCells(cells, t.sep));
}

function withLine(text: string, line: number, to: string): string {
  // Lines found with their endings, so each keeps its own.
  const parts = text.split(/(\r?\n)/);
  parts[line * 2] = to;
  return parts.join("");
}
