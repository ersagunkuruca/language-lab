// A program's own handler whose case performs the operation it handles
// (I460): the case runs outside its handler (deep handlers, LANGUAGE.md
// "Effects you define"), so the operation in it is the next handler's.
// C and WebAssembly called the same case again, without end.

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

const program = () => {
  const k = new Lang();
  const ask = k.effect("Ask", [["ask", [["by", () => k.tref("type.int")]], () => k.tref("type.int")]]);
  // inner() = handle ask(1) + 1; ask(by) → ask(by + 1) · 2
  const inner = k.def("inner");
  k.define(inner, k.thunk(() => k.handle(k.call(INT_OPS.add, k.call(ask.op.ask, k.int(1)), k.int(1)),
    [{ variant: ask.op.ask, names: ["by"], body: ([by]) => k.call(INT_OPS.mul, k.call(ask.op.ask, k.call(INT_OPS.add, by, k.int(1))), k.int(2)) }])));
  // handle inner(); ask(by) → by · 10: inner's case asks 2, answered 20.
  const main = k.def("main");
  k.define(main, k.thunk(() => k.call(S.print, k.call(SHOW_ANY, k.handle(k.call(inner),
    [{ variant: ask.op.ask, names: ["by"], body: ([by]) => k.call(INT_OPS.mul, by, k.int(10)) }])))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const want: string[] = [];
  runMain(code, info, main, { print: (l) => want.push(l), names });
  assert.deepEqual(want, ["41"]);
  const l = lowerScalar(code, info, names, [main], { data: true, releases: true, handlers: true });
  assert.deepEqual([...l.refused.values()], []);
  return { l, main, want };
};

test("C: a case that performs the operation it handles reaches the handler outside", { skip }, () => {
  const { l, main, want } = program();
  const r = spawnSync(compile(emitC(l, { main }).c), [], { timeout: 20000 });
  assert.equal(r.status, 0, r.stderr.toString());
  assert.deepEqual(r.stdout.toString().split("\n").filter((x) => x), want);
});

test("WebAssembly: a case that performs the operation it handles reaches the handler outside", async () => {
  const { l, want } = program();
  const got: string[] = [];
  const st = await runWasm(l, emitWasm(l), "main", [], { print: (x: string) => got.push(x) } as never);
  assert.equal(st, 0);
  assert.deepEqual(got, want);
});
