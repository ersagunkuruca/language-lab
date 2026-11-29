// A file of records as a table (G23b, editor/dataTable.ts): found by its
// shape, and a changed cell rewrites only its own line.

import { test } from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { joinCells, numberColumns, splitLine, tableOf, withCell } from "../../editor/dataTable.ts";

test("fields split as RFC 4180 has them: quotes kept together, doubled quotes one", () => {
  assert.deepEqual(splitLine('a,"b, c","say ""hi""",', ","), ["a", "b, c", 'say "hi"', ""]);
  assert.equal(splitLine('a,"open', ","), null);
  assert.equal(joinCells(["a", "b, c", 'say "hi"'], ","), 'a,"b, c","say ""hi"""');
  assert.equal(joinCells(["a b", "c"], "\t"), "a b\tc");
});

test("ledger's book is a table: its comment line the head, cents a number column", () => {
  const text = readFileSync(join(import.meta.dirname, "../examples/ledger/book.csv"), "utf8");
  const t = tableOf(text, "book.csv")!;
  assert.deepEqual(t.head, ["date", "account", "cents", "memo"]);
  assert.equal(t.headLine, 0);
  assert.equal(t.rows[0].cells[1], "rent-2");
  assert.deepEqual(numberColumns(t), [false, false, true, false]);
  // One cell changed: that line only.
  const after = withCell(text, t, 0, 2, "-100");
  const a = text.split("\n"), b = after.split("\n");
  assert.equal(a.length, b.length);
  assert.deepEqual(a.map((l, i) => l === b[i]), a.map((_, i) => i !== t.rows[0].line));
  assert.equal(b[t.rows[0].line], "2026-07-26,rent-2,-100,entry 0");
});

test("words over numbers are a head; tabs are found; text that isn't a table stays text", () => {
  const t = tableOf("name\tspeed\r\nbat\t3\r\nowl\t1.5\r\n")!;
  assert.equal(t.sep, "\t");
  assert.deepEqual(t.head, ["name", "speed"]);
  assert.deepEqual(t.rows.map((r) => r.cells), [["bat", "3"], ["owl", "1.5"]]);
  // Each line keeps its own ending.
  assert.equal(withCell("name\tspeed\r\nbat\t3\r\nowl\t1.5\r\n", t, 1, 1, "2"), "name\tspeed\r\nbat\t3\r\nowl\t2\r\n");
  assert.equal(tableOf("a,b\nc,d\n")!.head, null, "words over words: no head, two records");
  assert.equal(tableOf("just some words\nand more words\n"), null);
  assert.equal(tableOf("a,b\nc,d,e\n"), null, "rows of different lengths");
  assert.equal(tableOf("x = 1\n", "notes.txt"), null);
});
