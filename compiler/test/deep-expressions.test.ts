// Expressions nested thousands of levels deep, as a tool writes them, run
// the same in the evaluator and compiled for every target (I9011, found by
// REVIEW-2026-12-14 §3). Lowering walks an expression by recursion and ran
// out of JavaScript's stack at about 300 levels; split-deep.ts cuts such a
// definition into several first. The checker's side is
// ters/test/deep-expressions.test.ts.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { base, baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { NONE, S, SHOW_ANY, SOME } from "../../ters/src/lang/std.ts";
import { subtree, type Id, type NodeOf } from "../../ters/src/model.ts";
import { B } from "../../ters/src/prelude.ts";
import { isPiece, splitDeep } from "../src/split-deep.ts";
import { wasiImportsSource } from "../src/wasi-imports.ts";

const lab = join(import.meta.dirname, "../../ters/cli/ters.ts");
// Its answers worked out when run, not when compiled (bake.ts).
const env = { ...process.env, TERS_NO_KEPT_OUTPUT: "1", NO_BAKE: "1" };

const levels = (n: number, first: Id, level: (e: Id, i: number) => Id) => { let e = first; for (let i = 0; i < n; i++) e = level(e, i); return e; };

function program(): { k: Lang; want: string } {
  const k = new Lang(), said: string[] = [], show: Id[] = [];
  const print = (e: Id) => k.call(S.print, k.call(SHOW_ANY, e));
  const def = (name: string, x: number, want: string, body: (x: Id) => Id) => {
    const d = k.def(name);
    k.define(d, k.fn(["x"], (x) => k.call(B.add, k.lit(0.5), body(x))));
    show.push(print(k.call(d, k.lit(x))));
    said.push(want);
  };
  def("sum", 0, "10000.5", (x) => levels(10_000, k.x(x), (e) => k.call(B.add, e, k.lit(1))));
  def("sum the other way", 0, "1000.5", (x) => levels(1000, k.x(x), (e) => k.call(B.add, k.lit(1), e)));
  // x is less than one of 0, 1, … 999 from the outside in: the first more than it.
  def("else ifs", 234, "235.5", (x) => levels(1000, k.lit(-1), (e, i) => k.if(k.call(S.less, x, k.lit(999 - i)), k.lit(999 - i), e)));
  def("let values", 0, "1000.5", (x) => levels(1000, k.x(x), (e) => k.let("v", e, (v) => k.call(B.add, v, k.lit(1)))));
  def("let bodies", 7, "507.5", (x) => levels(500, k.x(x), (e, i) => k.let(`b${i}`, k.call(B.add, x, k.lit(-6)), (b) => k.call(B.add, b, e))));
  def("functions", 4, "4.5", (x) => levels(1000, k.x(x), (e) => k.call(k.fn([], () => e))));
  def("matches", 3, "502.5", (x) => levels(500, k.lit(2), (e, i) => k.match(k.call(SOME, k.lit(1)), [{ variant: SOME, names: [`v${i}`], body: ([v]) => k.call(B.add, v, e) }, { variant: NONE, names: [], body: () => k.x(x) }])));
  // Each search was lowered twice, so forty of them would never be done (I9087).
  def("firsts", 1, "1.5", (x) => levels(40, k.x(x), (e) => k.call(S.first, k.thunk(() => k.call(B.div, e, x)), k.thunk(() => k.lit(3)))));
  // No answer where x is 0, which first takes from the innermost piece out.
  const divided = k.def("divided");
  k.define(divided, k.fn(["x"], (x) => levels(500, k.lit(8), (e) => k.call(B.div, e, x))));
  for (const x of [1, 0]) { show.push(print(k.call(S.first, k.thunk(() => k.call(divided, k.lit(x))), k.thunk(() => k.lit(-1.5))))); said.push(x ? "8" : "-1.5"); }
  // A table whose last case is the loop's next round, many thousands of them.
  const steps = k.def("steps");
  k.define(steps, k.fn(["x", "count"], (x, count) => levels(600, k.call(steps, k.call(B.add, x, k.lit(-1)), k.call(B.add, count, k.lit(1))),
    (e, i) => k.if(k.call(S.less, x, k.lit(i + 1)), k.call(B.add, count, k.lit(0.5)), e))));
  show.push(print(k.call(steps, k.lit(300_000), k.lit(0))));
  said.push("299401.5");
  // The same with a value of any type along, lets between, and printing.
  const loops = k.def("loops");
  k.define(loops, k.fn(["x", "kept"], (x, kept) => levels(300, k.let("y", k.call(B.add, x, k.lit(-1)), (y) => k.let("_", print(x), () => k.call(loops, y, kept))),
    (e, i) => k.let(`b${i}`, k.call(B.add, x, k.lit(1)), (b) => k.if(k.call(S.less, b, k.lit(i + 2)), kept, e)))));
  show.push(print(k.call(loops, k.lit(302), k.call(S.less, k.lit(1), k.lit(2)))), print(k.call(loops, k.lit(300), k.lit(7))));
  said.push("302", "301", "300", "true", "300", "7");
  // One that calls itself from the innermost level with more to do after,
  // twice, or for its own next round, and one that calls another that may
  // not end, with budgets a step too small and just enough.
  const fueled = (n: number, e: () => Id) => print(k.call(S.first, k.thunk(() => k.call(S.fuel, k.lit(n), k.thunk(e))), k.thunk(() => k.lit(-1))));
  const table = (x: Id, last: Id) => levels(500, last, (e, i) => k.if(k.call(S.less, x, k.lit(i + 1)), k.lit(i), e));
  const less1 = (x: Id, by: number) => k.call(B.add, x, k.lit(-by));
  const counted = k.def("counted"), twice = k.def("twice"), again = k.def("again"), ending = k.def("ending"), after = k.def("after");
  k.define(counted, k.fn(["x"], (x) => table(x, k.call(B.add, k.lit(1), k.call(counted, less1(x, 1))))));
  k.define(twice, k.fn(["x"], (x) => table(x, k.call(B.add, k.call(twice, less1(x, 1)), k.call(twice, less1(x, 2))))));
  k.define(again, k.fn(["x", "kept"], (x, kept) => levels(500, k.call(again, less1(x, 1), k.call(again, less1(x, 2), k.call(B.add, kept, k.lit(1)))), (e, i) => k.if(k.call(S.less, x, k.lit(i + 1)), kept, e))));
  k.define(ending, k.fn(["x"], (x) => k.if(k.call(S.less, x, k.lit(1)), k.lit(0), k.call(ending, less1(x, 1)))));
  k.define(after, k.fn(["x"], (x) => levels(500, k.call(ending, x), (e) => k.call(B.add, k.lit(1), e))));
  for (const [run, steps, answer] of [
    [() => k.call(counted, k.lit(504.5)), 6, 504], [() => k.call(twice, k.lit(502.5)), 9, 2495],
    [() => k.call(again, k.lit(502.5), k.lit(0)), 9, 4], [() => k.call(after, k.lit(5.5)), 6, 500],
  ] as [() => Id, number, number][]) {
    show.push(print(run()), fueled(steps - 1, run), fueled(steps, run));
    said.push(`${answer}`, "-1", `${answer}`);
  }
  // Thousands of rounds, each waiting for the next.
  show.push(print(k.call(counted, k.lit(5_000))));
  said.push("5000");
  // One run forwards and backwards.
  const both = k.def("both");
  k.define(both, k.fn(["x"], (x) => levels(400, k.x(x), (e) => k.call(B.add, e, k.lit(1)))));
  const [port] = (k.code.nodes[(k.code.nodes[both] as NodeOf<"def">).body!] as NodeOf<"lambda">).params;
  show.push(print(k.call(both, k.lit(3))), print(k.solve(both, { out: k.lit(407) }, { [port]: "x" }, ({ [port]: x }) => k.x(x))));
  said.push("403", "7");
  // What it does is done in order.
  const says = k.def("says");
  k.define(says, k.fn(["x"], (x) => levels(400, print(x), (e, i) => k.let("_", print(k.lit(399 - i)), () => e))));
  show.push(k.call(says, k.lit(0.25)));
  said.push(...Array.from({ length: 400 }, (_, i) => `${i}`), "0.25");
  k.define(k.def("main"), k.thunk(() => k.seq(...show)));
  return { k, want: said.map((s) => `${s}\n`).join("") };
}

test("programs nested hundreds and thousands of levels deep run the same on every target", () => {
  const { k, want } = program(), dir = mkdtempSync(join(tmpdir(), "deep-")), p = join(dir, "p");
  mkdirSync(p);
  writeFileSync(join(p, "code.json"), JSON.stringify(k.code) + "\n");
  writeFileSync(join(p, "names.default.json"), JSON.stringify(k.names) + "\n");
  const ters = (...args: string[]) => { const r = spawnSync(process.execPath, [lab, ...args], { encoding: "utf8", env }); assert.equal(r.status, 0, `${args[0]}: ${r.stderr.slice(0, 1000)}`); return r.stdout; };
  const run = (cmd: string, ...args: string[]) => { const r = spawnSync(cmd, args, { encoding: "utf8" }); return r.stdout || r.stderr.slice(0, 1000); };
  try {
    assert.equal(ters("run", p, "--evaluator"), want, "the evaluator");
    ters("compile", p, "-o", join(dir, "p.mjs"));
    assert.equal(run(process.execPath, join(dir, "p.mjs")), want, "JavaScript");
    ters("native", p, "-o", join(dir, "native"));
    assert.equal(run(join(dir, "native")), want, "C");
    const wasm = join(dir, "p.wasm");
    ters("wasi", p, "-o", wasm);
    writeFileSync(join(dir, "run.cjs"), `const { readFileSync } = require("node:fs"), { WASI } = require("node:wasi"); ${wasiImportsSource}
const w = new WASI({ version: "preview1", args: ["p"], returnOnExit: true });
process.exitCode = w.start(new WebAssembly.Instance(new WebAssembly.Module(readFileSync(${JSON.stringify(wasm)})), wasiImports(w)));
`);
    assert.equal(run(process.execPath, join(dir, "run.cjs")), want, "WebAssembly");
  } finally { rmSync(dir, { recursive: true, force: true }); }
});

test("only a definition deeper than people write is cut, into parts that call each other", () => {
  const cut = (n: number) => {
    const k = new Lang(), d = k.def("d");
    k.define(d, k.fn(["x"], (x) => k.call(B.add, k.lit(0.5), levels(n, k.x(x), (e) => k.call(B.add, e, k.lit(1))))));
    const code = base(k.code), names = { ...baseNames(), ...k.names }, info = infer(code, names, undefined, checkOptions);
    const out = splitDeep(code, info, names);
    if (out.code === code) return 0;
    // Its types are what a check of it finds.
    const again = infer(out.code, out.names, undefined, checkOptions);
    assert.deepEqual(again.errors.map((e) => e.message), []);
    return out.code.defs.filter(isPiece).length;
  };
  assert.equal(cut(200), 0);
  assert.equal(cut(1000), 10);
  // One whose loop goes on from the innermost level: it alone calls itself.
  const k = new Lang(), d = k.def("d");
  k.define(d, k.fn(["x", "kept"], (x, kept) => levels(600, k.call(d, k.call(B.add, x, k.lit(-1)), kept), (e, i) => k.if(k.call(S.less, x, k.lit(i)), kept, e))));
  const code = base(k.code), names = { ...baseNames(), ...k.names }, out = splitDeep(code, infer(code, names, undefined, checkOptions), names);
  assert.deepEqual(infer(out.code, out.names, undefined, checkOptions).errors.map((e) => e.message), []);
  assert.deepEqual(out.code.defs.filter((x) => subtree(out.code, x).some((y) => { const n = out.code.nodes[y]; return n.kind === "ref" && n.target === d; })), [d]);
});
