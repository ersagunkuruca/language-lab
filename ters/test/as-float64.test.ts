// as float64 on a number written in the program (L299c, after L296's as
// int): a cast is a function. The numbers module's `as float64 :
// (Float64) -> Float64` gives its number back, so a literal given to it
// is a Float64, whatever a literal nothing settles is. (The text still
// reads another as float64 for a written decimal, Float32's: L299d.)

import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { makeRunner } from "../src/lang/run.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY, NUMBERS } from "../src/lang/library.ts";
import { ARITH } from "../src/lang/std.ts";
import { NUMBER, showType } from "../src/lang/types.ts";
import { compiledDefs } from "../../compiler/src/core-js.ts";

test("as float64 of a written number is that Float64, evaluated and compiled", () => {
  const k = new Lang(LIBRARY.code);
  const names0 = baseNames();
  const info0 = infer(base(k.code), names0, undefined, checkOptions);
  // The one on a Float64, among the as float64s of the numbers module.
  const cast = NUMBERS.exports.find((d) => {
    const t = info0.schemes.get(d)?.type;
    return LIBRARY.names[d] === "as float64" && t?.t === "fn" && t.params[0].t === "con" && t.params[0].id === NUMBER;
  })!;
  assert.ok(cast);
  assert.equal(showType(info0.schemes.get(cast)!.type, names0), "(Float64) -> Float64");
  const f = (x: number) => k.call(cast, k.lit(x));
  const sum = k.def("sum");
  k.define(sum, k.call(ARITH.add, f(0.1), f(0.2)));
  const whole = k.def("whole");
  k.define(whole, k.call(ARITH.mul, f(3), k.lit(0.5)));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  for (const d of [sum, whole]) assert.equal(showType(info.subst.zonk(info.typeOf.get(d)!), names), "Float64");
  const r = makeRunner(code, info, { print: () => {}, names });
  // Float64's own sum, as on any machine.
  assert.equal(r.value(sum), 0.30000000000000004);
  assert.equal(r.value(whole), 1.5);
  const defs = compiledDefs(code, info, names, ["sum", "whole"]) as Record<string, unknown>;
  const value = (v: unknown) => (typeof v === "function" ? (v as () => unknown)() : v);
  assert.equal(value(defs.sum), 0.30000000000000004);
  assert.equal(value(defs.whole), 1.5);
});
