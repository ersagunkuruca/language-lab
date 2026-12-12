// Effects step 1 (I834, evidence.ts): handlers whose cases answer in place
// passed as values, on JavaScript, C and WebAssembly alike. Each program
// prints, compiled to JavaScript, as a native program and under Node's
// WASI, what the evaluator prints; and with the rewrite the compiled
// JavaScript asks no handler stack for the effect.
//
// The shapes: a handler around a function it is given (pig's `quietly`),
// two such handlers nested, a case that performs the operation it answers
// (to the handler outside), a definition used both inside and outside a
// handler (a copy), a perform in main with no handler (the world: here
// Say's own host isn't needed, Random is the world's), and a search under
// the handler.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../../ters/mcp/server.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1" };

type Program = { want: string; effects: [string, string, ...string[]][]; defs: [string, string[], string][]; main: string };
const programs: Program[] = [
  {
    want: "3.5\n",
    effects: [["Say", "say(line: Text) returns Unit"]],
    defs: [["quietly", ["game"], "handle game(); say(line) → unit"], ["talk", ["n"], "{ say(\"a\"); n + 0.5 }"]],
    main: "print(show(quietly(() => talk(3.0))))",
  },
  {
    want: "3\n0.5\n",
    effects: [["Say", "say(line: Text) returns Unit"], ["Pick", "pick(a: Float64) returns Bool"]],
    defs: [["quietly", ["game"], "handle game(); say(line) → unit"], ["picky", ["game", "at"], "handle game(); pick(a) → a > at"], ["talk", ["n"], "{ say(\"a\"); if pick(n) then n else 0.5 }"]],
    main: "{ print(show(quietly(() => picky(() => talk(3.0), 2.0)))); print(show(picky(() => quietly(() => talk(3.0)), 5.0))) }",
  },
  {
    // The inner case asks the outer handler: 7 + 7.
    want: "42\n14\n",
    effects: [["Ask", "ask(q: Text) returns Int"]],
    defs: [["area", [], "ask(\"width\") + ask(\"height\")"], ["inner", ["f"], "handle f(); ask(q) → ask(q)"]],
    main: "{ print(show(handle area(); ask(q) → if q = \"width\" then 30 else 12)); print(show(handle inner(() => area()); ask(q) → 7)) }",
  },
  {
    // `area` inside the handler and the same `area` in a list's map.
    want: "[22, 23, 24]\n",
    effects: [["Ask", "ask(q: Text) returns Int"]],
    defs: [["area", [], "ask(\"width\") + ask(\"height\")"], ["each", ["k"], "handle map([1, 2, 3], (i) => area() + i); ask(q) → if q = \"width\" then k else 11"]],
    main: "print(show(each(10)))",
  },
  {
    want: "[4, 5, 6]\n",
    effects: [["Ask", "ask(q: Text) returns Int"]],
    defs: [["pick", [], "{ b = one of([1, 2, 3]); ask(\"base\") + b }"]],
    main: "print(show(all(handle pick(); ask(q) → 3)))",
  },
  {
    // The handler in a definition main calls, nothing of the effect in
    // main's own body or type: the call goes to the rewritten copy (I837).
    want: "11\n",
    effects: [["Ask", "ask(q: Text) returns Int"]],
    defs: [["area", [], "ask(\"width\") + 1"], ["sized", [], "handle area(); ask(q) → 10"]],
    main: "print(show(sized()))",
  },
  {
    // Functions kept in a list (list of's items) take the cases as any
    // value does (I836).
    want: "[5, 6]\n",
    effects: [["Ask", "ask(q: Text) returns Int"]],
    defs: [],
    main: "print(show(handle { fs = [() => ask(\"a\"), () => ask(\"b\") + 1]; map(fs, (f) => f()) }; ask(q) → 5))",
  },
  {
    // A handler with a case for the normal finish, under map: closure
    // lifting met the finish's code giving its input on (I838, fuzz).
    want: "0 | 2 | 8 | -4\n",
    effects: [["Io", "ask(p: Text) returns Int", "tell(x: Int) returns Int"]],
    defs: [["prog", ["n"], "ask(\"a\")"], ["run", ["k"], "handle prog(k); ask(p) → k; tell(x) → 0 - x; done(v) → v * 2"]],
    main: "print(join all(map([0, 1, 4, -2], (k) => show(run(k))), \" | \"))",
  },
  {
    // A case that ends calling the rest answers in place (I833): compiled
    // JavaScript ran out of stack within a thousand tells, WASI within ten
    // thousand. With a let before the rest, and a case for the finish.
    want: "0\n1\n",
    effects: [["Tell", "tell(x: Int) returns Unit, later"]],
    defs: [["loop", ["n"], "if n = 0 then 0 else { tell(n); loop(n - 1) }"]],
    main: "{ print(show(handle loop(100000); tell(x) with rest → rest(unit))); print(show(handle loop(100000); tell(x) with rest → { y = x * 2; rest(unit) }; done(v) → v + 1)) }",
  },
];

const runWasi = (dir: string, wasm: string) => {
  writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
  return spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
};

test("handlers whose cases answer in place, passed as values, run on JavaScript, C and WebAssembly as the evaluator runs them (I834)", () => {
  for (const p of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "evidence-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (name: string, args: Record<string, unknown>) => { const r = call(name, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    for (const [n, first, ...more] of p.effects) { ask("define", { name: n, kind: "effect", first }); for (const c of more) ask("add_case", { at: n, case: c }); }
    for (const [n, ps] of p.defs) ask("define", { name: n, kind: "function", params: ps });
    for (const [n, , text] of p.defs) ask("replace", { at: n, find: "□", text });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text: p.main });
    const ev = spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env });
    assert.equal(ev.stdout, p.want, ev.stderr);
    const js = join(dir, "..", "p.mjs");
    const cj = spawnSync(process.execPath, [lab, "compile", dir, "-o", js], { encoding: "utf8", env });
    assert.equal(cj.status, 0, cj.stderr);
    assert.equal(spawnSync(process.execPath, [js], { encoding: "utf8" }).stdout, p.want, p.main);
    // No handler stack asked: the runtime's handleOps isn't used.
    assert.doesNotMatch(readFileSync(js, "utf8"), /R\d*\.rt\("handleOps:/, p.main);
    const wasm = join(dir, "..", "p.wasm");
    const made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    assert.equal(made.status, 0, made.stderr);
    const r = runWasi(dir, wasm);
    assert.equal(r.stdout, p.want, `${p.main}\n${r.stderr}`);
    const nat = join(dir, "..", "nat");
    const cn = spawnSync(process.execPath, [lab, "native", dir, "-o", nat], { encoding: "utf8", env });
    if (cn.status !== 0 && /no C compiler|cc: not found/.test(cn.stderr)) continue;
    assert.equal(cn.status, 0, cn.stderr);
    assert.equal(spawnSync(nat, [], { encoding: "utf8" }).stdout, p.want, p.main);
    assert.doesNotMatch(readFileSync(`${nat}.c`, "utf8"), /lab_handlers_push/, p.main);
  }
});

// pig's handlers (Say, Random, Decide) all passed as values: its
// WebAssembly validates (the closure-lifting bugs the new shape met).
test("pig's handlers are passed as values, and its WebAssembly validates (I834)", () => {
  const dir = mkdtempSync(join(tmpdir(), "evidence-pig-"));
  const wasm = join(dir, "p.wasm");
  const made = spawnSync(process.execPath, [lab, "wasi", join(import.meta.dirname, "../../ters/examples/pig"), "-o", wasm], { encoding: "utf8", env: { ...env, TERS_EVIDENCE_DEBUG: "1" } });
  assert.equal(made.status, 0, made.stderr);
  for (const e of ["Say", "Random", "Decide"]) assert.match(made.stderr, new RegExp(`evidence: ${e} passed`));
  assert.ok(WebAssembly.validate(readFileSync(wasm)));
});
