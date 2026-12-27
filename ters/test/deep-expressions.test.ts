// Expressions nested thousands of levels deep, as a tool writes them, are
// checked (I9011, found by REVIEW-2026-12-14 §3): the checker walks a
// program on a stack of its own (deep.ts, infer.ts `expr`), so its depth
// is bounded by memory and not by JavaScript's stack, which ran out at
// about 1,000.

import { test } from "node:test";
import assert from "node:assert/strict";
import { Lang } from "../src/lang/dsl.ts";
import { base, baseNames, checkOptions } from "../src/lang/load.ts";
import { infer } from "../src/lang/infer.ts";
import { deep } from "../src/deep.ts";
import { B } from "../src/prelude.ts";
import { NONE, S, SOME } from "../src/lang/std.ts";
import { subtree, type Id } from "../src/model.ts";

// Each kind of nesting: one more level around `e`, its i-th.
const LEVEL: Record<string, (k: Lang, e: Id, x: Id, i: number) => Id> = {
  "a sum, its first input deep": (k, e) => k.call(B.add, e, k.lit(1)),
  "a sum, its second input deep": (k, e) => k.call(B.add, k.lit(1), e),
  "a divide": (k, e) => k.call(B.div, e, k.lit(2)),
  "an else if": (k, e, x, i) => k.if(k.call(S.less, x, k.lit(-i)), k.lit(i), e),
  "a let's value": (k, e, _x, i) => k.let(`v${i}`, e, (v) => k.call(B.add, v, k.lit(1))),
  "a let's body": (k, e, _x, i) => k.let(`b${i}`, k.lit(i), () => e),
  "a function called where it is written": (k, e) => k.call(k.fn([], () => e)),
  "a match's case": (k, e, x, i) => k.match(k.call(SOME, k.lit(i)), [{ variant: SOME, names: ["v"], body: () => e }, { variant: NONE, names: [], body: () => x }]),
};
const nested = (k: Lang, level: string, x: Id, n: number) => { let e = k.x(x); for (let i = 0; i < n; i++) e = LEVEL[level](k, e, x, i); return e; };
const errors = (k: Lang) => infer(base(k.code), { ...baseNames(), ...k.names }, undefined, checkOptions).errors.map((e) => e.message);

for (const level of Object.keys(LEVEL)) {
  // A let or a case with a name in scope keeps every name around it, so
  // these cost the square of their depth: fewer levels, still past what
  // the stack held.
  const n = /body|case/.test(level) ? 3000 : 10_000;
  test(`${level} ${n.toLocaleString("en")} levels deep is checked`, () => {
    const k = new Lang();
    k.define(k.def("deep"), k.fn(["x"], (x) => nested(k, level, x, n)));
    assert.deepEqual(errors(k), []);
  });
}

// A definition that calls itself is also checked to finish, by walks of
// their own (counting.ts, spine.ts, infer.ts `byPieces`).
for (const level of ["a sum, its first input deep", "an else if", "a function called where it is written"]) test(`${level} deep in a definition that calls itself is checked to finish`, () => {
  const k = new Lang(), f = k.def("f");
  k.define(f, k.fn(["x", "n"], (x, n) => k.if(k.call(S.less, n, k.lit(1)), nested(k, level, x, 5000), k.call(f, x, k.call(B.sub, n, k.lit(1))))));
  assert.deepEqual(errors(k), []);
});

test("a mistake 5,000 levels down is reported where it is", () => {
  const k = new Lang();
  let wrong: Id = "";
  k.define(k.def("deep"), k.fn(["x"], (x) => {
    let e = wrong = k.call(B.add, x, k.lit("a"));
    for (let i = 0; i < 5000; i++) e = k.if(k.call(S.less, x, k.lit(i)), k.lit(i), e);
    return e;
  }));
  const found = infer(base(k.code), { ...baseNames(), ...k.names }, undefined, checkOptions).errors;
  assert.equal(found.length, 1);
  assert.ok(subtree(k.code, wrong).includes(found[0].id), found[0].message);
});

test("deep calls a step as recursion would, in the same order", () => {
  const seen: number[] = [];
  const fib = deep(function* (n: number): Generator<number, number, number> { seen.push(n); return n < 2 ? n : (yield n - 1) + (yield n - 2); });
  assert.equal(fib(10), 55);
  assert.deepEqual(seen.slice(0, 12), [10, 9, 8, 7, 6, 5, 4, 3, 2, 1, 0, 1]);
  const count = deep(function* (n: number): Generator<number, number, number> { return n ? 1 + (yield n - 1) : 0; });
  assert.equal(count(1_000_000), 1_000_000);
});
