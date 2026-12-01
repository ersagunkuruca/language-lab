// Fractions (NUMBERS.md stage 1, BACKLOG L39): Rational is exact, kept in
// lowest terms, and has the one generic + − · −x < (arith.ts resolves them
// to the prelude's fraction arithmetic); `fraction` and `÷` have no answer
// at a zero bottom. Evaluated and compiled the same.

import { test } from "node:test";
import assert from "node:assert/strict";
import { join } from "node:path";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { makeRunner, type Value } from "../src/lang/run.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { ARITH, DIVIDE, S, SHOW_ANY } from "../src/lang/std.ts";
import { showType } from "../src/lang/types.ts";
import { subtree, type Id } from "../src/model.ts";
import { compiledDefs, plainValue } from "../../compiler/src/core-js.ts";

const lib = (name: string) => LIBRARY.code.defs.find((d) => LIBRARY.names[d] === name)!;

function program() {
  const k = new Lang(LIBRARY.code);
  const def = (name: string, body: () => Id) => { const d = k.def(name); k.define(d, body()); return d; };
  const fn = (name: string, params: string[], body: (...xs: Id[]) => Id) => { const d = k.def(name); k.define(d, k.fn(params, body)); return d; };
  const [fraction, divide, show, asNumber, whole] = ["fraction", "divide fractions", "show fraction", "as float64", "as fraction"].map(lib);
  // Every answer, as a list: [] when there is none.
  const all = (body: () => Id) => k.call(S.all, k.thunk(body));
  const f = (a: number, b: number) => k.call(fraction, k.int(a), k.int(b));
  const twice = fn("twice", ["x"], (x) => k.call(ARITH.add, x, x));
  const smaller = fn("smaller", ["a", "b"], (a, b) => k.if(k.call(ARITH.less, a, b), a, b));
  const defs = {
    twice,
    total: def("total", () => all(() => k.call(show, k.call(ARITH.add, f(1, 2), f(1, 3))))),
    // 1/10 + 2/10 is 3/10 exactly, where Float64s give 0.30000000000000004.
    tenths: def("tenths", () => all(() => k.call(S.equal, k.call(ARITH.add, f(1, 10), f(2, 10)), f(3, 10)))),
    lowest: def("lowest", () => all(() => k.call(show, f(6, -8)))),
    product: def("product", () => all(() => k.call(show, k.call(ARITH.mul, f(2, 3), k.call(ARITH.neg, f(9, 4)))))),
    difference: def("difference", () => all(() => k.call(show, k.call(ARITH.sub, f(1, 2), k.call(whole, k.int(3)))))),
    doubled: def("doubled", () => all(() => k.call(show, k.call(twice, f(5, 6))))),
    least: def("least", () => all(() => k.call(show, k.call(smaller, f(1, 2), f(1, 3))))),
    quotient: def("quotient", () => all(() => k.call(show, k.call(divide, f(3, 4), f(3, 8))))),
    byZero: def("by zero", () => all(() => k.call(divide, f(1, 2), f(0, 5)))),
    noBottom: def("no bottom", () => all(() => f(1, 0))),
    quarter: def("quarter", () => all(() => k.call(asNumber, f(1, 4)))),
    // Past 2⁵³: still exact.
    big: def("big", () => all(() => k.call(show, k.call(ARITH.mul, k.call(fraction, k.int("9007199254740993"), k.int(2)), f(2, 3))))),
  };
  const code = base(k.code), names = baseNames(k.names);
  return { code, names, info: infer(code, names, undefined, checkOptions), defs };
}

const NAMES = ["total", "tenths", "lowest", "product", "difference", "doubled", "least", "quotient", "by zero", "no bottom", "quarter", "big"];
const items = (v: Value): Value[] => { const out: Value[] = []; let l = v as { fields: Value[] }; while (l.fields.length) { out.push(l.fields[0]); l = l.fields[1] as { fields: Value[] }; } return out; };
const plain = (v: unknown): unknown => JSON.parse(JSON.stringify(v, (_, x) => (typeof x === "bigint" ? `${x}n` : x)));

test("fractions type-check with the one generic + − · <, and a generic definition takes them", () => {
  const p = program();
  const errors = p.info.errors.filter((e) => Object.values(p.defs).some((d) => subtree(p.code, d).includes(e.id)));
  assert.deepEqual(errors.map((e) => e.message), []);
  assert.equal(showType(p.info.schemes.get(p.defs.doubled)!.type, p.names), "List Text");
});

async function both() {
  const p = program();
  const r = makeRunner(p.code, p.info, { print: () => {} });
  const byName = (n: string) => p.code.defs.find((d) => p.names[d] === n)!;
  // A definition that acts (all runs a Choice) is a computation: run it.
  const run = (v: Value): Value => { if (typeof v !== "function") return v; for (const x of r.call(v)) return x; throw new Error("no value"); };
  const evaluated = Object.fromEntries(NAMES.map((n) => [n, items(run(r.value(byName(n))))]));
  const defs = compiledDefs(p.code, p.info, p.names, NAMES);
  const compiled = Object.fromEntries(NAMES.map((n) => [n, items(plainValue(defs[n]()) as Value)]));
  return { evaluated, compiled };
}

test("exact answers, in lowest terms; no answer at a zero bottom", async () => {
  const { evaluated: e } = await both();
  assert.deepEqual(e.total, ["5/6"]);
  assert.deepEqual(e.tenths.map((b) => (b as { tag: string }).tag), ["std.bool.true"]);
  // (A fraction whose digits end shows as them, L299: −3/4 is −0.75.)
  assert.deepEqual(e.lowest, ["-0.75"]);
  assert.deepEqual(e.product, ["-1.5"]);
  assert.deepEqual(e.difference, ["-2.5"]);
  assert.deepEqual(e.doubled, ["5/3"]);
  assert.deepEqual(e.least, ["1/3"]);
  assert.deepEqual(e.quotient, ["2"]);
  assert.deepEqual(e["by zero"], []);
  assert.deepEqual(e["no bottom"], []);
  assert.deepEqual(e.quarter, [0.25]);
  assert.deepEqual(e.big, ["3002399751580331"]);
});

test("compiled JavaScript gives the evaluator's answers", async () => {
  const { evaluated, compiled } = await both();
  for (const n of NAMES) assert.deepEqual(plain(compiled[n]), plain(evaluated[n]), n);
});

// QA-2026-10-24b: smaller, larger and ≤ > ≥ were Float64's only while + − · <
// were generic. They're over the one < now, and the Float64-only versions
// stay published (hidden) so programs saved before still open.
test("smaller, larger and at most work on Int and fractions too; the old Float64-only ones are kept", () => {
  const k = new Lang(LIBRARY.code);
  const [smaller, larger, atMost, fraction, show] = ["smaller", "larger", "at most", "fraction", "show fraction"].map((n) => LIBRARY.code.defs.find((d) => LIBRARY.names[d] === n)!);
  const def = (name: string, body: () => Id) => { const d = k.def(name); k.define(d, body()); return d; };
  const f = (a: number, b: number) => k.call(fraction, k.int(a), k.int(b));
  const ints = def("ints", () => k.call(larger, k.int(3), k.int(7)));
  const fracs = def("fracs", () => k.call(S.all, k.thunk(() => k.call(show, k.call(smaller, f(1, 2), f(1, 3))))));
  const ordered = def("ordered", () => k.call(S.all, k.thunk(() => k.call(atMost, f(2, 4), f(1, 2)))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  for (const d of [ints, fracs, ordered]) assert.deepEqual(info.errors.filter((e) => subtree(code, d).includes(e.id)).map((e) => e.message), [], names[d]);
  const r = makeRunner(code, info, { print: () => {} });
  const run = (v: Value): Value => { if (typeof v !== "function") return v; for (const x of r.call(v)) return x; throw new Error("no value"); };
  assert.equal(Number(r.value(ints)), 7);
  assert.deepEqual(items(run(r.value(fracs))), ["1/3"]);
  assert.deepEqual(items(run(r.value(ordered))).map((b) => (b as { tag: string }).tag), ["std.bool.true"]);
  const named = (n: string) => LIBRARY.code.defs.filter((d) => LIBRARY.names[d] === n);
  for (const n of ["smaller", "larger", "at most", "more than", "at least"]) assert.equal(named(n).length, 2, n);
});

// QA-2026-10-24b (L75): a literal can be at Rational ("3/4", or a whole
// number) or at Complex (its real part), so ratio(1, 2) + 1 needs no
// `as fraction`. arith.ts spells each as its constructor's call.
test("literals at Rational and Complex: exact, in lowest terms, checked, and printed as written", async () => {
  const { COMPLEX_TYPE, RATIONAL_TYPE } = await import("../src/lang/library.ts");
  const { renderBlocks } = await import("../src/lang/render.ts");
  const k = new Lang(LIBRARY.code);
  const def = (name: string, body: () => Id) => { const d = k.def(name); k.define(d, body()); return d; };
  const half = k.at(RATIONAL_TYPE, "1/2");
  const sum = def("sum of literals", () => k.call(lib("show fraction"), k.call(ARITH.add, half, k.at(RATIONAL_TYPE, 1))));
  const lowest = def("lowest literal", () => k.call(lib("show fraction"), k.at(RATIONAL_TYPE, "6/8")));
  const cx = def("complex literal", () => k.call(lib("show complex"), k.call(ARITH.mul, k.at(COMPLEX_TYPE, 2.5), k.x(lib("i")))));
  // Digits as written, exactly, as at any type with a Literal (L207f3).
  const dec = def("decimal literal", () => k.call(lib("show fraction"), k.at(RATIONAL_TYPE, "0.25")));
  // A decimal over a whole number, as the checker lets it through.
  const decOver = def("decimal over literal", () => k.call(lib("show fraction"), k.at(RATIONAL_TYPE, "1.5/2")));
  const bad = def("bad literal", () => k.at(RATIONAL_TYPE, "1/0"));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  const errs = (d: Id) => info.errors.filter((e) => subtree(code, d).includes(e.id)).map((e) => e.message);
  for (const d of [sum, lowest, cx, dec, decOver]) assert.deepEqual(errs(d), [], names[d]);
  assert.match(errs(bad).join("; "), /isn't a fraction/);
  const r = makeRunner(code, info, { print: () => {} });
  assert.equal(r.value(sum), "1.5");
  assert.equal(r.value(lowest), "0.75");
  assert.equal(r.value(dec), "0.25");
  assert.equal(r.value(decOver), "0.75");
  assert.equal(r.value(cx), "0 + 2.5i");
  const clean = { ...info, errors: info.errors.filter((e) => !subtree(code, bad).includes(e.id)) };
  const defs = compiledDefs(code, clean, names, ["sum of literals", "lowest literal", "complex literal"]);
  assert.deepEqual([defs["sum of literals"](), defs["lowest literal"](), defs["complex literal"]()], ["1.5", "0.75", "0 + 2.5i"]);
  // Drawn as written: 1/2, not "1/2".
  const pres = { names, comments: {}, hints: {}, style: { view: "blocks", notation: {} } } as unknown as Parameters<typeof renderBlocks>[1];
  assert.match(renderBlocks(code, pres, info, sum), /1\/2/);
  assert.doesNotMatch(renderBlocks(code, pres, info, sum), /"1\/2"/);
});

// L39b: backwards, a fraction operation is one relation (relate.ts), so
// any two sides give the third exactly. Through its Int steps it couldn't
// run: undoing lowest terms has every multiple as an answer.
test("fractions run backwards exactly: any two sides give the third", async () => {
  const { RATIONAL_TYPE, RATIO_V: RATIO } = await import("../src/lang/library.ts");
  const { relate, showTerm } = await import("../src/lang/relate.ts");
  const k = new Lang(LIBRARY.code);
  const q = (v: number | string) => k.at(RATIONAL_TYPE, v);
  const fn = (name: string, body: (x: Id) => Id) => { const d = k.def(name); k.define(d, k.fn(["x"], body)); return d; };
  // An answer is shown as `show` writes a fraction (L299b).
  const cases = [
    { d: fn("third and a half", (a) => k.call(ARITH.add, k.call(ARITH.mul, a, q("1/3")), q("1/2"))), out: [5, 6], want: ["1"] },
    { d: fn("half less", (a) => k.call(ARITH.sub, q("1/2"), a)), out: [1, 6], want: ["1/3"] },
    { d: fn("negated", (a) => k.call(ARITH.add, k.call(ARITH.neg, a), q("1/4"))), out: [1, 2], want: ["-0.25"] },
    { d: fn("by three quarters", (a) => k.call(lib("divide fractions"), a, q("3/4"))), out: [2, 1], want: ["1.5"] },
    // The unknown met more than once is a polynomial's root, those that
    // are fractions, the closest to 0 first and of r and −r, r first (L299j,
    // L307): 1/2 has no such root.
    { d: fn("squared", (a) => k.call(ARITH.mul, k.call(ARITH.mul, a, a), q(1))), out: [9, 4], want: ["1.5", "-1.5"] },
    { d: fn("squared to one", (a) => k.call(ARITH.mul, k.call(ARITH.mul, a, a), q(1))), out: [1, 1], want: ["1", "-1"] },
    { d: fn("squared to nothing", (a) => k.call(ARITH.mul, k.call(ARITH.mul, a, a), q(1))), out: [0, 1], want: ["0"] },
    { d: fn("squared to a half", (a) => k.call(ARITH.mul, k.call(ARITH.mul, a, a), q(1))), out: [1, 2], want: [] },
    { d: fn("square less itself", (a) => k.call(ARITH.sub, k.call(ARITH.mul, a, a), k.call(ARITH.mul, a, q(1)))), out: [3, 4], want: ["-0.5", "1.5"] },
    { d: fn("cubed", (a) => k.call(ARITH.mul, k.call(ARITH.mul, k.call(ARITH.mul, a, a), a), q(1))), out: [1, 8], want: ["0.5"] },
    { d: fn("one more, squared", (a) => k.call(ARITH.mul, k.call(ARITH.add, a, q(1)), k.call(ARITH.add, a, q(1)))), out: [9, 4], want: ["0.5", "-2.5"] },
    { d: fn("twice the square", (a) => k.call(ARITH.mul, k.call(ARITH.mul, q(2), a), a)), out: [1, 2], want: ["0.5", "-0.5"] },
    // 0 · x is 0 for every x, and never 1.
    { d: fn("nothing", (a) => k.call(ARITH.mul, q(0), a)), out: [1, 1], want: [] },
    // Divided by what holds the unknown (L305): x / (x + 1) = 1/2 is the
    // root of x − (x + 1) / 2. A root that makes the divisor 0 is none.
    { d: fn("over one more", (a) => k.call(DIVIDE, a, k.call(ARITH.add, a, q(1)))), out: [1, 2], want: ["1"] },
    { d: fn("its inverse and itself", (a) => k.call(ARITH.add, k.call(DIVIDE, q(1), a), a)), out: [5, 2], want: ["0.5", "2"] },
    // A known whole power is the product written out (L299n): its roots
    // that are fractions; a negative power is 1 over it, and the 0th is 1.
    { d: fn("to the second", (a) => k.call(lib("power of fraction"), a, k.int(2))), out: [1, 4], want: ["0.5", "-0.5"] },
    { d: fn("to the third", (a) => k.call(lib("power of fraction"), a, k.int(3))), out: [1, 8], want: ["0.5"] },
    { d: fn("to the second, of a half", (a) => k.call(lib("power of fraction"), a, k.int(2))), out: [1, 2], want: [] },
    { d: fn("to the second below", (a) => k.call(lib("power of fraction"), a, k.int(-2))), out: [25, 4], want: ["0.4", "-0.4"] },
    { d: fn("a square less itself", (a) => k.call(ARITH.sub, k.call(lib("power of fraction"), a, k.int(2)), a)), out: [3, 4], want: ["-0.5", "1.5"] },
    { d: fn("one and itself", (a) => k.call(ARITH.add, k.call(lib("power of fraction"), a, k.int(0)), a)), out: [3, 2], want: ["0.5"] },
    { d: fn("a divisor cancelled", (a) => k.call(DIVIDE, k.call(ARITH.sub, k.call(ARITH.mul, a, a), q(1)), k.call(ARITH.sub, a, q(1)))), out: [2, 1], want: [] },
  ];
  const zero = fn("zero times", (a) => k.call(ARITH.mul, q(0), a));
  const shown = fn("half, shown", (a) => k.call(SHOW_ANY, k.call(ARITH.mul, a, q("1/2"))));
  const code = base(k.code), names = baseNames(k.names);
  const info = infer(code, names, undefined, checkOptions);
  assert.deepEqual(info.errors.filter((e) => [...cases.map((c) => c.d), zero].some((d) => subtree(code, d).includes(e.id))).map((e) => e.message), []);
  const run = (d: Id, out: number[]) => {
    const param = (code.nodes[(code.nodes[d] as { body: Id }).body] as { params: Id[] }).params[0];
    const answers = [];
    for (const a of relate(code, d, { out: { tag: RATIO, fields: out } }, { names, spend: () => true })) answers.push(a);
    return answers.map((a) => ({ x: showTerm(a.values[param]), residual: a.residual }));
  };
  for (const c of cases) assert.deepEqual(run(c.d, c.out).map((a) => a.x), c.want, names[c.d]);
  // show of a fraction reads back (L306), in the one spelling show writes.
  const read = (text: string) => { const param = (code.nodes[(code.nodes[shown] as { body: Id }).body] as { params: Id[] }).params[0]; return [...relate(code, shown, { out: text }, { names, spend: () => true })].map((a) => showTerm(a.values[param])); };
  assert.deepEqual([read("1/3"), read("-0.125"), read("3"), read("0.50"), read("2/6"), read("x")], [["2/3"], ["-0.25"], ["6"], [], [], []]);
  // 0 · x = 0: one answer, x left free.
  const free = run(zero, [0, 1]);
  assert.equal(free.length, 1);
  assert.match(free[0].x, /^_/);
});
