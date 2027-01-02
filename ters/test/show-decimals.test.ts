// A Float64 to a fixed number of decimals (BACKLOG I93): show decimals,
// rounding half away from 0 and keeping trailing zeros. Evaluated and
// compiled to JS, which must agree.

import { test } from "node:test";
import assert from "node:assert/strict";
import { session } from "./text-session.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { makeRunner, type Value } from "../src/lang/run.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { showType } from "../src/lang/types.ts";
import type { Id } from "../src/model.ts";
import { compiledDefs } from "../../compiler/src/core-js.ts";
import { both } from "./library-call.ts";

const lib = (name: string) => LIBRARY.modules.flatMap((m) => m.exports).find((d) => LIBRARY.names[d] === name)!;

test("show decimals: fixed places, trailing zeros kept, no -0", async () => {
  const k = new Lang(LIBRARY.code);
  const cases: [number, number, string][] = [
    [3.14159, 2, "3.14"], [2.5, 3, "2.500"], [-1.25, 1, "-1.3"], [0.5, 0, "1"], [-0.0004, 3, "0.000"],
    [-0.0006, 3, "-0.001"], [1234.5678, 2, "1234.57"], [0.05, 1, "0.1"], [7, 0, "7"], [0.999, 2, "1.00"], [0.007, 3, "0.007"],
  ];
  const names = cases.map(([x, p], i) => { const d = k.def(`case ${i}`); k.define(d, k.call(lib("show decimals"), k.lit(x), k.lit(p))); return `case ${i}`; });
  const code = base(k.code), nm = baseNames(k.names), info = infer(code, nm, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  assert.equal(showType(info.subst.zonk(info.typeOf.get(lib("show decimals"))!), nm), "(Float64, Int) -> Text");
  const r = makeRunner(code, info, { print: () => {}, names: nm });
  const defOf = (n: string) => code.defs.find((d) => nm[d] === n)! as Id;
  assert.deepEqual(names.map((n) => r.value(defOf(n)) as Value), cases.map(([, , want]) => want));
  const defs = compiledDefs(code, info, nm, names) as unknown as Record<string, unknown>;
  assert.deepEqual(names.map((n) => (typeof defs[n] === "function" ? (defs[n] as () => Value)() : defs[n])), cases.map(([, , want]) => want));
});

// The digits of the number the Float64 exactly is, worked out in whole
// numbers: x is top over a power of two.
function exact(x: number, places: number): string {
  let top = Math.abs(x), bottom = 1n;
  while (!Number.isInteger(top)) { top *= 2; bottom *= 2n; }
  const scale = 10n ** BigInt(places), steps = (2n * BigInt(top) * scale + bottom) / (2n * bottom);
  return (x < 0 && steps > 0n ? "-" : "") + steps / scale + (places > 0 ? "." + String(steps % scale).padStart(places, "0") : "");
}

test("show decimals: every digit is the Float64's own, however large, small or close to a half (I2076)", () => {
  const { evaluator, core } = both("show decimals");
  let seed = 7;
  const random = () => (seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31;
  const cases: [number, number][] = [
    [1e21, 2], [1e300, 1], [1.7976931348623157e308, 0], [0.1, 30], [5e-324, 5], [5e-324, 330], [-1e-20, 25], [1.115, 2], [-1.115, 2], [1.005, 2], [2 ** 53 + 2, 3], [4503599627370495.5, 0], [0.49999999999999994, 0], [-0, 2],
    ...Array.from({ length: 300 }, (): [number, number] => {
      const [kind, places] = [Math.floor(random() * 4), Math.floor(random() * 8)];
      return [(random() < 0.5 ? -1 : 1) * (kind === 0 ? Math.floor(random() * 1e6) / 10 ** (places + 1) : kind === 1 ? random() * 2 ** (random() * 120 - 60) : kind === 2 ? Math.floor(random() * 4000) / 8 : random() * 1e4), places];
    })];
  for (const [x, places] of cases) {
    const want = exact(x, places);
    assert.equal(evaluator(x, BigInt(places) as unknown as Value), want, `${x} to ${places} places`);
    assert.equal(core(x, places), want, `${x} to ${places} places, compiled`);
  }
});

// Places below 0 round to tens, hundreds and so on, at each number type
// (I2088): an exact number kept every digit.
test("show decimals: places below 0 at a Float64, a fraction and an Algebraic (I2088)", () => {
  const { s } = session();
  for (const type of ["as float64", "as fraction", "as algebraic"]) {
    const all = (x: string) => s.eval(`map([0, -1, -2, -3, -9], (p) => show decimals(${type}(${x}), p))`).replace(/ : .*$/, "");
    assert.equal(all("1250"), '= ["1250", "1250", "1300", "1000", "0"]', type);
    assert.equal(all("-1245"), '= ["-1245", "-1250", "-1200", "-1000", "0"]', type);
  }
  assert.equal(s.eval("show decimals(as fraction(2999) / 2, -1)").replace(/ : .*$/, ""), '= "1500"');
});
