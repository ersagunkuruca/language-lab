// A decimal nothing settles is an exact fraction (L299, Ersagun
// 2026-11-30: "I type a number I expect that to be exactly that number
// until stated otherwise"). 0.1 + 0.2 = 0.3 is true, and the sum shows as
// 0.3. A use that needs a Float64 (sqrt, as float64) settles it as
// before, and a shader's numbers are Float64s, since a GPU has no exact
// fractions. Evaluated and compiled the same.

import { test } from "node:test";
import assert from "node:assert/strict";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { call } from "../mcp/server.ts";
import { loadProgram } from "../src/lang/load.ts";
import { infer } from "../src/lang/infer.ts";
import { compiledDefs } from "../../compiler/src/core-js.ts";
import { lowerScalar } from "../../compiler/src/scalar.ts";

const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), "exact-decimals-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  return dir;
};
const did = (name: string, input: Record<string, unknown>) => { const r = call(name, input); assert.ok(!r.error, `${name}: ${r.text}`); return r.text; };

test("0.1 + 0.2 = 0.3: decimals nothing settles are exact, and show as their digits", () => {
  did("open", { path: fresh() });
  assert.equal(did("eval", { text: "0.1 + 0.2 = 0.3" }), "= true : Bool");
  assert.equal(did("eval", { text: "show(0.1 + 0.2)" }), '= "0.3" : Text');
  assert.equal(did("eval", { text: "show(1.5 · 2)" }), '= "3" : Text');
  assert.equal(did("eval", { text: "show(0.05 − 1.3)" }), '= "-1.25" : Text');
  assert.equal(did("eval", { text: "show(0.001 · 0.001)" }), '= "0.000001" : Text');
  assert.equal(did("eval", { text: "0.5 < 0.75" }), "= true : Bool");
  // Past what a Float64 holds: every digit kept.
  assert.equal(did("eval", { text: "show(0.1 + 100000000000000000000)" }), '= "100000000000000000000.1" : Text');
  // A fraction whose digits never end shows as top/bottom.
  assert.equal(did("eval", { text: "show(first(fraction(1, 3), else as fraction(0)))" }), '= "1/3" : Text');
  assert.equal(did("eval", { text: "show(first(fraction(1, 3), else as fraction(0)) + 0.5)" }), '= "5/6" : Text');
});

test("a use that needs a Float64 settles a decimal as one, and as float64 says so", () => {
  did("open", { path: fresh() });
  assert.equal(did("eval", { text: "sqrt(0.25)" }), "= 0.5 : Float64");
  assert.equal(did("eval", { text: "0.1 + 0.2 + sqrt(4)" }), "= 2.3 : Float64");
  assert.equal(did("eval", { text: "as float64(0.1) + as float64(0.2) = as float64(0.3)" }), "= false : Bool");
});

test("compiled code gives the evaluator's exact answers; a shader's decimals are Float64s", () => {
  const dir = fresh();
  did("open", { path: dir });
  did("define", { name: "same", kind: "value" });
  did("replace", { at: "same", find: "□", text: "0.1 + 0.2 = 0.3" });
  did("define", { name: "shown", kind: "value" });
  did("replace", { at: "shown", find: "□", text: "show([0.1 + 0.2, 0.5 · 0.5, 2.5 − 0.5])" });
  did("define", { name: "tint", kind: "function", params: ["x"] });
  did("replace", { at: "tint", find: "□", text: "x · 0.5 + 0.25" });
  assert.equal(did("eval", { text: "shown" }), '= "[0.3, 0.25, 2]" : Text');
  const p = loadProgram(dir), names = p.pres.names;
  const info = infer(p.code, names, undefined, p.options);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const defs = compiledDefs(p.code, info, names, ["same", "shown"]) as Record<string, unknown>;
  const value = (v: unknown) => (typeof v === "function" ? (v as () => unknown)() : v);
  assert.equal(value(defs.shown), "[0.3, 0.25, 2]");
  assert.equal(value(defs.same), true);
  // On its own tint is a function on fractions; as a shader it is Float64's.
  const tint = p.named("tint");
  const lowered = lowerScalar(p.code, info, names, [tint], { records: true, shader: true });
  assert.deepEqual([...lowered.refused.values()], []);
  const f = lowered.funcs.find((g) => g.def === tint)!;
  assert.deepEqual([f.params.map((x) => (typeof x === "string" ? x : "other")), f.result], [["f64"], "f64"]);
});

// An Int beside a written decimal (L299w): the decimal is a fraction, as
// it is where nothing settles it, and the Int is lifted to it. It was
// "add needs an Int here, and a number with a fraction part can't be one".
test("a count beside a written decimal is exact: length(xs) + 0.5", () => {
  const dir = fresh();
  did("open", { path: dir });
  assert.equal(did("eval", { text: "length([1, 2, 3]) + 0.5" }), "= 3.5 : Rational");
  assert.equal(did("eval", { text: "0.5 + length([1, 2, 3])" }), "= 3.5 : Rational");
  assert.equal(did("eval", { text: "length([1, 2, 3]) · 0.1 = 0.3" }), "= true : Bool");
  assert.equal(did("eval", { text: "length([1, 2, 3]) < 2.5" }), "= false : Bool");
  // Wherever two inputs are of one type (L299x): equal, smaller, mod.
  assert.equal(did("eval", { text: "length([1, 2]) = 2.5" }), "= false : Bool");
  assert.equal(did("eval", { text: "length([1, 2]) = 2.0" }), "= true : Bool");
  assert.equal(did("eval", { text: "smaller(length([1, 2]), 2.5)" }), "= 2 : Rational");
  assert.equal(did("eval", { text: "mod(length([1, 2, 3]), 0.5)" }), "= 0 : Rational");
  assert.equal(did("eval", { text: "mod(length([1, 2, 3]), 2)" }), "= 1 : Int");
  assert.equal(did("eval", { text: "larger(as float64(2.5), length([1, 2]))" }), "= 2.5 : Float64");
  // A whole number beside it stays an Int's, and a Float64 use settles it.
  assert.equal(did("eval", { text: "length([1, 2, 3]) + 1" }), "= 4 : Int");
  assert.equal(did("eval", { text: "sqrt(length([1, 2, 3]) + 0.25)" }), "= 1.802775638 : Float64");
  did("define", { name: "tenth", kind: "value" });
  did("replace", { at: "tenth", find: "□", text: "show(smaller(length([1, 2, 3]) · 0.1 + 0.5, length([1, 2, 3])))" });
  const p = loadProgram(dir), names = p.pres.names;
  const info = infer(p.code, names, undefined, p.options);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const defs = compiledDefs(p.code, info, names, ["tenth"]) as Record<string, unknown>;
  const value = (v: unknown) => (typeof v === "function" ? (v as () => unknown)() : v);
  assert.equal(value(defs.tenth), "0.8");
  assert.equal(did("eval", { text: "tenth" }), '= "0.8" : Text');
});

// / between written decimals is Division's divide, so they stay exact;
// a Float64 and a unit keep Float64's (L299e). Whole numbers alone are
// exact too since L299s.
test("0.6 / 0.2 = 3: typed / between decimals divides them exactly", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["0.6 / 0.2 = 3", "true : Bool"],
    ["0.5 / 3", "1/6 : a where a is a Number, and a has Division"],
    ["(0.1 + 0.2) / 3", "0.1 : a where a is a Number, and a has Division"],
    ["7 / 2", "3.5 : a where a is a Number, and a has Division"],
    ["as float64(0.6) / 0.2", "3 : Float64"],
    ["sqrt(2.0) / 0.5", "2.828427125 : Float64"],
    ["2 s / 0.5", "4 : Float64"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
});

// show of written decimals shows them at their own type, every digit, and
// floor of them is Rounding's; a Float64 still shows nine (L299i).
test("show(0.12345678901) typed shows every digit", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["show(0.12345678901)", '"0.12345678901"'],
    ["show(floor((0.7 + 0.1) · 10))", '"8"'],
    ["show(0.5 / 3)", '"1/6"'],
    ["show(7 / 2)", '"3.5"'],
    ["show(as float64(0.12345678901))", '"0.123456789"'],
    ["show(sqrt(0.5))", '"0.707106781"'],
  ]) assert.equal(did("eval", { text }), `= ${value} : Text`, text);
});

// / beside a name nothing has settled is Division's too, so what its uses
// give it stays exact, and at a Float64 it runs as Float64's (L299k).
test("x / 3 typed in a function divides exactly", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["first(inverse((x) => x / 3, 0.1), else 0) / 3 = 0.1", "true : Bool"],
    ["((x) => x / 2)(as float64(0.5))", "0.25 : Float64"],
    ["map([1, 2], (x) => x / 2)", "[0.5, 1] : List a where a is a Number, and a has Division"],
    ["(1 + 2) / 4", "0.75 : a where a is a Number, and a has Division"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
});

// as float64 of written decimals is the fraction's, so the fraction is
// worked out exactly first, not at Float32 (L299m).
test("as float64(0.5 / 3) is the fraction's Float64", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["as float64(0.5 / 3) = as float64(1) / 6", "true : Bool"],
    ["as float64((0.1 + 0.2) · 3)", "0.9 : Float64"],
    ["as float64(length([1]))", "1 : Float64"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
});

// Nor is as float64 of a power of whole numbers Float32's, which overflowed
// past 2¹²⁷ (I414): power(2, 200) is still one of several meanings there.
test("as float64(power(2, 200)) is worked out as an Int, not at Float32", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["as float64(power(2, 200))", "1.6069380442589903e+60 : Float64"],
    ["as float64(power(2, 1023))", "8.98846567431158e+307 : Float64"],
    ["as float64(power(2, 3))", "8 : Float64"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
});

// Nor is as float64 of a lambda's parameter typed with it (I435): the list's
// numbers were Float32s, and 2²⁴ + 1 lost its last bit.
test("map(xs, (v) => as float64(v)) keeps the whole numbers Ints", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["map([16777217], (v) => as float64(v))", "[16777217] : List Float64"],
    ["((v) => as float64(v))(16777217)", "16777217 : Float64"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
});

// Show of a fraction's power is show of the fraction, not Float64's show of
// the nearest Float64 (I432): 2⁶⁰ printed 1152921504606847000.
test("show(power(as fraction(2), 60)) prints every digit", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["show(power(as fraction(2), 60))", "\"1152921504606846976\" : Text"],
    ["show(power(as fraction(3), 40))", "\"12157665459056928801\" : Text"],
    ["show(abs(as fraction(-1) / as fraction(3)))", "\"1/3\" : Text"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
});

// ^ with a whole exponent written is the one power, exact in the base's own
// type (Ersagun 2026-12-01: "Exact, in the base's own type"), and prints as
// ^; a fractional or negative exponent is Float64's pow (L299o).
test("0.1 ^ 2 = 0.01 typed is true, 2 ^ 100 exact", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["0.1 ^ 2 = 0.01", "true : Bool"],
    ["2 ^ 100", "1267650600228229401496703205376 : a where a is a Number, and a has Power"],
    ["2 ^ 0.5", "1.414213562 : Float64"],
    ["2 ^ −1", "0.5 : Float64"],
    // An Int's power has no answer at a negative exponent: never read as it.
    ["show(2 ^ −1)", '"0.5" : Text'],
    ["((x) => x ^ 2)(as float64(3))", "9 : Float64"],
    // By name it is the one power as before (power.test.ts).
    ["power(0.1, 2) = 0.01", "true : Bool"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
  did("define", { name: "sq", kind: "function", params: ["x"] });
  did("replace", { at: "sq", find: "□", text: "x ^ 2 + 0.1 ^ 3" });
  assert.match(did("view", { at: "sq" }), /= x \^ 2 \+ 0\.1 \^ 3/);
  did("define", { name: "inverse", kind: "function", params: ["x"] });
  did("replace", { at: "inverse", find: "□", text: "x ^ −1" });
  assert.match(did("view", { at: "inverse" }), /: \(Float64\) -\[Choice\]-> Float64/);
  assert.equal(did("eval", { text: "first(inverse(4), else as float64(0))" }), "= 0.25 : Float64");
});

// Whole numbers divided are the exact fraction too (Ersagun 2026-12-01,
// "Exact fraction"): typed / of them reads the one divide, show of it
// shows the fraction, and as float64 of it is the fraction's (L299s).
test("1 / 10 + 2 / 10 = 3 / 10 typed is true", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["1 / 10 + 2 / 10 = 3 / 10", "true : Bool"],
    ["show(1 / 3)", '"1/3" : Text'],
    ["show(10 / 4)", '"2.5" : Text'],
    ["as float64(divide(1, 3))", "0.333333333 : Float64"],
    ["as float64(1 / 3) = as float64(1) / as float64(3)", "true : Bool"],
    // An Int divided is a fraction (L299t), whatever gives it: typed / is
    // the one divide unless a side is surely a Float64.
    ["power(length([1, 2]), 3) / 3", "8/3 : Rational"],
    ["show(power(length([1, 2]), 3) / 3)", '"8/3" : Text'],
    ["sqrt(4) / 3", "0.666666667 : Float64"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
});

// L316: a fraction's < took an unknown fraction apart to compare it, and
// its other equations then had no unknown to solve for.
test("a fraction's equation with a branch on the unknown runs backwards", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["all(inverse((x) => abs(x) + x, 0.5))", "[0.25]"],
    ["all(inverse((x) => (if x < 0 then 0 − x else x) + x, 0.5))", "[0.25]"],
    ["all(inverse((x) => (if x < 0 then x · 3 else x) + x, 0.5))", "[0.25]"],
    ["all(inverse((x) => abs(x), 0.5))", "[0.5, -0.5]"],
    ["all(inverse((x) => (if x < 0.3 then 2 · x else 3 · x), 0.5))", "[0.25]"],
  ]) assert.match(did("eval", { text }), new RegExp(`^= ${value.replace(/[[\].]/g, "\\$&")} : List`), text);
  assert.equal(did("eval", { text: "0.25 < 0.5" }), "= true : Bool");
});

// L319: an Algebraic's square root of a number known not negative has an
// answer, as a Float64's sqrt has: no first is needed.
test("square root of a number known not negative is exact, with nothing to handle", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["square root(2)", "√2 : Algebraic"],
    ["square root(2) · square root(2) = 2", "true : Bool"],
    ["square root(square root(16))", "2 : Algebraic"],
    // L321: through the cast, which keeps the sign.
    ["square root(as algebraic(2))", "√2 : Algebraic"],
    ["sqrt(as float64(as algebraic(2)))", "1.414213562 : Float64"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
  assert.match(call("eval", { text: "square root(−2)" }).text, /unhandled effect: Choice/);
  assert.match(call("eval", { text: "square root(as algebraic(−2))" }).text, /unhandled effect: Choice/);
});

// L322: an Algebraic's k-th root, k written, has an answer for a whole k
// of 1 or more (and, for an even one, a number known not negative).
test("a written root that has an answer needs nothing handled", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["root(8, 3)", "2 : Algebraic"],
    ["root(−8, 3)", "-2 : Algebraic"],
    ["root(2, 2) · root(2, 2)", "2 : Algebraic"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
  for (const text of ["root(−2, 2)", "root(2, 0)", "root(2, −1)"]) assert.match(call("eval", { text }).text, /unhandled effect: Choice/, text);
});

// L324: Algebraic rounds exactly, as a fraction does: its whole part is
// found by comparing, however large it is.
test("an Algebraic number rounds down, shows decimals and has a mod", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["floor(square root(2))", "1 : Algebraic"],
    ["whole part(square root(2))", "1 : Int"],
    ["floor(0 − square root(2))", "-2 : Algebraic"],
    ["whole part(0 − square root(4))", "-2 : Int"],
    ["floor(square root(2) · square root(2))", "2 : Algebraic"],
    ["whole part(square root(2) · 100000000000000000000000000000)", "141421356237309504880168872420 : Int"],
    ["show decimals(square root(2), 3)", '"1.414" : Text'],
    ["show decimals(0 − square root(2), 2)", '"-1.41" : Text'],
    ["show decimals(square root(2), 0)", '"1" : Text'],
    ["show decimals((0 − square root(2)) / 1000, 2)", '"0.00" : Text'],
    ["mod(square root(50), 2)", "1.0710678118… : Algebraic"],
    ["mod(0 − square root(2), 1)", "0.5857864376… : Algebraic"],
    ["first(() => mod(square root(2), 0), () => 9)", "9 : Algebraic"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
});

// L325: an Algebraic's ÷, root and square root run backwards from a known
// answer, exactly.
test("an Algebraic's divide and roots run backwards", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["all(() => inverse((x) => square root(x), 3))", "[9]"],
    ["all(() => inverse((x) => square root(x) + 1, 3))", "[4]"],
    ["all(() => inverse((x) => square root(x), square root(2)))", "[2]"],
    ["all(() => inverse((x) => square root(x), as algebraic(−3)))", "[]"],
    ["all(() => inverse((x) => root(x, 3), 2))", "[8]"],
    ["all(() => inverse((x) => root(x, 3), as algebraic(−2)))", "[-8]"],
    ["all(() => inverse((x) => x / square root(2), 3))", "[√18]"],
    ["all(() => inverse((x) => square root(x · x), 3))", "[3, -3]"],
  ]) assert.equal(did("eval", { text }), `= ${value} : List Algebraic`, text);
});

// L326: mod run backwards lists the nearest answers, as an Int's
// remainder does (L310), at an Int and at a fraction.
test("mod run backwards lists the nearest answers", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["count(() => with fuel(200, () => inverse((x) => mod(x, 3), 1)))", "200 : Int"],
    ["optional(() => inverse((x) => mod(x, 0.5), 0.2))", "some(0.2) : Optional a where a is a Number, and a has Rounding"],
    ["count(() => inverse((x) => mod(x, 3), 5))", "0 : Int"],
    ["count(() => inverse((x) => mod(x, 0), 0))", "0 : Int"],
    ["optional(() => inverse((x) => mod(x, −3), −1))", "some(-1) : Optional a where a is a Number, and a has Rounding"],
    ["count(() => with fuel(200, () => inverse((x) => mod(x, length([1, 2, 3])), length([1]))))", "200 : Int"],
    ["optional(() => inverse((x) => mod(x, length([1, 2, 3])), length([1])))", "some(1) : Optional Int"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
  assert.match(did("eval", { text: "all(() => with fuel(10, () => inverse((x) => mod(x, 0.5), 0.2)))" }), /^= \[0\.2, -0\.3, 0\.7, -0\.8, 1\.2, /);
});

// L327: a ÷ inside a function given to inverse, its number type settled by
// the answer asked for, is handled by the search around it.
test("a divide by the unknown inside inverse is handled by the search around it", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["all(() => inverse((x) => square root(2) / x, as algebraic(3)))", "[0.4714045207…] : List Algebraic"],
    ["all(() => inverse((x) => as algebraic(6) / x, 3))", "[2] : List Algebraic"],
    ["all(() => inverse((x) => 6.0 / x, as float64(3)))", "[2] : List Float64"],
    ["all(() => inverse((x) => 6 / x, as float64(3)))", "[2] : List Float64"],
    ["optional(() => inverse((x) => 6 / x, as float64(3)))", "some(2) : Optional Float64"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
  assert.match(call("eval", { text: "inverse((x) => 6 / x, as float64(3))" }).text, /unhandled effect: Choice/);
});

// L328: an Algebraic's + − · run backwards from an answer that isn't a
// fraction: the unknown input is worked out from it, exactly.
test("an Algebraic's + − · run backwards from an irrational answer", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["all(() => inverse((x) => 0 − x, square root(2)))", "[−√2]"],
    ["all(() => inverse((x) => abs(x), square root(2)))", "[√2, −√2]"],
    ["all(() => inverse((x) => x · square root(2), 2))", "[√2]"],
    ["all(() => inverse((x) => x + square root(2), square root(8)))", "[√2]"],
    ["all(() => inverse((x) => square root(3) − x, square root(2)))", "[0.3178372451…]"],
    ["all(() => inverse((x) => x · x, as algebraic(2)))", "[√2, −√2]"],
    ["all(() => inverse((x) => x · 0, as algebraic(0)))", "[]"],
  ]) assert.equal(did("eval", { text }), `= ${value} : List Algebraic`, text);
});

// L329: the whole power unknown, the number and the answer known: found
// by multiplying up, at an Int and at a fraction (whose can be negative).
test("a power run backwards for its exponent", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["all(() => inverse((x) => power(2, x), 8))", "[3] : List Int"],
    ["all(() => inverse((x) => power(2, x), 0.25))", "[-2] : List Int"],
    ["all(() => inverse((x) => power(0.5, x), 0.125))", "[3] : List Int"],
    ["all(() => inverse((x) => power(−0.5, x), −8))", "[-3] : List Int"],
    ["all(() => inverse((x) => power(2, x), 7))", "[] : List Int"],
    ["all(() => inverse((x) => power(0, x), 1))", "[0] : List Int"],
    ["count(() => inverse((x) => power(1, x), 1))", "129 : Int"],
    ["all(() => inverse((x) => power(length([1, 2]), x), length([1, 2, 3, 4, 5, 6, 7, 8])))", "[3] : List Int"],
    ["all(() => inverse((x) => power(length([1, 2]), x), length([])))", "[] : List Int"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
});

// L331: an Algebraic's ÷ with more than one side unknown is an equation,
// as a fraction's is.
test("an Algebraic's divide beside the unknown again is an equation", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["all(() => inverse((x) => 1 / x + x, as algebraic(3)))", "[0.3819660112…, 2.6180339887…]"],
    ["all(() => inverse((x) => x / (x + 1), as algebraic(0.5)))", "[1]"],
    ["all(() => inverse((x) => 1 / x, as algebraic(4)))", "[0.25]"],
    ["all(() => inverse((x) => 1 / x + x, as algebraic(1)))", "[]"],
  ]) assert.equal(did("eval", { text }), `= ${value} : List Algebraic`, text);
});

// A name typed means what's offered: larger is the generic one over the
// one <, not the hidden Float64-only copy kept so old files open (I398).
test("larger(0.1, 0.2) + 0.1 = 0.3 typed is true", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["larger(0.1, 0.2) + 0.1 = 0.3", "true : Bool"],
    ["smaller(1, 2)", "1 : a where a is a Number with <"],
    ["at most(0.1 + 0.2, 0.3)", "true : Bool"],
    ["more than(0.3, 0.1 + 0.2)", "false : Bool"],
    ["at least(0.3, 0.1 + 0.2)", "true : Bool"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
});

// show of an interface's operation is show for any value: read number is
// up to where it goes, so its text isn't read at Int (L330, I399).
test("all(() => show(read number(\"0.10\"))) typed shows 0.1", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ['all(() => show(read number("0.10")))', '["0.1"] : List Text'],
    ['all(() => show(read number("3")))', '["3"] : List Text'],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
});

// A divide at a number type left open is a Choice, as Float64's is: at
// Rational, its default, 1 / 0 has no answer. print(show(1 / 0)) was
// taken as a plain Console action and then stopped with no result (I415).
test("1 / 0 at an open number type is a Choice the program must handle", () => {
  did("open", { path: fresh() });
  did("define", { name: "main", kind: "function", params: [] });
  const r = call("replace", { at: "main", find: "□", text: "print(show(1 / 0))" });
  assert.ok(r.error && /while a Choice is open/.test(r.text), r.text);
  did("replace", { at: "main", find: "□", text: "print(show(first(1 / 0, else 7)))" });
  assert.match(did("eval", { text: "first(1 / 0, else 7)" }), /^= 7 :/);
  assert.equal(did("eval", { text: "show(1 / 3)" }), '= "1/3" : Text');
  // A use whose type's default never fails stays plain: whole part of a
  // fraction always has one, though Float64's may not.
  did("replace", { at: "main", find: "first(1 / 0, else 7)", text: "whole part(-7 / 2)" });
});

// A divide by a cast of a number written that isn't 0 always has an
// answer, as by as float64(3): as float32(3) and as fraction(2) are no 0
// either (I416). Of a 0 it is still a Choice.
test("a divide by as float32(3) or as fraction(2) needs no first", () => {
  did("open", { path: fresh() });
  did("define", { name: "main", kind: "function", params: [] });
  did("replace", { at: "main", find: "□", text: "print(show(as float32(1) / as float32(3)))" });
  did("replace", { at: "main", find: "as float32(1) / as float32(3)", text: "as fraction(1) / as fraction(2)" });
  for (const text of ["print(show(as float32(1) / as float32(0)))", "print(show(as fraction(1) / as fraction(0)))", "print(show(as float32(1) / as float32(1.0e-50)))"]) {
    const r = call("replace", { at: "main", find: "print(show(as fraction(1) / as fraction(2)))", text });
    assert.ok(r.error && /while a Choice is open/.test(r.text), `${text}: ${r.text}`);
  }
});

// A function whose only Choice is read number's (an interface's operation,
// Reading) was taken as total where it was called, as a divide by 3 is:
// print(f("0.1")) then printed under an unhandled Choice, and the compiled
// targets broke (JS "too big for a Float64", C didn't build) (I473).
test("a call of a function that reads a number is a Choice the caller handles", () => {
  did("open", { path: fresh() });
  did("define", { name: "f", kind: "function", params: ["t"] });
  did("replace", { at: "f", find: "□", text: "show(read number(t))" });
  did("define", { name: "main", kind: "function", params: [] });
  const r = call("replace", { at: "main", find: "□", text: 'print(f("0.1"))' });
  assert.ok(r.error && /while a Choice is open/.test(r.text), r.text);
  did("replace", { at: "main", find: "□", text: 'print(first(f("0.1"), else "none"))' });
  assert.equal(did("eval", { text: 'first(f("x"), else "none")' }), '= "none" : Text');
});
