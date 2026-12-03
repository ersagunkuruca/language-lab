// A chain of formulas, each reading the one before (GAPS round 26 R2,
// I408): reading the last ran each inside the next and overflowed the
// stack in Cells (cells.ts) at under a thousand, for the evaluator and the
// core IR's JavaScript alike. Each formula reads the one before twice, as
// the GAPS probe does, so a formula run again at each read would take
// 2^n runs.
import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../../ters/src/lang/dsl.ts";
import { infer } from "../../ters/src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../../ters/src/lang/load.ts";
import { runMain } from "../../ters/src/lang/run.ts";
import { CELL_OPS, INT_OPS, S, SHOW_ANY } from "../../ters/src/lang/std.ts";
import { compiledDefs } from "../src/core-js.ts";

const LINKS = 5000;

// chain(c, n): n formulas, each (x + x + x + 1) mod 1024 of the one before.
function chainProgram() {
  const k = new Lang(), chain = k.def("chain"), main = k.def("main");
  k.define(chain, k.fn(["c", "n"], (c, n) => k.if(k.call(INT_OPS.less, k.x(n), k.int(1)), k.x(c),
    k.call(chain, k.call(CELL_OPS.formula, k.thunk(() => k.call(INT_OPS.bitAnd,
      k.call(INT_OPS.add, k.call(INT_OPS.add, k.call(CELL_OPS.read, k.x(c)), k.call(CELL_OPS.read, k.x(c))), k.call(INT_OPS.add, k.call(CELL_OPS.read, k.x(c)), k.int(1))),
      k.int(1023)))), k.call(INT_OPS.sub, k.x(n), k.int(1))))));
  const show = (x: number) => k.call(S.print, k.call(SHOW_ANY, x));
  k.define(main, k.thunk(() => k.let("c", k.call(CELL_OPS.cell, k.int(1)), (c) => k.let("top", k.call(chain, k.x(c), k.int(LINKS)), (top) =>
    k.seq(show(k.call(CELL_OPS.read, k.x(top))), k.call(CELL_OPS.write, k.x(c), k.int(2)), show(k.call(CELL_OPS.read, k.x(top))))))));
  const code = base(k.code), names = baseNames(k.names), info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  return { code, names, info, main };
}
const want = [1, 2].map((x) => { for (let i = 0; i < LINKS; i++) x = (3 * x + 1) & 1023; return String(x); });

test(`a chain of ${LINKS} formulas read from its end, then again after a write, in the evaluator (I408)`, () => {
  const { code, names, info, main } = chainProgram();
  const out: string[] = [];
  runMain(code, info, main, { print: (l) => out.push(l), names });
  assert.deepEqual(out, want);
});

test(`a chain of ${LINKS} formulas read from its end, then again after a write, in the core IR's JavaScript (I408)`, () => {
  const { code, names, info } = chainProgram();
  const out: string[] = [];
  compiledDefs(code, info, names, ["main"], { print: (l) => out.push(l) }).main();
  assert.deepEqual(out, want);
});
