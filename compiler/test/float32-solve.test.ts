// A Float32 found by running a function backwards, in compiled JavaScript.
// C373 made a Float32 its number in compiled code, but the solver gives
// and takes the evaluator's record of one: a mode plan made the record
// (core-js.ts own), and an answer of the evaluator's solver came back as
// it (core-rt.ts pick), so showing it said "too big for a Float64".

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

const CASES = [
  // x is a Float32 by the else: as float64 of a name with no type yet is
  // Float64's (I435).
  // A mode plan's answer.
  ["print(show(first(inverse((x) => as float64(x), 5.0), else as float32(0.0))))", "5"],
  // The evaluator's solver's answer, the first of a search (I436): the
  // solver's record of it went on to the program's show of a Float32 as
  // it was.
  ["print(show(first(inverse((x) => as float64(x) * 2.0, 5.0), else as float32(0.0))))", "2.5"],
  // None, where no Float32 is the number (I437): a plan written out built
  // a Float32 of 0.1, so the else never ran and show printed nothing.
  ["print(show(first(inverse((x) => as float64(x), 0.1), else as float32(1.5))))", "1.5"],
  // A Float32 given to the solver.
  ["print(show(map([as float32(1.5)], (y) => all(inverse((x) => as float64(x) * as float64(y), 3.0)))))", "[[2]]"],
];

for (const [text, want] of CASES) {
  test(`compiled JS as the evaluator: ${text}`, () => {
    const dir = join(mkdtempSync(join(tmpdir(), "f32-solve-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8" });
    assert.equal(ev.status, 0, ev.stderr);
    assert.equal(ev.stdout, `${want}\n`);
    const out = join(mkdtempSync(join(tmpdir(), "f32-solve-js-")), "p.mjs");
    const made = spawnSync(process.execPath, [lab, "compile", dir, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
    assert.equal(made.status, 0, made.stderr);
    const run = spawnSync(process.execPath, [out], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, ev.stdout);
  });
}
