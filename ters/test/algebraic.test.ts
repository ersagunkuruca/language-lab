// Algebraic numbers (EXACT-REALS.md, BACKLOG L88 step 2): √2 held as the
// root of x² − 2 between 1 and 2, so √2 · √2 is exactly 2, comparisons
// always answer, and digits come out as many as asked for.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../src/lang/dsl.ts";
import { infer } from "../src/lang/infer.ts";
import { makeRunner, type Value } from "../src/lang/run.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { LIBRARY } from "../src/lang/library.ts";
import { ALGEBRAIC_OPS as AL, ARITH, COMPARE, S, SHOW_ANY } from "../src/lang/std.ts";
import { ofAlg, toAlg } from "../src/lang/std-values.ts";
import { relate, toValue } from "../src/lang/relate.ts";
import { showType } from "../src/lang/types.ts";
import type { Id } from "../src/model.ts";
import { compiledEach, plainValue } from "../../compiler/src/core-js.ts";
import * as A from "../src/lang/algebraic.ts";


function program() {
  const k = new Lang(LIBRARY.code);
  const def = (name: string, body: () => Id) => { const d = k.def(name); k.define(d, body()); return d; };
  const show = (x: Id) => k.call(SHOW_ANY, x);
  // square root has no answer for a negative number, so it is a Choice;
  // first(…, 0) gives a value.
  const root = (n: number) => k.call(S.first, k.thunk(() => k.call(AL.sqrt, k.lit(n))), k.thunk(() => k.lit(0)));
  const times = (a: Id, b: Id) => k.call(ARITH.mul, a, b), plus = (a: Id, b: Id) => k.call(ARITH.add, a, b);
  const r2 = def("root two", () => root(2));
  def("squared", () => show(times(r2, r2)));
  def("fourth power", () => show(times(times(r2, r2), times(r2, r2))));
  def("two roots", () => show(plus(r2, root(3))));
  def("is two", () => k.equal(times(r2, r2), k.lit(2)));
  def("below", () => k.call(ARITH.less, r2, k.lit(1.415)));
  def("digits", () => k.call(AL.digits, r2, k.int(30)));
  def("ordered", () => k.call(COMPARE, root(3), plus(r2, k.lit(0.25))));
  def("as float", () => k.call(AL.toNumber, plus(r2, k.lit(1))));
  def("halved", () => show(k.call(S.first, k.thunk(() => k.call(AL.divide, r2, k.lit(2))), k.thunk(() => k.lit(0)))));
  const code = base(k.code), names = baseNames(k.names);
  return { code, names, info: infer(code, names, undefined, checkOptions) };
}
const NAMES = ["squared", "fourth power", "two roots", "is two", "below", "digits", "ordered", "as float", "halved"];
const WANT: Value[] = ["2", "4", "3.1462643699…", { tag: "std.bool.true", fields: [] }, { tag: "std.bool.true", fields: [] }, "1.414213562373095048801688724209", { tag: "std.order.after", fields: [] }, 1 + Math.SQRT2, "0.7071067811…"];

test("√2 · √2 is 2, (√2)⁴ is 4, and √2 + √3 has digits to spare: evaluated and compiled", async () => {
  const p = program();
  assert.deepEqual(p.info.errors.map((e) => e.message), []);
  const at = (n: string) => p.code.defs.find((d) => p.names[d] === n)!;
  assert.equal(showType(p.info.schemes.get(at("root two"))!.type, p.names), "Algebraic");
  const r = makeRunner(p.code, p.info, { print: () => {}, names: p.names });
  assert.deepEqual(NAMES.map((n) => r.value(at(n))), WANT);
  // What the core IR doesn't compile yet (C137's gaps), by why.
  const { defs, gaps } = compiledEach(p.code, p.info, p.names, NAMES);
  for (const why of Object.values(gaps)) assert.match(why, /shows Algebraic/);
  // The rest give what the evaluator gives: Algebraic's implementations
  // are kept for a program whose definitions have it in their types
  // (I431; before, they stopped with "rootsOf is not iterable").
  assert.deepEqual(Object.keys(defs), ["is two", "below", "digits", "ordered", "as float"]);
  for (const n of Object.keys(defs)) assert.deepEqual(plainValue(defs[n]()), r.value(at(n)), n);
});

test("one spelling per number: the same number reached two ways is the same value", () => {
  const two = A.fraction(2n, 1n), three = A.fraction(3n, 1n);
  const r2 = A.root(two, 2)!, r3 = A.root(three, 2)!;
  assert.deepEqual(A.subtract(A.add(r2, r3), r3), r2);
  assert.deepEqual(A.divide(A.root(A.fraction(8n, 1n), 2)!, r2), two);
  assert.deepEqual(A.multiply(A.root(A.fraction(6n, 1n), 2)!, A.inverse(r3)!), r2);
  assert.equal(A.show(A.root(A.fraction(-8n, 1n), 3)!), "-2");
  assert.equal(A.root(A.fraction(-2n, 1n), 2), null);
  assert.equal(A.show(A.negate(r2)), "−√2");
  assert.ok(A.less(A.negate(r3), A.negate(r2)));
});

// EXACT-REALS.md step 3: a polynomial equation at Algebraic runs backwards
// to its real roots, exactly, the closest to 0 first and of r and −r, r
// first (the canonical answer, as a Float64's comes: L307): x · x = 2 gives
// √2 and −√2, x · x + x = 12 gives 3 and −4, and x · x = −1 none.
test("polynomial equations run backwards at Algebraic: x · x = 2 gives √2 and −√2", () => {
  const k = new Lang();
  const one = (name: string, body: (x: Id) => Id) => { const d = k.def(name); let p = ""; k.define(d, k.fn(["x"], (x) => ((p = x), body(x)))); return () => ({ d, p }); };
  const zero = () => k.at("std.algebraic", 0);
  const square = one("square", (x) => k.call(ARITH.add, k.call(ARITH.mul, x, x), zero()));
  const poly = one("poly", (x) => k.call(ARITH.add, k.call(ARITH.add, k.call(ARITH.mul, x, x), x), zero()));
  const quartic = one("quartic", (x) => k.call(ARITH.sub, k.call(ARITH.mul, k.call(ARITH.mul, x, x), k.call(ARITH.mul, x, x)), k.call(ARITH.mul, k.at("std.algebraic", 10), k.call(ARITH.mul, x, x))));
  const code = base(k.code), names = baseNames(k.names);
  const solve = (f: () => { d: Id; p: Id }, out: number) => {
    const { d, p } = f();
    return [...relate(code, d, { out: ofAlg(A.fraction(BigInt(out), 1n)) }, { names, spend: () => true })].map((a) => A.show(toAlg(toValue(a.values[p]) as never)));
  };
  assert.deepEqual(solve(square, 2), ["√2", "−√2"]);
  assert.deepEqual(solve(square, 9), ["3", "-3"]);
  assert.deepEqual(solve(square, -1), []);
  assert.deepEqual(solve(poly, 12), ["3", "-4"]);
  // x⁴ − 10x² = −1: ±√2 ± √3, the four of them, the closest to 0 first.
  assert.deepEqual(solve(quartic, -1).map((s) => s.slice(0, 8)), ["0.317837", "−0.31783", "3.146264", "−3.14626"]);
});

// L320: a fraction at Algebraic shows as a Rational's does (L299): its
// digits when they end, top/bottom when they don't.
test("an Algebraic that is a fraction shows its digits when they end", () => {
  const shown = (n: bigint, d: bigint) => A.show(A.fraction(n, d));
  assert.equal(shown(1n, 2n), "0.5");
  assert.equal(shown(-5n, 2n), "-2.5");
  assert.equal(shown(1n, 8n), "0.125");
  assert.equal(shown(1n, 1000n), "0.001");
  assert.equal(shown(7n, 20n), "0.35");
  assert.equal(shown(1n, 3n), "1/3");
  assert.equal(shown(-7n, 6n), "-7/6");
  assert.equal(shown(3n, 1n), "3");
});

// L323: digits are cut off, so a negative number's are its size's.
test("the digits of a negative Algebraic are cut off toward zero", () => {
  const r2 = A.root(A.fraction(2n, 1n), 2)!, minus = A.negate(r2);
  assert.equal(A.digits(minus, 1), "−1.4");
  assert.equal(A.digits(minus, 0), "−1");
  assert.equal(A.digits(minus, 3), "−1.414");
  assert.equal(A.digits(r2, 3), "1.414");
  assert.equal(A.digits(A.fraction(-5n, 2n), 0), "−2");
  assert.equal(A.digits(A.fraction(-2n, 1n), 2), "−2.00");
  assert.equal(A.digits(A.fraction(-1n, 1000n), 2), "0.00");
});
