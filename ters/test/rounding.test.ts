// floor, whole part and show decimals on an exact fraction, exactly
// (L299h, after L299). They took a Float64 only, so a decimal nothing
// settles went through one and brought its error back: floor((0.7 + 0.1)
// · 10) was 7 while show of it was 8, and show decimals(1.005, 2) was
// "1.00". Now they are Rounding's (std.ts), an interface Float64 and
// Rational both implement. Evaluated and compiled the same.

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
import { ARITH, ROUNDING_OPS, S, SHOW_ANY } from "../src/lang/std.ts";
import { NUMBER } from "../src/lang/types.ts";
import { compiledDefs } from "../../compiler/src/core-js.ts";

const fresh = () => {
  const dir = mkdtempSync(join(tmpdir(), "rounding-"));
  writeFileSync(join(dir, "code.json"), JSON.stringify({ nodes: {}, defs: [] }) + "\n");
  writeFileSync(join(dir, "names.default.json"), "{}\n");
  return dir;
};
const did = (name: string, input: Record<string, unknown>) => { const r = call(name, input); assert.ok(!r.error, `${name}: ${r.text}`); return r.text; };

test("typed: decimals nothing settles round exactly, a Float64 as a Float64 does", () => {
  did("open", { path: fresh() });
  assert.equal(did("eval", { text: "floor((0.7 + 0.1) · 10) = 8" }), "= true : Bool");
  assert.equal(did("eval", { text: "floor(4.35 · 100) = 435" }), "= true : Bool");
  assert.equal(did("eval", { text: "floor(−0.5) = −1" }), "= true : Bool");
  assert.equal(did("eval", { text: "first(whole part((0.7 + 0.1) · 10), else 0)" }), "= 8 : Int");
  assert.equal(did("eval", { text: "first(whole part(−7.5), else 0)" }), "= -8 : Int");
  assert.equal(did("eval", { text: "show decimals(1.005, 2)" }), '= "1.01" : Text');
  assert.equal(did("eval", { text: "show decimals(0.1 + 0.2, 20)" }), '= "0.30000000000000000000" : Text');
  assert.equal(did("eval", { text: "show decimals(2.5, 3)" }), '= "2.500" : Text');
  assert.equal(did("eval", { text: "show decimals(−0.0004, 3)" }), '= "0.000" : Text');
  assert.equal(did("eval", { text: "show decimals(−0.0006, 3)" }), '= "-0.001" : Text');
  assert.equal(did("eval", { text: "show decimals(7.5, 0)" }), '= "8" : Text');
  // A Float64 keeps its own: the nearest double to 1.005 is under it.
  assert.equal(did("eval", { text: "floor(sqrt(10))" }), "= 3 : Float64");
  assert.equal(did("eval", { text: "first(whole part(sqrt(10)), else 0)" }), "= 3 : Int");
  assert.equal(did("eval", { text: "show decimals(as float64(1.005), 2)" }), '= "1.00" : Text');
  assert.equal(did("eval", { text: "show decimals(sqrt(2), 3)" }), '= "1.414" : Text');
});

// mod is Rounding's too (L299q): mod(0.3, 0.1) was 0.1, the nearest
// Float64 to 0.3 being under it. An Int rounds to itself, so its mod and
// floor are Ints.
test("typed: mod is exact on decimals and on Ints", () => {
  did("open", { path: fresh() });
  assert.equal(did("eval", { text: "mod(0.3, 0.1) = 0" }), "= true : Bool");
  assert.equal(did("eval", { text: "mod(7.5, 2) = 1.5" }), "= true : Bool");
  assert.equal(did("eval", { text: "mod(−7.5, 2) = 0.5" }), "= true : Bool");
  assert.equal(did("eval", { text: "mod(7.5, −2) = −0.5" }), "= true : Bool");
  assert.equal(did("eval", { text: "first(mod(0.5, 0.5 − 0.5), else 9) = 9" }), "= true : Bool");
  assert.equal(did("eval", { text: "mod(length([1, 2, 3]), 2)" }), "= 1 : Int");
  assert.equal(did("eval", { text: "mod(as int(−7), 2)" }), "= 1 : Int");
  assert.equal(did("eval", { text: "mod(as int(7), −2)" }), "= -1 : Int");
  assert.equal(did("eval", { text: "first(mod(as int(7), 0), else 9)" }), "= 9 : Int");
  assert.equal(did("eval", { text: "floor(length([1, 2, 3]))" }), "= 3 : Int");
  assert.equal(did("eval", { text: "show decimals(length([1, 2, 3]), 2)" }), '= "3.00" : Text');
  // A Float64 keeps its own.
  assert.equal(did("eval", { text: "mod(as float64(0.3), 0.1) = 0" }), "= false : Bool");
  assert.equal(did("eval", { text: "mod(sqrt(16), 3)" }), "= 1 : Float64");
});

test("the same evaluated and compiled", () => {
  const k = new Lang(LIBRARY.code);
  const shown = (name: string, x: () => Id) => { const d = k.def(name); k.define(d, k.call(SHOW_ANY, x())); return d; };
  const text = (name: string, x: () => Id) => { const d = k.def(name); k.define(d, x()); return d; };
  const eight = () => k.call(ARITH.mul, k.call(ARITH.add, k.lit(0.7), k.lit(0.1)), k.lit(10));
  const defs: Record<string, Id> = {
    floored: shown("floored", () => k.call(ROUNDING_OPS.floor, eight())),
    whole: shown("whole", () => k.call(S.first, k.thunk(() => k.call(ROUNDING_OPS.wholePart, eight())), k.thunk(() => k.int(0)))),
    places: text("places", () => k.call(ROUNDING_OPS.showDecimals, k.lit(1.005), k.int(2))),
    float: shown("float", () => k.call(ROUNDING_OPS.floor, k.call(ARITH.mul, k.call(ARITH.add, k.at(NUMBER, 0.7), k.lit(0.1)), k.lit(10)))),
    "float places": text("float places", () => k.call(ROUNDING_OPS.showDecimals, k.at(NUMBER, 1.005), k.int(2))),
    left: shown("left", () => k.call(ROUNDING_OPS.mod, k.lit(0.3), k.lit(0.1))),
    "left under": shown("left under", () => k.call(ROUNDING_OPS.mod, k.lit(-7.5), k.lit(2))),
    "whole left": shown("whole left", () => k.call(ROUNDING_OPS.mod, k.int(-7), k.int(2))),
    "float left": shown("float left", () => k.call(ROUNDING_OPS.mod, k.at(NUMBER, 7.5), k.lit(2))),
  };
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const want = { floored: "8", whole: "8", places: "1.01", float: "7", "float places": "1.00", left: "0", "left under": "0.5", "whole left": "1", "float left": "1.5" };
  const r = makeRunner(code, info, { print: () => {}, names });
  assert.deepEqual(Object.fromEntries(Object.entries(defs).map(([n, d]) => [n, r.value(d)])), want);
  const made = compiledDefs(code, info, names, Object.keys(want)) as Record<string, unknown>;
  const value = (v: unknown) => (typeof v === "function" ? (v as () => unknown)() : v);
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((n) => [n, value(made[n])])), want);
});

// L332: ceiling and round, for every number that rounds down: from its
// floor, so exactly on an exact number, a half going away from 0.
// Evaluated and compiled the same.
test("ceiling and round, typed, and compiled as evaluated", () => {
  did("open", { path: fresh() });
  for (const [text, value] of [
    ["round(2.5) = 3", "true : Bool"], ["round(−2.5) = −3", "true : Bool"], ["round(2.4) = 2", "true : Bool"], ["round(−2.4) = −2", "true : Bool"],
    ["round(0.1 + 0.2 + 0.2) = 1", "true : Bool"],
    ["ceiling(2.1) = 3", "true : Bool"], ["ceiling(−2.5) = −2", "true : Bool"], ["ceiling(3) = 3", "true : Bool"],
    ["round(as float64(2.5))", "3 : Float64"], ["ceiling(as float64(−0.5))", "0 : Float64"],
    // Just under a half, and whole numbers past 2^52 (I2081).
    ["round(as float64(−0.49999999999999994))", "0 : Float64"], ["round(as float64(0.49999999999999994))", "0 : Float64"], ["round(as float64(−0.5))", "-1 : Float64"],
    ["round(as float64(−9007199254740991)) = −9007199254740991", "true : Bool"], ["round(as float64(−4503599627370495.5)) = −4503599627370496", "true : Bool"], ["round(as float64(−1e300)) = −1e300", "true : Bool"],
    ["round(square root(2))", "1 : Algebraic"], ["ceiling(square root(2))", "2 : Algebraic"],
    ["round(length([1, 2, 3]))", "3 : Int"],
    ["first(whole part(round(7 / 2)), else 0)", "4 : Int"],
  ]) assert.equal(did("eval", { text }), `= ${value}`, text);
  const k = new Lang(LIBRARY.code);
  const lib = (name: string) => LIBRARY.code.defs.find((d) => LIBRARY.names[d] === name)!;
  const shown = (name: string, body: () => Id) => { const d = k.def(name); k.define(d, k.call(SHOW_ANY, body())); return d; };
  const defs: Record<string, Id> = {
    half: shown("half", () => k.call(lib("round"), k.lit(2.5))),
    "half under": shown("half under", () => k.call(lib("round"), k.lit(-2.5))),
    up: shown("up", () => k.call(lib("ceiling"), k.lit(2.1))),
    "float half": shown("float half", () => k.call(lib("round"), k.at(NUMBER, 2.5))),
    "float under half": shown("float under half", () => k.call(lib("round"), k.at(NUMBER, -0.49999999999999994))),
    "float up": shown("float up", () => k.call(lib("ceiling"), k.at(NUMBER, -2.5))),
  };
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const want = { half: "3", "half under": "-3", up: "3", "float half": "3", "float under half": "0", "float up": "-2" };
  const r = makeRunner(code, info, { print: () => {}, names });
  assert.deepEqual(Object.fromEntries(Object.entries(defs).map(([n, d]) => [n, r.value(d)])), want);
  const made = compiledDefs(code, info, names, Object.keys(want)) as Record<string, unknown>;
  const value = (v: unknown) => (typeof v === "function" ? (v as () => unknown)() : v);
  assert.deepEqual(Object.fromEntries(Object.keys(want).map((n) => [n, value(made[n])])), want);
});

// L349 (Ersagun's card, 2026-12-02): floor run backwards. Every number
// from the answer up to the next whole one fits, and the whole one is
// listed; round and ceiling follow.
test("typed: floor, ceiling and round run backwards list the whole one", () => {
  did("open", { path: fresh() });
  const all = (text: string) => did("eval", { text: `all(() => inverse((x) => ${text}))` }).replace(/ : .*$/, "");
  assert.equal(all("floor(x + 0.5), 3"), "= [2.5]");
  assert.equal(all("ceiling(x + 0.5), 3"), "= [2.5]");
  assert.equal(all("round(x + 0.5), 3"), "= [2.5]");
  assert.equal(all("floor(x + as algebraic(0.5)), 3"), "= [2.5]");
  assert.equal(all("floor(x / 2), 3"), "= [6]");
  // An answer that isn't whole is no number's floor.
  assert.equal(all("floor(x) + 0.5, 3"), "= []");
  // A Float64's floor stays forward only: the whole one is its interval's
  // edge, where a Float64 worked out to be it can fall off.
  assert.equal(all("floor(as float64(x)), 3"), "= []");
});

// Ersagun's card, 2026-12-07: over an Int, every Int that fits is listed,
// the whole one first. Each fraction operation carries the span of
// fractions that round to the answer back to its unknown input, and as
// fraction tries each whole number in it.
test("typed: floor, ceiling and round of an Int's fraction run backwards list every Int that fits", () => {
  did("open", { path: fresh() });
  const all = (text: string) => did("eval", { text: `all(() => inverse((x) => ${text}))` }).replace(/ : .*$/, "");
  assert.equal(all("floor(as fraction(x) / 3), 2"), "= [6, 7, 8]");
  assert.equal(all("ceiling(as fraction(x) / 3), 2"), "= [6, 4, 5]");
  // A half goes away from 0: x / 3 from 1.5 up to (not with) 2.5.
  assert.equal(all("round(as fraction(x) / 3), 2"), "= [6, 7, 5]");
  assert.equal(all("round(as fraction(x) / 4), -1"), "= [-5, -4, -3, -2]");
  assert.equal(all("floor(as fraction(x) / 3 + 1 / 2), 2"), "= [5, 6, 7]");
  assert.equal(all("floor(as fraction(x) · 2 / 5), 1"), "= [3, 4]");
  assert.equal(all("floor(1 - as fraction(x) / 2), 0"), "= [2, 1]");
});

// L350: read number and show decimals run backwards. Many texts spell a
// number and many numbers round to a text; the text show writes and the
// number the text spells are listed, each checked by running it.
test("typed: read number and show decimals run backwards", () => {
  did("open", { path: fresh() });
  const all = (text: string) => did("eval", { text: `all(() => inverse(${text}))` }).replace(/ : .*$/, "");
  assert.equal(all('(t) => read number(t), 0.5'), '= ["0.5"]');
  assert.equal(all('(t) => read number(t) + 1, 4'), '= ["3"]');
  assert.equal(all('(t) => read float64(t), 0.5'), '= ["0.5"]');
  assert.equal(all('(t) => read float32(t), 0.1'), '= ["0.1"]');
  // read whole number the same (L378).
  assert.equal(all('(t) => read whole number(t), 42'), '= ["42"]');
  assert.equal(all('(t) => read whole number(t) + 1, 0'), '= ["-1"]');
  // A third is shown 1/3, and that reads (L352).
  assert.equal(all('(t) => read number(t) · 3, 1'), '= ["1/3"]');
  assert.equal(all('(x) => show decimals(x + 0.5, 2), "3.14"'), "= [2.64]");
  assert.equal(all('(x) => show decimals(as float64(x), 1), "2.5"'), "= [2.5]");
  assert.equal(all('(x) => show decimals(x + as algebraic(0), 3), "0.125"'), "= [0.125]");
  assert.equal(all('(x) => show decimals(x + 1, 0), "7"'), "= [6]");
  // A text of other than so many places is no number's.
  assert.equal(all('(x) => show decimals(x + 0.5, 2), "3.1"'), "= []");
  // For the places (L370): as many as the text has digits after its
  // point, where showing so many gives the text.
  assert.equal(all('(n) => show decimals(1.5, n), "1.50"'), "= [2]");
  assert.equal(all('(n) => show decimals(as float64(2), n), "2"'), "= [0]");
  assert.equal(all('(n) => show decimals(1.5, n), "1.6"'), "= []");
});

// L351: whole part at an exact number run backwards, as floor (L349):
// the whole one of the numbers that have it.
test("typed: whole part at an exact number run backwards lists the whole one", () => {
  did("open", { path: fresh() });
  const all = (text: string) => did("eval", { text: `all(() => inverse((x) => ${text}))` }).replace(/ : .*$/, "");
  assert.equal(all("whole part(x + 0.5), 3"), "= [2.5]");
  assert.equal(all("whole part(x + as algebraic(0.5)), 3"), "= [2.5]");
  assert.equal(all("whole part(x + 0.5) + 1, 0"), "= [-1.5]");
  // A Float64's stays forward only, as its floor does.
  assert.equal(all("whole part(as float64(x)), 3"), "= []");
});
