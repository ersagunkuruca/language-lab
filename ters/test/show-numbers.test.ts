// show writes every number type as the number it stands for (BACKLOG
// L153, REVIEW-2026-11-02 §4): a Fixed by `show fixed`'s digits, an
// Extended as its number or ±∞. Evaluated and compiled.

import { test } from "node:test";
import assert from "node:assert/strict";
import { compiledDefs } from "../../compiler/src/core-js.ts";
import type { Id } from "../src/model.ts";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { COMPLEX_V, LIBRARY, FIXED_V, FLOAT32_V, RATIO_V as RATIO } from "../src/lang/library.ts";
import { equal, runMain, showerFor, showValue, type Value } from "../src/lang/run.ts";
import { BOOL, LIST, S, SHOW_ANY } from "../src/lang/std.ts";
import { INT, NUMBER, STRING, type Type } from "../src/lang/types.ts";
import { fitsType, parseValue, withTypeNumbers } from "../src/lang/values.ts";
const L = (name: string) => LIBRARY.code.defs.find((d) => LIBRARY.names[d] === name)!;


// What main's lines print, shown: evaluated, then compiled to JS.
async function both(lines: (k: Lang) => Id[]): Promise<[string[], string[]]> {
  const k = new Lang(LIBRARY.code);
  const main = k.def("main");
  k.define(main, k.thunk(() => k.seq(...lines(k).map((v) => k.call(S.print, k.call(SHOW_ANY, v))))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.map((e) => e.message), []);
  const ran: string[] = [];
  runMain(code, info, main, { print: (s) => ran.push(s), names });
  const compiled: string[] = [];
  compiledDefs(code, info, names, ["main"], { print: (s: string) => compiled.push(s) })["main"]();
  return [ran, compiled];
}

// divide fixed has no answer at 0, so it is a Choice: first takes its one.
const dv = (k: Lang, a: Id, b: Id) => k.call(S.first, k.thunk(() => k.call(L("divide fixed"), a, b)), k.thunk(() => k.call(L("as fixed"), k.int(0))));

test("L153: show writes a Fixed and an Extended as numbers, inside lists too", async () => {
  const fixed = (k: Lang, x: Id) => k.call(L("as fixed"), x);
  const want = ["3", "-2", "[3, 0.5]", "0.0999999999", "3", "+∞", "−∞", "[1, +∞]"];
  const [ran, compiled] = await both((k) => [
    fixed(k, k.int(3)), fixed(k, k.int(-2)),
    k.list(fixed(k, k.int(3)), dv(k, fixed(k, k.int(1)), fixed(k, k.int(2)))),
    dv(k, fixed(k, k.int(1)), fixed(k, k.int(10))),
    k.call(L("maximum"), k.list(k.int(3))), k.call(L("minimum"), k.list()), k.call(L("maximum"), k.list()),
    k.list(k.call(L("maximum"), k.list(k.int(1))), k.call(L("minimum"), k.list())),
  ]);
  assert.deepEqual(ran, want);
  assert.deepEqual(compiled, want);
});

test("L153: show agrees with show fixed on every step it tries", async () => {
  // 1/3, 2/3, 1/7, 1/10 (divide rounds down, so 0.0999999999) and a negative: Steele and White's digits, both ways.
  const xs = (k: Lang) => [[1, 3], [2, 3], [1, 7], [1, 10], [-5, 9], [1000, 1]].map(([a, b]) => dv(k, k.call(L("as fixed"), k.int(a)), k.call(L("as fixed"), k.int(b))));
  const [shown] = await both((k) => xs(k));
  const [own] = await both((k) => xs(k).map((x) => k.call(L("show fixed"), x)));
  assert.deepEqual(shown, own.map((t) => JSON.parse(t)));
});

test("L154: a Float64 shows to 9 decimals, and one below 10⁻⁶ in size by the shortest text that reads back to it", async () => {
  const want = ["0.3", "0.333333333", "1e-12", "-5e-7", "0.000001", "0", "2.5"];
  const [ran, compiled] = await both((k) => [
    k.lit(0.1 + 0.2), k.lit(1 / 3), k.lit(1e-12), k.lit(-5e-7), k.lit(1e-6), k.lit(0), k.lit(2.5),
  ].map((x) => k.call(S.show, x)));
  assert.deepEqual(ran.map((t) => JSON.parse(t)), want);
  assert.deepEqual(compiled.map((t) => JSON.parse(t)), want);
});

// Rational, Complex and Fixed show through their Shown (L205d): showerFor
// gives the number, and without the program's Shown (a seed in the
// editor) the value shows as what it's built from, which reads back.
test("a Rational, a Complex and a Fixed show by their Shown, and read back from their constructor text", () => {
  const code = base(LIBRARY.code), names = baseNames(LIBRARY.names);
  const info = infer(code, names, undefined, checkOptions);
  const show = showerFor(code, info, names);
  const values: Value[] = [{ tag: RATIO, fields: [1, 3] }, { tag: COMPLEX_V, fields: [1, -2.5] }, { tag: FIXED_V, fields: [2 ** 31] }];
  assert.deepEqual(values.map((v) => show(v)), ["1/3", "1 − 2.5i", "0.5"]);
  for (const v of values) {
    const text = showValue(v, code, names);
    const back = parseValue(text, code, names);
    assert.ok("value" in back && equal(back.value, v), `${text} reads back`);
  }
});

// A Float32's text has the digits that tell it from the next one, not all
// of its number: read back unrounded it was no Float32, and showed as
// nothing (I4000: Liquid's `walls(, 192)`).
test("a Float32 reads back from its text as the Float32 it was, and shows", () => {
  const code = base(LIBRARY.code), names = baseNames(LIBRARY.names);
  const show = showerFor(code, infer(code, names, undefined, checkOptions), names);
  for (const [x, want] of [[0.1, "0.1"], [341.332000732, "341.332"], [0.997267783, "0.9972678"], [1.5, "1.5"], [-0.3, "-0.3"]] as const) {
    const v: Value = { tag: FLOAT32_V, fields: [Math.fround(x)] };
    const back = parseValue(showValue(v, code, names), code, names);
    assert.ok("value" in back && equal(back.value, v), `${showValue(v, code, names)} reads back`);
    assert.equal(show(back.value), want);
    const typed = parseValue(`float32(${x})`, code, names);
    assert.ok("value" in typed && equal(typed.value, v), `float32(${x}), typed`);
  }
});

// A tuple reads back from its text, the items any values (I4012).
test("a tuple reads back from its text", () => {
  const code = base(LIBRARY.code), names = baseNames(LIBRARY.names);
  for (const text of ["(7, 3)", '(-1, "a, (b)")', "[(3, 1), (5, 0)]", "((0, 0), [])", "some((1, true))", "(1, 2, 3, 4, 5, 6, 7, 8)"]) {
    const r = parseValue(text, code, names);
    assert.ok("value" in r, `${text} reads: ${"error" in r ? r.error : ""}`);
    assert.equal(showValue(r.value, code, names), text);
  }
  for (const [text, error] of [["(1)", "a tuple has 2 to 8 values, not 1 at 1"], ["()", "a tuple has 2 to 8 values, not 0 at 1"], ["(1, 2", "expected ) at 6"]]) assert.deepEqual(parseValue(text, code, names), { error });
});

// A value typed for an input is one of the input's type, or Run says so
// before running it (I4008: 2 for a Vec3 failed inside).
test("a typed value fits its type, or doesn't", () => {
  const code = base(LIBRARY.code), names = baseNames(LIBRARY.names);
  const con = (id: Id, ...args: Type[]): Type => ({ t: "con", id, args });
  const num = con(NUMBER), list = (t: Type) => con(LIST, t), open: Type = { t: "var", id: -1 } as unknown as Type;
  const fits = (text: string, t: Type) => {
    const r = parseValue(text, code, names);
    assert.ok("value" in r, `${text} reads`);
    return fitsType(r.value, t, code, (x) => x);
  };
  for (const [text, t, want] of [
    ["2", num, true], ["2.5", num, true], ['"a"', num, false], ["true", num, false],
    ["2", con(INT), true], ["2.5", con(INT), false],
    ['"a"', con(STRING), true], ["2", con(STRING), false],
    ["true", con(BOOL), true], ["1", con(BOOL), false],
    ["[]", list(num), true], ["[1, 2.5]", list(num), true], ["[1, true]", list(num), false], ["1", list(num), false],
    ["[[1], [2, 3]]", list(list(num)), true], ["[[1], 2]", list(list(num)), false],
    ["2", { t: "fn", params: [num], ret: num } as unknown as Type, false],
    ["[1, true]", list(open), true], ["2", open, true],
  ] as [string, Type, boolean][]) assert.equal(fits(text, t), want, `${text} for ${JSON.stringify(t)}`);
});

test("a Float32 reads from the number it shows as, inside data too (I4016)", () => {
  const { code, names } = LIBRARY, con = (id: Id, ...args: Type[]): Type => ({ t: "con", id, args }), f32 = con(L("Float32"));
  const back = (text: string, t: Type) => {
    const r = parseValue(text, code, names);
    assert.ok("value" in r, `${text} reads`);
    const v = withTypeNumbers(r.value, t, code, (x) => x);
    assert.ok(fitsType(v, t, code, (x) => x), `${text} is one`);
    return v;
  };
  assert.deepEqual(back("0.1", f32), { tag: FLOAT32_V, fields: [Math.fround(0.1)] });
  back("[0.1, 2]", con(LIST, f32));
  assert.equal(back("0.1", con(NUMBER)), 0.1);
  const text = parseValue('"a"', code, names) as { value: Value };
  assert.equal(fitsType(withTypeNumbers(text.value, f32, code, (x) => x), f32, code, (x) => x), false);
  // A Fixed shows its shortest digits: each step reads back as itself (I4022).
  const fixed = con(L("Fixed")), own = base(code), show = showerFor(own, infer(own, baseNames(names), undefined, checkOptions), baseNames(names));
  for (const steps of [0, 1, -1, 3579139, 214748364, -(2 ** 31), 2 ** 47 + 1, 2n ** 70n]) {
    const v: Value = { tag: FIXED_V, fields: [steps] };
    assert.ok(equal(back(show(v)!, fixed), v), `${show(v)} is ${steps} steps`);
  }
  back("(0.0008333332, 0.0499999998)", con(L("Pair"), fixed, fixed));
});

test("a fraction reads from what it shows as, and a number typed for one is one (I4025)", () => {
  const { code, names } = LIBRARY, at = (text: string, t: Type) => { const r = parseValue(text, code, names); assert.ok("value" in r, text); return withTypeNumbers(r.value, t, code, (x) => x); };
  const con = (id: string): Type => ({ t: "con", id, args: [] }), ratio = (a: number, b: number): Value => ({ tag: RATIO, fields: [a, b] }), rational = con(L("Rational"));
  for (const [text, a, b] of [["1/60", 1, 60], ["-4 / 6", -2, 3], ["0/5", 0, 1], ["3", 3, 1], ["0.1", 1, 10]] as const) assert.ok(equal(at(text, rational), ratio(a, b)), text);
  assert.equal(at("1/4", con(NUMBER)), 0.25);
  assert.deepEqual(parseValue("1/0", code, names), { error: "a fraction's bottom can't be 0 at 2" });
  // In code it is a division.
  assert.ok("error" in parseValue("1/60", code, names, false));
});
