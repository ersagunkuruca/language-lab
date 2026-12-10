// A function a record or case holds, used inside a recursive function,
// on WebAssembly (I801): the field's type is the one its type names,
// `step: (Int) -> Int`, always answering, while each read of it takes the
// row of where it is used, which in a function that calls itself says it
// may not finish. The module failed to validate ("local.set expected
// type (ref null 12), found … (ref null 10)"). A read of such a function
// is wrapped in a closure of the wider type (scalar.ts widened), and a
// call of a local calls it as what it holds.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

test("a function held in a field, used in a recursive function, runs on WebAssembly (I801)", () => {
  const acc: [string, string, string[]] = ["Acc", "acc(name: Text, step: (Int) -> Int)", []];
  const op: [string, string, string[]] = ["Op", "op(f: (Int) -> Int)", ["stop"]];
  const programs: [string, [string, string, string[]], [string, string[], string][], string][] = [
    ["10\n", acc, [["run", ["fs", "x"], "if length(fs) = 0 then x else match item at(fs, 0, acc(\"\", (y) => y))\n  acc(n, f) → run(drop(fs, 1), f(x))"]], "print(show(run([acc(\"d\", (x) => x * 2)], 5)))"],
    ["22\n", acc, [["twice", ["g", "x"], "g(g(x))"], ["run", ["fs", "x"], "if length(fs) = 0 then x else run(drop(fs, 1), match item at(fs, 0, acc(\"\", (y) => y))\n  acc(n, f) → twice(f, x))"]], "print(show(run([acc(\"d\", (x) => x * 2), acc(\"i\", (x) => x + 1)], 5)))"],
    ["14\n", op, [["get", ["o"], "match o\n  op(g) → g\n  stop → (x) => x"], ["run", ["ops", "x"], "if length(ops) = 0 then x else run(drop(ops, 1), get(item at(ops, 0, stop))(x))"]], "print(show(run([op((x) => x * 3), op((x) => x - 1)], 5)))"],
  ];
  for (const [want, [name, first, more], defs, text] of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "field-functions-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (tool: string, args: Record<string, unknown>) => { const r = call(tool, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    ask("define", { name, kind: "type", params: [], first });
    for (const c of more) ask("add_case", { at: name, case: c });
    for (const [d, params, body] of defs) {
      ask("define", { name: d, kind: "function", params });
      ask("replace", { at: d, find: "□", text: body });
    }
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text });
    assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want);
    const wasm = join(dir, "..", "p.wasm"), made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    assert.equal(made.status, 0, made.stderr);
    writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
    const r = spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
    assert.equal(r.stdout, want, `${text}\n${r.stderr}`);
  }
});
