// A pin keeps what its definition's numbers may be (I2064): one used with
// 0.5 can't be an Int, and a number nothing else settles is what its
// literals make it. So pinning a definition changes nothing its callers
// see, in the editor and in a published module alike.

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { root } from "../src/io.ts";
import { ARITH } from "../src/lang/std.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames, checkOptions, loadProgram, optionsWith } from "../src/lang/load.ts";
import { makeRunner, resolvedFor, showValue } from "../src/lang/run.ts";
import { atLeastAsGeneral, pinsOf } from "../src/lang/signatures.ts";

// Three times a number, one less from a half up, and a number on its own.
function small_() {
  const k = new Lang();
  const scaled = k.def("scaled"), small = k.def("small"), tenths = k.def("tenths");
  k.define(scaled, k.fn(["x"], (x) => k.call(ARITH.mul, x, k.lit(3))));
  k.define(small, k.fn(["x"], (x) => k.if(k.call(ARITH.less, x, k.lit(0.5)), x, k.call(ARITH.sub, x, k.lit(1)))));
  k.define(tenths, k.call(ARITH.add, k.lit(0.1), k.lit(0.2)));
  return { k, scaled, small, tenths };
}
const checked = (k: Lang, pinned: string[]) => {
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors, []);
  const pins = pinsOf(info, pinned);
  return { code, names, pins, info: infer(code, names, undefined, optionsWith(pins)) };
};

test("a pinned definition is called at the numbers it was called at", () => {
  const { k, small, tenths, scaled } = small_();
  const at = k.def("at"), sum = k.def("sum of tenths"), six = k.def("six");
  k.define(at, k.call(small, k.lit(3)));
  k.define(sum, k.call(ARITH.add, tenths, k.lit(0)));
  k.define(six, k.call(scaled, k.lit(2)));
  for (const pinned of [[], [small, tenths, scaled]]) {
    const { code, names, info } = checked(k, pinned);
    assert.deepEqual(info.errors, []);
    const run = makeRunner(code, info, { print: () => {}, names });
    assert.deepEqual([at, sum, six].map((d) => showValue(run.value(d), code, names)), ["ratio(2, 1)", "ratio(3, 10)", "6"], pinned.length ? "pinned" : "not pinned");
  }
});

test("a pin that lets a number be an Int refuses a fraction in its definition", () => {
  const { k, scaled } = small_();
  const { pins } = checked(k, [scaled]);
  const halved = new Lang(), same = halved.def("scaled");
  halved.define(same, halved.fn(["x"], (x) => halved.call(ARITH.mul, x, halved.lit(0.5))));
  const code = base(halved.code), names = baseNames(halved.names);
  const errors = infer(code, names, undefined, optionsWith({ [same]: pins[scaled] })).errors;
  assert.match(errors[0]?.message ?? "", /scaled is pinned to .* at any number, and a number with a fraction part here can't be an Int/);
  // And may not take its place in a program that uses it (L111).
  const now = pinsOf(infer(code, names, undefined, checkOptions), [same])[same];
  assert.deepEqual([atLeastAsGeneral(now, pins[scaled]), atLeastAsGeneral(pins[scaled], now)], [false, true]);
});

test("Markov's walk, pinned, runs", () => {
  const { code, pres: { names }, named } = loadProgram(join(root, "examples", "markov-page"));
  const walk = named("walk"), info = infer(code, names, undefined, checkOptions);
  const pinned = infer(code, names, undefined, optionsWith(pinsOf(info, [walk])));
  assert.deepEqual(pinned.errors, []);
  resolvedFor(code, pinned, names);
});
