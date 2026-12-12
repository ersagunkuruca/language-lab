// Show run backwards in compiled JavaScript (I422). The solver's show of a
// number reads the text back as its input's type, but the lambda written
// in main was typed nowhere: main isn't among the nodes the solver is
// given (core-js.ts solverCode), so it listed nothing where the evaluator
// found the number. The definition each such lambda is written in now
// comes along, so the solver types it in its place (I434: held alone, a
// lambda typed only by main's else was generic).

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");

// A generic definition each case may bring: [name, input, body].
type Def = [string, string, string];
const F: Def = ["f", "xs", "map(xs, (x) => show(x))"], G: Def = ["g", "x", "show(x)"];

const CASES: [string, string, Def?][] = [
  // An Int.
  ["print(show(all(inverse((x) => show(x + quotient(1, 1)), \"12\"))))", "[11]"],
  // A fraction.
  ["print(show(all(inverse((x) => show(x + 2/3), \"1/3\"))))", "[-1/3]"],
  // A lambda that captures.
  ["print(show(((k) => all(inverse((x) => show(x * k), \"6\")))(1/2)))", "[12]"],
  // read number run backwards lists the text show writes (I439): compiled,
  // the solver had no Shown, so a fraction showed as its case, ratio(5, 2).
  ["print(show(all(inverse((t) => read number(t) * 2, 5))))", "[\"2.5\"]"],
  // Typed only by main's else (I434): the lambda alone is generic.
  ["print(show(first(inverse((x) => show(x), \"45\"), else 0)))", "45"],
  ["print(show(first(inverse((x) => map(x, (v) => show(v)), [\"4\", \"5\"]), else [0])))", "[4, 5]"],
  // Inside a generic definition show's input is open, so the text is read
  // as a written number (I438): whole an Int, else exact; then checked
  // against the type the caller's lambda has.
  ["print(show(first(inverse((x) => f(x), [\"4\", \"5\"]), else [0])))", "[4, 5]", F],
  ["print(show(first(inverse((x) => g(x), \"7\"), else as int(0)) + as int(1)))", "8", G],
  ["print(show(first(inverse((x) => g(x), \"2.5\"), else as int(0))))", "0", G],
  ["print(show(first(inverse((x) => g(x), \"7\"), else 0.5) + 0.5))", "7.5", G],
  ["print(show(first(inverse((x) => g(x), \"1/3\"), else 0.5)))", "1/3", G],
  ["print(show(first(inverse((x) => g(x), \"2.5\"), else as float64(0)) * as float64(2)))", "5", G],
  ["print(show(first(inverse((x) => g(x), \"1/3\"), else as float64(0))))", "0", G],
  ["print(show(first(inverse((x) => g(x), \"hello\"), else 0)))", "0", G],
];

for (const [text, want, def] of CASES) {
  test(`compiled JS as the evaluator: ${text}`, () => {
    const dir = join(mkdtempSync(join(tmpdir(), "show-solve-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    if (def) {
      ask("define", { name: def[0], kind: "function", params: [def[1]] });
      ask("replace", { at: def[0], find: "□", text: def[2] });
    }
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8" });
    assert.equal(ev.status, 0, ev.stderr);
    assert.equal(ev.stdout, `${want}\n`);
    const out = join(mkdtempSync(join(tmpdir(), "show-solve-js-")), "p.mjs");
    const made = spawnSync(process.execPath, [lab, "compile", dir, "-o", out], { encoding: "utf8", env: { ...process.env, TERS_NO_KEPT_OUTPUT: "1" } });
    assert.equal(made.status, 0, made.stderr);
    const run = spawnSync(process.execPath, [out], { encoding: "utf8" });
    assert.equal(run.status, 0, run.stderr);
    assert.equal(run.stdout, ev.stdout);
  });
}
