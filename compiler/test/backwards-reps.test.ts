// A solve looking into a list function given as a lambda (C402): the
// chooser left lists as written only when a definition was handed to the
// solving function, so `all(inverse((x) => take([1, 2, 3], x), [1, 2]))`
// had its lists made arrays, take became the trees' "array take", which
// relate.ts's take rule (L343) doesn't know, and the search ran it as plain
// code and listed nothing, in `ters run` and compiled JS alike.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

// The last two (I440): the lambda's own type, (Int) -> Int, has no list,
// so the chooser found no solve on lists and made the list inside an
// array; item at became "array item at", which no rule knows. And the
// same through a definition of the program's, by name.
const CASES: [string, string, [string, string]?][] = [
  ["print(show(all(inverse((x) => take([1, 2, 3], x), [1, 2]))))", "[2]"],
  ["print(show(all(inverse((x) => drop([1, 2, 3], x), [3]))))", "[2]"],
  ["print(show(all(inverse((x) => item at([10, 20, 30], x, 0), 20))))", "[1]"],
  ["print(show(all(inverse((x) => length(take([1, 2, 3], x)), 2))))", "[2]"],
  ["print(show(all(inverse(f, 20))))", "[1]", ["f", "item at([10, 20, 30], x, 0)"]],
  // A list's item found at two places: every one, not the first only.
  ["print(show(all(inverse((x) => item at([20, 10, 20], x, 0), 20))))", "[0, 2]"],
  // Maps and sets (I444): a map made a hash table ran its runtime's has
  // key, which relate.ts's rule (L348) never meets, and listed nothing;
  // compiled, the solve was taken for one of a single answer by its code's
  // mode.
  ["print(show(all(inverse((k) => has key(as map([(1, 2), (3, 4)]), k), true))))", "[1, 3]"],
  ["print(show(all(inverse((k) => has item(as set([5, 9]), k), true))))", "[5, 9]"],
  ['print(show(all(inverse((x) => value at(as map([(1, "a"), (2, "b")]), x), "b"))))', "[2]"],
  ["print(show(all(inverse((x) => add item(x, 3), as set([1, 3])))))", "[set of([1]), set of([1, 3])]"],
];

for (const [text, want, def] of CASES) {
  test(`backwards through a lambda on lists, maps or sets, run and compiled: ${text}`, () => {
    const dir = join(mkdtempSync(join(tmpdir(), "backwards-reps-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    if (def) { ask("define", { name: def[0], kind: "function", params: ["x"] }); ask("replace", { at: def[0], find: "□", text: def[1] }); }
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    const ev = spawnSync(process.execPath, [lab, "run", dir], { encoding: "utf8" });
    assert.equal(ev.status, 0, ev.stderr);
    assert.equal(ev.stdout, `${want}\n`);
    const out = join(mkdtempSync(join(tmpdir(), "backwards-reps-js-")), "p.mjs");
    const made = spawnSync(process.execPath, [lab, "compile", dir, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
    assert.equal(made.status, 0, made.stderr);
    const run = spawnSync(process.execPath, [out], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, `${want}\n`);
  });
}
