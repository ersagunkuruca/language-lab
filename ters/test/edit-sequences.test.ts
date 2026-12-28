// T18g: edit sequences through the MCP tools keep their laws (edit-sequences.ts).
// EDIT_SEQ='[["sort", 3]]' runs other examples and seeds; EDIT_STEPS=n
// makes each sequence n steps (default 16).

import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeLaws, run, show, shrunk, startOf, steps, type Op } from "./edit-sequences.ts";

const RUNS: [string, number][] = process.env.EDIT_SEQ ? JSON.parse(process.env.EDIT_SEQ) : [["collatz", 1], ["sort", 2], ["wc", 3]];
const STEPS = Number(process.env.EDIT_STEPS ?? 16);
// Sequences a run cut down, each named by its row: a todo while the row is
// open, then kept as a test of the fix.
const KEPT: { example: string; steps: string; row: string; open?: true }[] = [
  // buffer seed 14, 30 steps: `match k` made `match 0` in `edited` gives it
  // Diverge; the session's check said nothing, the program read back from
  // its files said `final` performs it. Two causes (I387): the modes'
  // slots of a program derived from one kept a node the edit changed as
  // what it was (modes.ts), and the check cache kept `final` by edited's
  // type though its check read edited's body (check-cache.ts).
  { example: "buffer", steps: "literal 425 510, literal 425 931", row: "I387" },
  // buffer seed 20794: copying the text "2147483648" over a literal made
  // an Int literal whose value was the text (int.ts read gives a bigint
  // past 2^28), while the files read it back as the number (saved.ts
  // numOf: a number while exact). Both now store a number to 2^53 (I450).
  { example: "buffer", steps: "copy 318 678", row: "I450" },
  // turtle seed 20812 (nightly 12-25; seeds 20808, 20810 and 20811 broke
  // the same way): a 1 typed where only a definition's input says its type
  // keeps `digits: "1"` (typed.ts, I1110), which the files drop as a
  // Float64 holds it, so the definition's hash changes when it is read back.
  { example: "turtle", steps: "literal 801 895", row: "R17 §2", open: true },
];

for (const [example, seed] of RUNS) test(`${example}: edit sequences keep their laws, and merge as files should (T18g, seed ${seed})`, () => {
  const ours = steps(seed, STEPS), theirs = steps(seed + 1000, STEPS);
  const a = run(example, ours), b = run(example, theirs);
  for (const [seq, r] of [[ours, a], [theirs, b]] as const) if (r.broken) {
    const cut = shrunk(example, seq, r.broken.law);
    assert.fail(`${example}, seed ${seed}: ${r.broken.text}\n  cut down to ${cut.length} steps: ${cut.map(show).join(", ")}`);
  }
  assert.ok(a.kept + b.kept > 0, "some steps were made");
  assert.deepEqual(mergeLaws(startOf(example), a.saved, b.saved), []);
  console.log(`${example} seed ${seed}: ${a.kept} and ${b.kept} of ${STEPS} steps made`);
});

for (const k of KEPT) test(`${k.example}: ${k.steps} keeps the laws (T18g, ${k.row})`, k.open ? { todo: `kept until ${k.row}` } : {}, () => {
  const seq = k.steps.split(", ").map((x) => { const [op, a, b] = x.split(" "); return { op: op as Op, a: Number(a), b: Number(b) }; });
  assert.equal(run(k.example, seq).broken?.text ?? null, null);
});
