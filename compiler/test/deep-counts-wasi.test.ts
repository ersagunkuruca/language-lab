// Recursion that isn't a tail call going down a count, on WebAssembly
// (I802): `sum(n) = if n = 0 then 0 else n + sum(n - 1)` ran out of
// Node's stack between 5,000 and 20,000 deep, where the evaluator,
// JavaScript and C run it a million deep. deep-loops.ts (C222) keeps the
// frames of a function going down an array or a case on the heap; it now
// also takes an Int going down by one, a call of itself given to a case
// being made (`plus(num(n), deep(n - 1))`), and a call of itself beside a
// call of another function (`append([n], build(n - 1))`), worked out in
// the order written; and since I802, a function calling itself twice on
// a path, its second call's frame pushed on the way back up.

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

type Program = { want: string; types?: [string, string, string[]][]; effects?: [string, string][]; defs: [string, string[], string][]; main: string };
const programs: Program[] = [
  { want: "200010000\n", defs: [["sum", ["n"], "if n = 0 then 0 else n + sum(n - 1)"]], main: "print(show(sum(20000)))" },
  { want: "20001\n", types: [["Expr", "num(n: Int)", ["plus(a: Expr, b: Expr)"]]], defs: [["deep", ["n"], "if n = 0 then num(1) else plus(num(n), deep(n - 1))"], ["right", ["e"], "match e\n  num(n) → n\n  plus(a, b) → 1 + right(b)"]], main: "print(show(right(deep(20000))))" },
  { want: "30000\n", defs: [["build", ["n"], "if n = 0 then [] else append([n], build(n - 1))"]], main: "print(show(length(build(30000))))" },
  { want: "[1, 2, 3]\n", defs: [["build", ["n"], "if n = 0 then [] else append(build(n - 1), [n])"]], main: "print(show(build(3)))" },
  // Two calls of itself on a path (I802): the second's frame is pushed on
  // the way back up from the first.
  { want: "20001\n", types: [["Expr", "num(n: Int)", ["plus(a: Expr, b: Expr)"]]], defs: [["deep", ["n"], "if n = 0 then num(1) else plus(deep(n - 1), num(n))"], ["size", ["e"], "match e\n  num(n) → 1\n  plus(a, b) → size(a) + size(b)"]], main: "print(show(size(deep(20000))))" },
  { want: "(2, 6)\n", types: [["Expr", "num(n: Int)", ["plus(a: Expr, b: Expr)", "neg(e: Expr)"]]], defs: [["deep", ["n"], "if n = 0 then num(1) else if remainder(n, 3) = 0 then neg(deep(n - 1)) else plus(num(n), deep(n - 1))"], ["ev", ["e"], "match e\n  num(n) → n\n  plus(a, b) → ev(a) - ev(b)\n  neg(x) → 0 - ev(x)"]], main: "print(show((ev(deep(20000)), ev(deep(7)))))" },
  // A match's value given before the call, and the list's drop as the
  // way down (I804).
  { want: "30000\n", types: [["Shape", "sq(s: Float64)", ["rect(w: Float64, h: Float64)"]]], defs: [["areas", ["xs"], "if length(xs) = 0 then 0.0 else (match item at(xs, 0, sq(0.0))\n  sq(s) → s * s\n  rect(w, h) → w * h) + areas(drop(xs, 1))"]], main: "print(show(areas(map(range(30000), (i) => if remainder(i, 2) = 0 then sq(1.0) else rect(2.0, 0.5)))))" },
  // Two functions calling each other, not last (I805): the other's body
  // put in place, so each calls itself.
  // A value worked out by first beside the call (I808): `first(value at(m,
  // k), else 0) + summ(m, rest)`, an attempt, was given before the call
  // only when it was a call, a match, an if or a case being made.
  { want: "79997\n", defs: [["summ", ["m", "ks"], "match ks\n  nil → 0\n  cons(k, rest) → first(value at(m, k), else 0) + summ(m, rest)"]], main: "print(show(summ(put(put(empty map, 1, 5), 2, 7), map(range(20000), (i) => remainder(i, 3)))))" },
  // An operation a handler answers at once, beside the call, before or
  // after it (I809): its frame taken around the answer was read as code
  // that keeps the rest.
  { want: "40000\n", effects: [["Ask", "ask() returns Int"]], defs: [["go", ["n"], "if n = 0 then 0 else ask() + go(n - 1)"]], main: "print(show(handle go(20000); ask() → 2))" },
  { want: "60000\n", effects: [["Ask", "ask() returns Int"]], defs: [["go", ["n"], "if n = 0 then 0 else go(n - 1) + ask()"]], main: "print(show(handle go(20000); ask() → 3))" },
  { want: "(45000, 8, 0)\n", defs: [["ev", ["n"], "if n = 0 then 0 else 1 + od(n - 1)"], ["od", ["n"], "if n = 0 then 0 else 2 + ev(n - 1)"]], main: "print(show((ev(30000), od(5), ev(0))))" },
  // Two tree walks calling each other twice a node (I806): the other's
  // match put in place twice in one sum, each taken out with the rest of
  // the sum in its branches; a call of another function given first
  // (tick, which prints) still runs first.
  { want: "30001\n", types: [["Tree", "leaf", ["pair(a: Tree, b: Tree)"]]], defs: [["sa", ["t"], "match t\n  leaf → 1\n  pair(a, b) → sb(a) + sb(b)"], ["sb", ["t"], "match t\n  leaf → 2\n  pair(a, b) → sa(a) + sa(b)"], ["mk", ["n"], "if n = 0 then leaf else pair(mk(n - 1), leaf)"]], main: "print(show(sa(mk(20000))))" },
  { want: "3\n5\n3\n5\n23\n", types: [["Tree", "leaf", ["pair(a: Tree, b: Tree)"]]], defs: [["tick", ["x"], "{ print(show(x)); x }"], ["sa", ["t"], "match t\n  leaf → 1\n  pair(a, b) → tick(3) + sb(a) + sb(b)"], ["sb", ["t"], "match t\n  leaf → 2\n  pair(a, b) → tick(5) + sa(a) + sa(b)"], ["mk", ["n"], "if n = 0 then leaf else pair(mk(n - 1), leaf)"]], main: "print(show(sa(mk(4))))" },
];

test("recursion going down a count runs twenty thousand deep on WebAssembly (I802)", () => {
  for (const { want, types, effects, defs, main } of programs) {
    const dir = join(mkdtempSync(join(tmpdir(), "deep-counts-")), "p");
    mkdirSync(dir);
    writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
    writeFileSync(join(dir, "names.default.json"), "{}\n");
    const ask = (tool: string, args: Record<string, unknown>) => { const r = call(tool, args); assert.ok(!r.error, r.text); };
    ask("open", { path: dir });
    for (const [name, first, more] of types ?? []) {
      ask("define", { name, kind: "type", params: [], first });
      for (const c of more) ask("add_case", { at: name, case: c });
    }
    for (const [name, first] of effects ?? []) ask("define", { name, kind: "effect", first });
    for (const [d, params] of defs) ask("define", { name: d, kind: "function", params });
    for (const [d, , body] of defs) ask("replace", { at: d, find: "□", text: body });
    ask("define", { name: "main", kind: "function", params: [] });
    ask("replace", { at: "main", find: "□", text: main });
    assert.equal(spawnSync(process.execPath, [lab, "run", dir, "--evaluator"], { encoding: "utf8", env }).stdout, want);
    const wasm = join(dir, "..", "p.wasm"), made = spawnSync(process.execPath, [lab, "wasi", dir, "-o", wasm], { encoding: "utf8", env });
    assert.equal(made.status, 0, made.stderr);
    writeFileSync(join(dir, "..", "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
    const r = spawnSync(process.execPath, [join(dir, "..", "run.cjs")], { encoding: "utf8" });
    assert.equal(r.stdout, want, `${main}\n${r.stderr.split("\n").slice(0, 3).join("\n")}`);
  }
});
