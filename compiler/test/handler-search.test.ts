// A program's own handler around a search with several answers (I482):
// each answer goes on to the rest of the search outside the handler, so
// an operation in the rest is the next handler's, as the evaluator runs
// it. C and WebAssembly refused it ("handles Ask around a wait or several
// answers (not lowered yet)"); while the rest runs, the handler's frame is
// now taken, as a perform takes it for its case, and given back however
// the rest ends.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { base, baseNames } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { runMain } from "../../ters/src/lang/run.ts";
import { INT_OPS, S, SHOW_ANY } from "../../ters/src/lang/std.ts";
import { lowerScalar } from "../src/scalar.ts";
import { emitC } from "../src/c.ts";
import { emitWasm, runMain as runWasm } from "../src/wasm.ts";
import { compile, skip } from "./c-harness.ts";

const program = (expected: string[]) => {
  const k = new Lang();
  const ask = k.effect("Ask", [["ask", [], () => k.tref("type.int")]]);
  // pick() = { a = ask(); b = one of([1, 2, 3]); if a + b = 4 then b else fail() }
  const pick = k.def("pick");
  k.define(pick, k.thunk(() => k.let("a", k.call(ask.op.ask), (a) => k.let("b", k.call(S.oneOf, k.list(k.int(1), k.int(2), k.int(3))), (b) =>
    k.if(k.call(S.equal, k.call(INT_OPS.add, a, b), k.int(4)), b, k.call(S.fail))))));
  // mid() = { x = (handle pick(); ask() → 2); x + ask() }: the second ask
  // is outside the inner handler, so the outer one's.
  const mid = k.def("mid");
  k.define(mid, k.thunk(() => k.let("x", k.handle(k.call(pick), [{ variant: ask.op.ask, names: [], body: () => k.int(2) }]), (x) =>
    k.call(INT_OPS.add, x, k.call(ask.op.ask)))));
  // all(handle pick(); ask() → 2), and handle all(mid()); ask() → 1000
  const main = k.def("main");
  k.define(main, k.thunk(() => k.seq(
    k.call(S.print, k.call(SHOW_ANY, k.call(S.all, k.thunk(() => k.handle(k.call(pick), [{ variant: ask.op.ask, names: [], body: () => k.int(2) }]))))),
    k.call(S.print, k.call(SHOW_ANY, k.handle(k.call(S.all, k.thunk(() => k.call(mid))), [{ variant: ask.op.ask, names: [], body: () => k.int(1000) }]))),
  )));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const want: string[] = [];
  runMain(code, info, main, { print: (l) => want.push(l), names });
  assert.deepEqual(want, expected);
  const l = lowerScalar(code, info, names, [main], { data: true, releases: true, handlers: true });
  assert.deepEqual([...l.refused.values()], []);
  return { l, main, want };
};
const WANT = ["[2]", "[1002]"];

test("C: a program's own handler around a search answers each answer, the rest outside it", { skip }, () => {
  const { l, main, want } = program(WANT);
  const r = spawnSync(compile(emitC(l, { main }).c), [], { timeout: 20000 });
  assert.equal(r.status, 0, r.stderr.toString());
  assert.deepEqual(r.stdout.toString().split("\n").filter((x) => x), want);
});

test("WebAssembly: a program's own handler around a search answers each answer, the rest outside it", async () => {
  const { l, want } = program(WANT);
  const got: string[] = [];
  const st = await runWasm(l, emitWasm(l), "main", [], { print: (x: string) => got.push(x) } as never);
  assert.equal(st, 0);
  assert.deepEqual(got, want);
});
