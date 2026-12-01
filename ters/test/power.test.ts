// A whole power in the base's own type (L299l, Ersagun 2026-12-01).
// power was Int's or Float64's pow, so a decimal nothing settles went
// through a Float64: 0.1 to the 2 was 0.010000000000000002, not 0.01.
// Now it is Power's (std.ts), an interface Int, Float64, Float32,
// Rational and Algebraic (L299y) implement. Evaluated and compiled the same.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../mcp/server.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { makeRunner } from "../src/lang/run.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import type { Id } from "../src/model.ts";
import { ARITH, S, SHOW_ANY, WHOLE_POWER } from "../src/lang/std.ts";
import { CHOICE, NUMBER } from "../src/lang/types.ts";
import { compiledDefs } from "../../compiler/src/core-js.ts";

const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), "power-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  return dir;
};
const did = (name: string, input: Record<string, unknown>) => { const r = call(name, input); assert.ok(!r.error, `${name}: ${r.text}`); return r.text; };

test("typed: a power is exact in the base's own type", () => {
  did("open", { path: fresh() });
  assert.equal(did("eval", { text: "power(0.1, 2) = 0.01" }), "= true : Bool");
  assert.equal(did("eval", { text: "power(1.5, 0) = 1" }), "= true : Bool");
  assert.equal(did("eval", { text: "power(−0.5, 3) = −0.125" }), "= true : Bool");
  assert.match(did("eval", { text: "power(2, 100)" }), /^= 1267650600228229401496703205376 : /);
  // A negative power is the inverse's; 0 has none, and an Int has none.
  assert.equal(did("eval", { text: "first(power(0.5, −2), else 0) = 4" }), "= true : Bool");
  assert.equal(did("eval", { text: "first(power(−0.5, −3), else 0) = −8" }), "= true : Bool");
  assert.equal(did("eval", { text: "first(power(0.5 − 0.5, −1), else 7) = 7" }), "= true : Bool");
  assert.equal(did("eval", { text: "first(power(as int(3), −1), else 7)" }), "= 7 : Int");
  // A Float64 keeps its own pow, a Float32 that rounded once.
  assert.equal(did("eval", { text: "power(as float64(0.1), 2) = 0.01" }), "= false : Bool");
  assert.equal(did("eval", { text: "power(sqrt(2), 2)" }), "= 2 : Float64");
  assert.equal(did("eval", { text: "power(as float32(0.1), 2)" }), "= 0.010000001 : Float32");
  // An exact root's is exact too (L299y): √2 to the 2 is 2. (Evaluated:
  // compiled code holds no Algebraic values yet.)
  assert.equal(did("eval", { text: "first(power(root(2, 2), 2) = 2, else false)" }), "= true : Bool");
  assert.equal(did("eval", { text: 'first(show(power(root(2, 2), 3)), else "")' }), '= "√8" : Text');
  assert.equal(did("eval", { text: 'first(show(power(root(2, 2), 100)), else "")' }), '= "1125899906842624" : Text');
  assert.equal(did("eval", { text: 'first(show(power(root(2, 3), −3)), else "")' }), '= "1/2" : Text');
  assert.equal(did("eval", { text: 'first(show(power(root(2, 2), 0)), else "")' }), '= "1" : Text');
});

test("the same evaluated and compiled", () => {
  const k = new Lang(LIBRARY.code);
  const shown = (name: string, x: () => Id) => { const d = k.def(name); k.define(d, k.call(SHOW_ANY, x())); return d; };
  const or = (x: () => Id, otherwise: () => Id) => k.call(S.first, k.thunk(x), k.thunk(otherwise));
  const defs: Record<string, Id> = {
    squared: shown("squared", () => k.call(WHOLE_POWER, k.lit(0.1), k.int(2))),
    sum: shown("sum", () => k.call(ARITH.add, k.call(WHOLE_POWER, k.lit(0.1), k.int(2)), k.call(WHOLE_POWER, k.lit(0.2), k.int(2)))),
    large: shown("large", () => k.call(WHOLE_POWER, k.int(2), k.int(100))),
    inverse: shown("inverse", () => or(() => k.call(WHOLE_POWER, k.lit(2.5), k.int(-2)), () => k.lit(0.5))),
    none: shown("none", () => or(() => k.call(WHOLE_POWER, k.call(ARITH.sub, k.lit(0.5), k.lit(0.5)), k.int(-1)), () => k.lit(7.5))),
    float: shown("float", () => k.call(S.equal, k.call(WHOLE_POWER, k.at(NUMBER, 0.1), k.int(2)), k.at(NUMBER, 0.01))),
  };
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const want = { squared: "0.01", sum: "0.05", large: "1267650600228229401496703205376", inverse: "0.16", none: "7.5", float: "false" };
  const r = makeRunner(code, info, { print: () => {}, names });
  assert.deepEqual(Object.fromEntries(Object.entries(defs).map(([n, d]) => [n, r.value(d)])), want);
  const made = compiledDefs(code, info, names, Object.keys(want)) as Record<string, unknown>;
  const value = (v: unknown) => (typeof v === "function" ? (v as () => unknown)() : v);
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((n) => [n, value(made[n])])), want);
});

// With the exponent known not to be negative there is nothing to handle:
// no first is needed, as remainder(n, 3) needs none.
test("a power to an exponent known not negative has no Choice", () => {
  const k = new Lang(LIBRARY.code);
  const plain = k.def("plain"), may = k.def("may fail");
  k.define(plain, k.fn(["x"], (x) => k.call(WHOLE_POWER, k.call(ARITH.add, x, k.at(NUMBER, 0.5)), k.int(3))));
  k.define(may, k.fn(["x", "n"], (x, n) => k.call(WHOLE_POWER, k.call(ARITH.add, x, k.at(NUMBER, 0.5)), n)));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const effects = (d: Id) => { const t = info.subst.zonk(info.typeOf.get(d)!); return t.t === "fn" ? t.eff.effs : null; };
  assert.deepEqual(effects(plain), []);
  assert.deepEqual(effects(may), [CHOICE]);
});
