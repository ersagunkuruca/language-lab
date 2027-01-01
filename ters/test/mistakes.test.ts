// One ordinary mistake in a program that is otherwise right: what the
// checker says of it. Each was found by making one mistake at a time in
// the example programs: it was accepted, stopped the checker, or was said
// somewhere else.
import { test } from "node:test";
import assert from "node:assert/strict";
import type { Id } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames } from "../src/lang/load.ts";
import { ARITH, S } from "../src/lang/std.ts";

// The errors, each with the name of the definition or the input it is at.
const said = (build: (k: Lang) => void): string[] => {
  const k = new Lang();
  build(k);
  return infer(base(k.code), baseNames(k.names)).errors.map((e) => e.message);
};

test("an input left out is said when the one given is a number reached by name", () => {
  // turn = 2 · 3.14; turn · 220 with the 220 left out.
  const step = said((k) => k.define(k.def("wave"), k.let("turn", k.call(ARITH.mul, k.lit(2), k.lit(3.14)), (turn) => k.call(ARITH.mul, turn))));
  assert.deepEqual(step, ["multiply takes 2 inputs, given 1"]);
  // A definition that is a number.
  const named = said((k) => { const won = k.def("won"); k.define(won, k.lit(600)); k.define(k.def("over"), k.call(S.equal, k.x(won))); });
  assert.deepEqual(named, ["equal takes 2 inputs, given 1"]);
});

test("a pair given for two inputs is still both of them", () => {
  // Twice the pair, through a step: what it is twice of isn't a number.
  assert.deepEqual(said((k) => k.define(k.def("twice as long"), k.fn(["sides"], (sides) => k.let("longer", k.call(ARITH.mul, k.lit(2), sides), (longer) => k.call(ARITH.mul, longer))))), []);
  assert.deepEqual(said((k) => k.define(k.def("area"), k.fn(["sides"], (sides) => k.call(ARITH.mul, sides)))), []);
});
