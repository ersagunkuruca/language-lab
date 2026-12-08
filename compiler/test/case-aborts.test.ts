// A program's own handler whose case aborts, its operation performed in a
// function of its own (I459): the case runs where the operation is
// performed, so that function may fail there, on C and WebAssembly as the
// evaluator runs it. C stopped ("no answer, and nowhere to go") and
// WebAssembly reached unreachable: the function's type does only Ask.

import { test } from "node:test";
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { base, baseNames } from "../../ters/src/lang/load.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { runMain } from "../../ters/src/lang/run.ts";
import { ABORT_OP, INT_OPS, S, SHOW_ANY } from "../../ters/src/lang/std.ts";
import type { Id } from "../../ters/src/model.ts";
import { lowerScalar } from "../src/scalar.ts";
import { emitC } from "../src/c.ts";
import { emitWasm, runMain as runWasm } from "../src/wasm.ts";
import { compile, skip } from "./c-harness.ts";

const program = () => {
  const k = new Lang();
  const ask = k.effect("Ask", [["ask", [["by", () => k.tref("type.int")]], () => k.tref("type.int")]]);
  // cost(n) = ask(n) · 2, performed away from the handler.
  const cost = k.def("cost");
  k.define(cost, k.fn(["n"], (n) => k.call(INT_OPS.mul, k.call(ask.op.ask, n), k.int(2))));
  // quote(n) = handle cost(n); ask(by) → if 1 < by then abort("too big") else by · 10
  const quote = k.def("quote");
  k.define(quote, k.fn(["n"], (n) => k.handle(k.call(cost, n),
    [{ variant: ask.op.ask, names: ["by"], body: ([by]) => k.if(k.call(INT_OPS.less, k.int(1), by), k.call(ABORT_OP, k.lit("too big")), k.call(INT_OPS.mul, by, k.int(10))) }])));
  const tried = (n: number): Id => k.handle(k.call(quote, k.int(n)), [{ variant: ABORT_OP, names: ["why"], body: () => k.int(-1) }]);
  const main = k.def("main");
  k.define(main, k.thunk(() => k.seq(k.call(S.print, k.call(SHOW_ANY, tried(1))), k.call(S.print, k.call(SHOW_ANY, tried(5))))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const want: string[] = [];
  runMain(code, info, main, { print: (l) => want.push(l), names });
  assert.deepEqual(want, ["20", "-1"]);
  const l = lowerScalar(code, info, names, [main], { data: true, releases: true, handlers: true });
  assert.deepEqual([...l.refused.values()], []);
  return { l, main, want };
};

test("C: a case that aborts, its operation performed in another function, aborts to the handler outside", { skip }, () => {
  const { l, main, want } = program();
  const r = spawnSync(compile(emitC(l, { main }).c), []);
  assert.equal(r.status, 0, r.stderr.toString());
  assert.deepEqual(r.stdout.toString().split("\n").filter((x) => x), want);
});

test("WebAssembly: a case that aborts, its operation performed in another function, aborts to the handler outside", async () => {
  const { l, want } = program();
  const got: string[] = [];
  const st = await runWasm(l, emitWasm(l), "main", [], { print: (x: string) => got.push(x) } as never);
  assert.equal(st, 0);
  assert.deepEqual(got, want);
});
