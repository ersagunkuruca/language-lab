// Effects step 2b (I839, searches.ts): a search whose path performs the
// program's own effects is lowered to plain code, Choice passed as a value
// (each path given what to do with an answer and when to stop), before
// step 1's evidence pass. So a handler around the search is passed as a
// value too: no handler stack on JavaScript, C or WebAssembly. On by
// default since step 2c (I840).
//
// A pure search (its path only computes and chooses) is left to the
// targets' own search, which runs it on threads.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1", TERS_SEARCHES_DEBUG: "1" };

type Program = { want: string; effects: [string, string][]; defs: [string, string[], string][]; main: string; passed: boolean; left?: boolean; refused?: boolean; statePushes?: number };
const programs: Program[] = [
  {
    // A handler around all and around count.
    want: "[4, 5, 6]\n2\n",
    effects: [["Ask", "ask(q: Text) returns Int"]],
    defs: [["pick", [], "{ b = one of([1, 2, 3]); ask(\"base\") + b }"]],
    main: "{ print(show(handle all(pick()); ask(q) → 3)); print(show(handle count({ b = one of([1, 2, 3]); if b > ask(\"at\") then b else fail() }); ask(q) → 1)) }",
    passed: true,
  },
  {
    // A case putting state, performed inside first (I821): the puts of
    // the paths tried before the answer stay.
    want: "(2, [1, 2])\n",
    effects: [["Emit", "emit(x: Int) returns Unit"]],
    defs: [["f", [], "first({ x = one of([1, 2, 3]); emit(x); if x = 2 then x else fail() }, else 0)"]],
    main: "print(show(with state([], () => handle f(); emit(x) → put state(append(get state(), [x])))))",
    passed: true,
    // with state itself on the handler stack, its state in a cell (I1610;
    // on C and WebAssembly since effects step 4d3c); Emit's handler passed
    // as a value.
    statePushes: 1,
  },
  {
    // A match with otherwise on the path, its cases performing (I842).
    want: "[11, 200, 0]\n",
    effects: [["Ask", "ask(q: Text) returns Int"]],
    defs: [["pick", [], "{ xs = one of([[1], [2, 3], []]); match xs\n  [a] → a + ask(\"one\")\n  otherwise → length(xs) * ask(\"many\") }"]],
    main: "print(show(handle all(pick()); ask(q) → if q = \"one\" then 10 else 100))",
    passed: true,
  },
  {
    // A search given a function from its caller (counted's f, whose
    // effects the caller fills) is left to the targets' own search, the
    // handler around it on the stack; the other search in main is still
    // taken.
    want: "[4, 5, 6]\n1\n",
    effects: [["Ask", "ask(q: Text) returns Int"]],
    defs: [["pick", [], "{ b = one of([1, 2, 3]); ask(\"base\") + b }"], ["counted", ["f"], "count(() => f)"]],
    main: "{ print(show(handle all(pick()); ask(q) → 3)); print(show(handle counted(() => pick()); ask(q) → 1)) }",
    passed: true,
    left: true,
  },
  {
    // The search itself given so (count(f) runs f, I1608) performs the
    // caller's effect on its paths: C and WebAssembly say they can't.
    want: "[4, 5, 6]\n3\n",
    effects: [["Ask", "ask(q: Text) returns Int"]],
    defs: [["pick", [], "{ b = one of([1, 2, 3]); ask(\"base\") + b }"], ["counted", ["f"], "count(f)"]],
    main: "{ print(show(handle all(pick()); ask(q) → 3)); print(show(handle counted(() => pick()); ask(q) → 1)) }",
    passed: true,
    left: true,
    refused: true,
  },
  {
    want: "2\n",
    effects: [],
    defs: [],
    main: "print(show(count({ x = one of(range(5)); if x > 2 then x else fail() })))",
    passed: false,
  },
];

const runWasi = (dir: string, wasm: string) => {
  writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
  return spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
};

test("searches performing the program's own effects run as plain code, handlers around them passed as values, on JavaScript, C and WebAssembly (I839)", () => {
  for (const p of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "searches-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    for (const [n, first] of p.effects) ask("define", { name: n, kind: "effect", first });
    for (const [n, ps] of p.defs) ask("define", { name: n, kind: "function", params: ps });
    for (const [n, , text] of p.defs) ask("replace", { at: n, find: "□", text });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text: p.main });
    const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env });
    assert.equal(ev.stdout, p.want, ev.stderr);
    const js = join(dir, "..", "p.mjs");
    const cj = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    assert.equal(cj.status, 0, cj.stderr);
    assert.equal(/searches: passed/.test(cj.stderr), p.passed, `${p.main}\n${cj.stderr}`);
    assert.equal(spawnSync(process.execPath, [js], { encoding: "utf8" }).stdout, p.want, p.main);
    if (p.passed && !p.left) assert.deepEqual([...readFileSync(js, "utf8").matchAll(/R\d*\.rt\("handleOps:([^"]*)/g)].map((m) => m[1].split(" ")[0]), Array(p.statePushes ?? 0).fill("std.state"), p.main);
    const wasm = join(dir, "..", "p.wasm");
    const made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    if (p.refused) {
      const c = spawnSync(process.execPath, [lab, "native", dir, "-o", join(dir, "..", "nat")], { encoding: "utf8", env });
      for (const r of [made, c]) { assert.equal(r.status, 2, r.stderr); assert.match(r.stderr, /main isn't in (C|WebAssembly)/); }
      continue;
    }
    assert.equal(made.status, 0, made.stderr);
    const r = runWasi(dir, wasm);
    assert.equal(r.stdout, p.want, `${p.main}\n${r.stderr}`);
    const nat = join(dir, "..", "nat");
    const cn = spawnSync(process.execPath, [lab, "native", dir, "-o", nat], { encoding: "utf8", env });
    if (cn.status !== 0 && /no C compiler|cc: not found/.test(cn.stderr)) continue;
    assert.equal(cn.status, 0, cn.stderr);
    assert.equal(spawnSync(nat, [], { encoding: "utf8" }).stdout, p.want, p.main);
    if (p.passed && !p.left) assert.equal(readFileSync(`${nat}.c`, "utf8").match(/lab_handlers_push\((?!int e)/g)?.length ?? 0, p.statePushes ?? 0, p.main);
  }
});
